// Team databases on the hosted server (ADR-0008, PRD Storage and Hosting Modes FR-10, FR-11,
// NFR-5). A tenant can link the Postgres of its team. The data that people write (threads,
// comments, notes, their doc updates and events, the record history, the sync cursors) then
// lives there. The system rows stay in the shared database: the tenant, its members, its repos
// and the cache of its pages, its tokens, the notifications and the users.
//
// A move of the rows is one transaction on each side: the source deletes the rows with
// `returning`, and the target writes them. A failure in the target rolls the source back, so no
// row is lost. While the rows move, the tenant can only read. A row that comes late to the
// shared database moves at the next route of the tenant. A team database that a tenant leaves
// takes no more rows of it, so no row can come late there.
import { migrate, postgresDb } from './db.ts'
import type { Db } from './db.ts'
import { checkDatabaseUrl, openSealed, seal } from './seal.ts'
import type { Tenant } from './tenants.ts'

/** The tables that move, parents first. A delete goes in the reverse order. */
const TABLES: readonly { name: string; key: string | null }[] = [
  { name: 'threads', key: 'id' },
  { name: 'comments', key: 'id' },
  { name: 'documents', key: 'id' },
  { name: 'comment_events', key: 'id' },
  // A serial key is global in a database, so the target gives a new one, in the same order.
  { name: 'doc_updates', key: null },
  { name: 'record_history', key: null },
  { name: 'sync_cursors', key: 'tenant_id, direction' },
]

/** The serial columns that the target gives again. */
const SERIAL = new Set(['seq'])

/** The users stay in the shared database, so a team database has no foreign key to them. */
const USER_KEYS = [
  ['threads', 'threads_author_id_fkey'],
  ['threads', 'threads_resolved_by_id_fkey'],
  ['comments', 'comments_author_id_fkey'],
  ['documents', 'documents_owner_id_fkey'],
  ['comment_events', 'comment_events_author_id_fkey'],
] as const

/** The most connections of the pool of one team database (NFR-5). */
export const TEAM_POOL_MAX = 2
/** A pool with no use for this time closes. */
export const TEAM_IDLE_MS = 5 * 60_000

export type LinkState = 'copying' | 'linked' | 'unlinking' | 'failed'

export interface LinkInfo {
  provider: 'url' | 'neon' | 'supabase'
  project: string
  state: LinkState
  error: string
}

export interface TeamDatabasesOptions {
  /** The shared database, as the system. */
  db: Db
  /** KB_DATABASE_KEY. Null: no team databases. */
  key: string | null
  /** Opens the pool of a team database. Default: `postgresDb` with `max`. */
  connect?: (url: string, max: number) => Db
  now?: () => number
  onError: (error: unknown) => void
}

export interface LinkOptions {
  provider?: LinkInfo['provider']
  project?: string
  /**
   * Called each time a new state of the move is saved. A context of the tenant from before that
   * time has the old database, so each instance must make it again.
   */
  onState?: () => void
}

export class LinkError extends Error {
  readonly status: 409 | 422 | 503
  constructor(status: 409 | 422 | 503, message: string) {
    super(message)
    this.status = status
  }
}

/** A link with its open URL. */
type Link = LinkInfo & { url: string }

interface Pool {
  url: string
  db: Db | null
  usedAt: number
}

const jsonOf = (value: unknown) =>
  value !== null && typeof value === 'object' && !(value instanceof Date) && !Buffer.isBuffer(value)
    ? JSON.stringify(value)
    : value

const placeOf = (url: string) => {
  const { hostname, port, pathname } = new URL(url)
  return `${hostname.toLowerCase()}:${port || '5432'}${pathname}`
}

/** True when two URLs name the same database: the host, the port and the name. */
const sameDatabase = (a: string, b: string) => placeOf(a) === placeOf(b)

/** The tables that move, children first. */
const CHILDREN_FIRST = [...TABLES].reverse()

/**
 * Moves the rows of a tenant from one database to another. Nothing moves when a side fails. With
 * `leave`, the source then takes no more rows of the tenant.
 */
async function moveRows(from: Db, to: Db, tenantId: string, leave = false): Promise<number> {
  return from.transaction(async source => {
    // Waits for each write that is in progress, and stops the new ones until the end of the move.
    if (leave) {
      // A write that does not end stops the move, not the writes of the tenant for ever.
      await source.query("set local lock_timeout = '30s'")
      await source.query(
        `lock table ${CHILDREN_FIRST.map(t => t.name).join(', ')} in exclusive mode`,
      )
    }
    const taken = new Map<string, Record<string, unknown>[]>()
    for (const { name, key } of CHILDREN_FIRST) {
      // One statement: a row that comes in between a read and a delete would go with no copy.
      const { rows } = await source.query(
        `with gone as (delete from ${name} where tenant_id = $1 returning *)
         select * from gone${key === null ? ' order by seq' : ''}`,
        [tenantId],
      )
      taken.set(name, rows)
    }
    // Each row needs the row of its tenant. So a write that waited for the lock gets an error,
    // and does not go into a database that nobody reads.
    if (leave) await source.query('delete from tenants where id = $1', [tenantId])
    await to.transaction(async target => {
      for (const table of TABLES) {
        for (const row of taken.get(table.name) ?? []) {
          const columns = Object.keys(row).filter(c => table.key !== null || !SERIAL.has(c))
          const values = columns.map(c => jsonOf(row[c]))
          const marks = columns.map((_, i) => `$${i + 1}`).join(', ')
          const update = columns.map(c => `${c} = excluded.${c}`).join(', ')
          const conflict =
            table.key === null ? '' : ` on conflict (${table.key}) do update set ${update}`
          await target.query(
            `insert into ${table.name} (${columns.join(', ')}) values (${marks})${conflict}`,
            values,
          )
        }
      }
    })
    return [...taken.values()].reduce((n, rows) => n + rows.length, 0)
  })
}

/** True when the shared database still has a row of the tenant in a table that moves. */
async function hasRows(db: Db, tenantId: string): Promise<boolean> {
  const checks = TABLES.map(t => `exists (select 1 from ${t.name} where tenant_id = $1)`)
  const { rows } = await db.query<{ found: boolean }>(`select (${checks.join(' or ')}) as found`, [
    tenantId,
  ])
  return rows[0]?.found === true
}

export class TeamDatabases {
  readonly #o: TeamDatabasesOptions
  readonly #pools = new Map<string, Pool>()
  readonly #now: () => number

  constructor(options: TeamDatabasesOptions) {
    this.#o = options
    this.#now = options.now ?? Date.now
  }

  /** True when the server can link team databases: KB_DATABASE_KEY is set. */
  get enabled(): boolean {
    return this.#o.key !== null
  }

  async info(tenantId: string): Promise<LinkInfo | null> {
    const { rows } = await this.#o.db.query<LinkInfo>(
      'select provider, project, state, error from tenant_databases where tenant_id = $1',
      [tenantId],
    )
    return rows[0] ?? null
  }

  /**
   * The database of a tenant, unscoped: the team database of a linked tenant, else the shared
   * one. `readOnly` while its rows move. A linked tenant first gets its late rows.
   */
  async route(tenantId: string): Promise<{ db: Db; readOnly: boolean }> {
    const shared = this.#o.db
    const link = await this.#link(tenantId)
    if (!link || link.state === 'failed') return { db: shared, readOnly: false }
    if (link.state === 'copying') return { db: shared, readOnly: true }
    const team = this.#lazy(tenantId, link.url)
    if (link.state === 'unlinking') return { db: team, readOnly: true }
    if (await hasRows(shared, tenantId)) await moveRows(shared, team, tenantId)
    return { db: team, readOnly: false }
  }

  /** The key of the seals, when the server can link this URL (to this tenant). Else a LinkError. */
  #checkedKey(url: string, tenant?: Tenant): string {
    const key = this.#o.key
    if (!key) throw new LinkError(503, 'Set KB_DATABASE_KEY to link a team database.')
    if (tenant?.kind === 'configured')
      throw new LinkError(409, 'The configured tenant uses DATABASE_URL, not a team database.')
    const problem = checkDatabaseUrl(url)
    if (problem) throw new LinkError(422, problem)
    return key
  }

  /** Checks that the server can open the database of a URL. Throws a LinkError. */
  async check(url: string): Promise<void> {
    this.#checkedKey(url)
    const probe = this.#connect(url)
    try {
      await probe.query('select 1')
    } catch {
      throw new LinkError(422, 'Lumberyard cannot connect to this database.')
    } finally {
      await probe.close().catch(() => {})
    }
  }

  /** Links a team database to a tenant and moves its rows there (FR-10, FR-11). */
  async link(tenant: Tenant, url: string, options: LinkOptions = {}): Promise<void> {
    const { provider = 'url', project = '', onState = () => {} } = options
    const key = this.#checkedKey(url, tenant)
    // The rows go first to the shared database, and the link takes them along from there.
    if (await this.#otherLink(tenant.id, url)) await this.unlink(tenant.id, onState)
    await this.#close(tenant.id)
    await this.#o.db.query(
      `insert into tenant_databases (tenant_id, provider, project, url_sealed, state)
       values ($1, $2, $3, $4, 'copying')
       on conflict (tenant_id) do update set provider = excluded.provider, project = excluded.project,
         url_sealed = excluded.url_sealed, state = 'copying', error = '', updated_at = now()`,
      [tenant.id, provider, project, seal(key, url)],
    )
    onState()
    try {
      const team = this.#lazy(tenant.id, url)
      await this.#prepare(team, tenant)
      await moveRows(this.#o.db, team, tenant.id)
      await this.#setState(tenant.id, 'linked')
    } catch (error) {
      await this.#setState(
        tenant.id,
        'failed',
        error instanceof Error ? error.message : String(error),
      )
      await this.#close(tenant.id)
      throw error
    }
  }

  /**
   * The link that the rows of a tenant must leave before a link to `url`, or null. A new password
   * or a new parameter of the same database moves nothing.
   */
  async #otherLink(tenantId: string, url: string): Promise<Link | null> {
    // With another KB_DATABASE_KEY the old URL does not open. The new link is then the only way.
    const old = await this.#link(tenantId).catch(() => null)
    if (!old || (old.state !== 'linked' && old.state !== 'unlinking')) return null
    return sameDatabase(old.url, url) ? null : old
  }

  /**
   * Moves the rows of a tenant back to the shared database, and removes the link. `onState` is
   * as in LinkOptions.
   */
  async unlink(tenantId: string, onState: () => void = () => {}): Promise<void> {
    const link = await this.#link(tenantId)
    if (!link) return
    if (link.state !== 'failed') {
      await this.#setState(tenantId, 'unlinking')
      onState()
      try {
        await moveRows(this.#lazy(tenantId, link.url), this.#o.db, tenantId, true)
      } catch (error) {
        await this.#setState(tenantId, 'linked')
        throw error
      }
    }
    await this.#o.db.query('delete from tenant_databases where tenant_id = $1', [tenantId])
    await this.#close(tenantId)
  }

  /** Deletes the data of each uninstalled tenant in its team database, before the shared purge. */
  async purge(before: Date): Promise<void> {
    const { rows } = await this.#o.db.query<{ tenant_id: string }>(
      `select d.tenant_id from tenant_databases d join tenants t on t.id = d.tenant_id
       where t.state = 'uninstalled' and t.uninstalled_at < $1`,
      [before],
    )
    for (const { tenant_id: id } of rows) {
      try {
        const link = await this.#link(id)
        if (link) await this.#lazy(id, link.url).query('delete from tenants where id = $1', [id])
        await this.#o.db.query('delete from tenant_databases where tenant_id = $1', [id])
      } catch (error) {
        this.#o.onError(error)
      }
      await this.#close(id)
    }
  }

  /** Closes each pool with no use for 5 minutes. The next query opens it again. */
  async closeIdle(): Promise<void> {
    const now = this.#now()
    for (const pool of this.#pools.values())
      if (pool.db && now - pool.usedAt > TEAM_IDLE_MS) {
        const db = pool.db
        pool.db = null
        await db.close().catch(this.#o.onError)
      }
  }

  async close(): Promise<void> {
    for (const id of [...this.#pools.keys()]) await this.#close(id)
  }

  #connect(url: string): Db {
    return this.#o.connect
      ? this.#o.connect(url, TEAM_POOL_MAX)
      : postgresDb(url, { max: TEAM_POOL_MAX, onError: this.#o.onError })
  }

  async #link(tenantId: string): Promise<Link | null> {
    const { rows } = await this.#o.db.query<LinkInfo & { url_sealed: string }>(
      'select provider, project, state, error, url_sealed from tenant_databases where tenant_id = $1',
      [tenantId],
    )
    const row = rows[0]
    if (!row) return null
    if (!this.#o.key)
      throw new LinkError(503, 'KB_DATABASE_KEY is not set: a team database is linked.')
    const { url_sealed: sealed, ...info } = row
    return { ...info, url: openSealed(this.#o.key, sealed) }
  }

  async #setState(tenantId: string, state: LinkState, error = ''): Promise<void> {
    await this.#o.db.query(
      `update tenant_databases set state = $2, error = $3, updated_at = now(),
         linked_at = case when $2 = 'linked' then now() else linked_at end
       where tenant_id = $1`,
      [tenantId, state, error],
    )
  }

  /** The tables, the tenant row, and no foreign keys to the users, in a team database. */
  async #prepare(team: Db, tenant: Tenant): Promise<void> {
    await migrate(team)
    await team.transaction(async tx => {
      for (const [table, constraint] of USER_KEYS)
        await tx.query(`alter table ${table} drop constraint if exists ${constraint}`)
      await tx.query(
        `insert into tenants (id, slug, account, account_id, account_type, kind, installation_id, state)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (id) do update set slug = excluded.slug, account = excluded.account, state = excluded.state`,
        [
          tenant.id,
          tenant.slug,
          tenant.account,
          tenant.accountId,
          tenant.accountType,
          tenant.kind,
          tenant.installationId,
          tenant.state,
        ],
      )
    })
  }

  /** A Db for the team database that opens its pool at each use, after an idle close. */
  #lazy(tenantId: string, url: string): Db {
    const pool = (): Db => {
      let entry = this.#pools.get(tenantId)
      if (!entry || entry.url !== url) {
        entry = { url, db: null, usedAt: 0 }
        this.#pools.set(tenantId, entry)
      }
      entry.usedAt = this.#now()
      entry.db ??= this.#connect(url)
      return entry.db
    }
    return {
      query: (sql, params) => pool().query(sql, params),
      transaction: work => pool().transaction(work),
      close: async () => {},
    }
  }

  async #close(tenantId: string): Promise<void> {
    const entry = this.#pools.get(tenantId)
    this.#pools.delete(tenantId)
    await entry?.db?.close().catch(this.#o.onError)
  }
}
