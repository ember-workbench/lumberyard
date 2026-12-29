// The Dovetail stores on the SQL tables: the doc updates of the notes, and the notifications.
// They behave as the memory stores of @dovetail-ts/server (test/stores.test.ts runs the same
// cases on both).
import { TooLargeError } from '@dovetail-ts/server'
import type {
  DocPersistence,
  NotificationChanges,
  NotificationPage,
  NotificationQuery,
  NotificationStore,
} from '@dovetail-ts/server'
import type { NotificationResource } from '@dovetail-ts/protocol'
import type { Db } from './db.ts'

export interface SqlDocPersistenceOptions {
  /** The largest document, in characters of base64. Default 16 MiB, as the memory store. */
  maxDocBytes?: number
  /** Merges stored updates (base64) into one. With it, a document with many updates is compacted. */
  merge?: (updates: string[]) => string
  /** The count of updates of one document after which `append` compacts it. Default 500. */
  compactAfter?: number
}

export class SqlDocPersistence implements DocPersistence {
  readonly maxDocBytes: number
  readonly #db: Db
  readonly #merge: ((updates: string[]) => string) | undefined
  readonly #compactAfter: number
  readonly #options: SqlDocPersistenceOptions

  constructor(db: Db, options: SqlDocPersistenceOptions = {}) {
    this.#db = db
    this.#options = options
    this.maxDocBytes = options.maxDocBytes ?? 16 * 1024 * 1024
    this.#merge = options.merge
    this.#compactAfter = options.compactAfter ?? 500
  }

  /** The same store on `db`, for example in a transaction. */
  on(db: Db): SqlDocPersistence {
    return new SqlDocPersistence(db, this.#options)
  }

  async append(room: string, doc: string, update: string): Promise<void> {
    const { rows } = await this.#db.query<{ bytes: string | number; n: number }>(
      `select coalesce(sum(length(data)), 0)::bigint as bytes, count(*)::int as n
       from doc_updates where room = $1 and doc = $2`,
      [room, doc],
    )
    const bytes = Number(rows[0]?.bytes ?? 0)
    if (bytes + update.length > this.maxDocBytes)
      throw new TooLargeError(`The document is larger than ${this.maxDocBytes} bytes.`)
    await this.#db.query('insert into doc_updates (room, doc, data) values ($1, $2, $3)', [
      room,
      doc,
      update,
    ])
    if (this.#merge && (rows[0]?.n ?? 0) + 1 > this.#compactAfter) await this.mergeStored(room, doc)
  }

  async load(room: string, doc: string): Promise<string[]> {
    const { rows } = await this.#db.query<{ data: string }>(
      'select data from doc_updates where room = $1 and doc = $2 order by seq',
      [room, doc],
    )
    return rows.map(r => r.data)
  }

  /** Deletes each doc of a room. This has no undo. */
  async delete(room: string): Promise<void> {
    await this.#db.transaction(async tx => {
      // The first statement waits for a merge in progress. Only a second one sees its new row.
      await tx.query('select seq from doc_updates where room = $1 for update', [room])
      await tx.query('delete from doc_updates where room = $1', [room])
    })
  }

  /**
   * Replaces the stored updates of a document with one merged update. It is not the `compact` of
   * Dovetail, which gets the merge from its caller.
   */
  async mergeStored(room: string, doc: string): Promise<void> {
    const merge = this.#merge
    if (!merge) return
    await this.#db.transaction(async tx => {
      const { rows } = await tx.query<{ seq: string | number; data: string }>(
        'select seq, data from doc_updates where room = $1 and doc = $2 order by seq for update',
        [room, doc],
      )
      if (rows.length < 2) return
      const merged = merge(rows.map(r => r.data))
      // Only the rows of the read: an update that comes in now can have a lower number than the
      // last of them. It stays, because a CRDT update does not depend on the order.
      await tx.query('delete from doc_updates where seq = any($1::bigint[])', [
        rows.map(r => r.seq),
      ])
      await tx.query('insert into doc_updates (room, doc, data) values ($1, $2, $3)', [
        room,
        doc,
        merged,
      ])
    })
  }
}

const FILTERS = {
  all: 'archived_at is null',
  unread: 'archived_at is null and read_at is null',
  archived: 'archived_at is not null',
} as const

export class SqlNotificationStore implements NotificationStore {
  readonly #db: Db

  constructor(db: Db) {
    this.#db = db
  }

  async add(userId: string, notification: NotificationResource): Promise<void> {
    const { readAt, archivedAt } = notification.attributes
    // The tenant of the notification (tenant-hub.ts puts it in the attributes). The inbox of a
    // user has the notifications of each tenant, so this table has no row-level security.
    const tenant = (notification.attributes as { tenant?: unknown }).tenant
    await this.#db.query(
      'insert into notifications (user_id, id, resource, read_at, archived_at, tenant_id) values ($1, $2, $3::jsonb, $4, $5, $6)',
      [
        userId,
        notification.id,
        JSON.stringify(notification),
        readAt ?? null,
        archivedAt ?? null,
        typeof tenant === 'string' ? tenant : null,
      ],
    )
  }

  async get(userId: string, id: string): Promise<NotificationResource | null> {
    const { rows } = await this.#db.query<{ resource: NotificationResource }>(
      'select resource from notifications where user_id = $1 and id = $2',
      [userId, id],
    )
    return rows[0]?.resource ?? null
  }

  async list(userId: string, query: NotificationQuery): Promise<NotificationPage> {
    const limit = Math.min(Math.max(Math.trunc(query.limit ?? 20), 1), 100)
    const where = FILTERS[query.filter ?? 'all']
    const params: unknown[] = [userId]
    let before = ''
    if (query.before !== undefined) {
      // As the memory store: an unknown cursor has no `seq`, so the page is empty.
      params.push(query.before)
      before = 'and seq < (select seq from notifications where user_id = $1 and id = $2)'
    }
    const { rows } = await this.#db.query<{ resource: NotificationResource }>(
      `select resource from notifications where user_id = $1 and ${where} ${before}
       order by seq desc limit ${limit + 1}`,
      params,
    )
    const data = rows.slice(0, limit).map(r => r.resource)
    return { data, next: rows.length > limit ? (data.at(-1)?.id ?? null) : null }
  }

  async update(
    userId: string,
    id: string,
    changes: NotificationChanges,
  ): Promise<NotificationResource | null> {
    return this.#db.transaction(async tx => {
      const { rows } = await tx.query<{ resource: NotificationResource }>(
        'select resource from notifications where user_id = $1 and id = $2 for update',
        [userId, id],
      )
      const found = rows[0]?.resource
      if (!found) return null
      for (const key of ['readAt', 'seenAt', 'archivedAt'] as const) {
        const value = changes[key]
        if (value !== undefined) found.attributes[key] = value
      }
      await tx.query(
        'update notifications set resource = $3::jsonb, read_at = $4, archived_at = $5 where user_id = $1 and id = $2',
        [
          userId,
          id,
          JSON.stringify(found),
          found.attributes.readAt ?? null,
          found.attributes.archivedAt ?? null,
        ],
      )
      return found
    })
  }

  async markAllRead(userId: string, at: string): Promise<NotificationResource[]> {
    const { rows } = await this.#db.query<{ resource: NotificationResource; seq: string | number }>(
      `update notifications
       set read_at = $2, resource = jsonb_set(resource, '{attributes,readAt}', to_jsonb($2::text))
       where user_id = $1 and ${FILTERS.unread}
       returning resource, seq`,
      [userId, at],
    )
    return rows.sort((a, b) => Number(a.seq) - Number(b.seq)).map(r => r.resource)
  }

  async unreadCount(userId: string): Promise<number> {
    const { rows } = await this.#db.query<{ n: number }>(
      `select count(*)::int as n from notifications where user_id = $1 and ${FILTERS.unread}`,
      [userId],
    )
    return rows[0]?.n ?? 0
  }
}
