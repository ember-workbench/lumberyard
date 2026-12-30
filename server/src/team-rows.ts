// The rows of a tenant that go to a team database and back (ADR-0008): the tables, their locks, and
// the move from one database to another (`team-databases.ts` says when).
import { migrate } from './db.ts'
import type { Db } from './db.ts'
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
  { name: 'inlay_storage_entries', key: 'owner, id' },
  { name: 'inlay_storage_members', key: 'owner, folder, document' },
  // shortcut: a move holds all the files in memory, read them in parts when a team has many
  { name: 'inlay_storage_blobs', key: 'key' },
]

/** The rows that name a parent row. A foreign key does not compare the tenants of the two. */
const PARENTS = [
  ['comments', 'thread_id', 'threads'],
  ['comment_events', 'document_id', 'documents'],
] as const

/** The serial columns that the target gives again. */
const SERIAL = new Set(['seq'])

/**
 * The users stay in the shared database, so a team database has no foreign key to them. Children
 * first, as `lockTables`.
 */
const USER_KEYS = [
  ['comment_events', 'comment_events_author_id_fkey'],
  ['documents', 'documents_owner_id_fkey'],
  ['comments', 'comments_author_id_fkey'],
  ['threads', 'threads_author_id_fkey'],
  ['threads', 'threads_resolved_by_id_fkey'],
] as const

/** A value for a column. Bytes stay bytes: `pg` gives a Buffer, and PGlite a Uint8Array. */
const jsonOf = (value: unknown) =>
  value !== null &&
  typeof value === 'object' &&
  !(value instanceof Date) &&
  !(value instanceof Uint8Array)
    ? JSON.stringify(value)
    : value

/** The name of a column in SQL. A team database gives the names, so each one has quotes. */
const nameOf = (column: string) => `"${column.replaceAll('"', '""')}"`

/** Does a work with a second try, for a work that can be done two times. */
export const twice = <T>(work: () => Promise<T>): Promise<T> => work().catch(() => work())

/** The lock of the tenant went away, and another move changed the link: this move stops. */
export class OtherChange extends Error {
  constructor() {
    super('There was another change of the link of the team.')
  }
}

/** A database gave a row of another tenant, or a row that has its id or names it as a parent. */
class ForeignRow extends Error {
  constructor(table: string) {
    super(`The database has a row of another tenant in "${table}".`)
  }
}

/** True when the transaction did nothing: Postgres refused a statement, or the move stopped. */
const isRefusal = (error: unknown) =>
  error instanceof OtherChange ||
  error instanceof ForeignRow ||
  (error instanceof Error && 'severity' in error && error.severity === 'ERROR')

/** The tables that move, children first. */
const CHILDREN_FIRST = [...TABLES].reverse()

/**
 * Locks the tables that move, in one order for all moves, so two moves in one database do not
 * wait for each other. A lock that does not come stops the move, not the writes for ever.
 */
async function lockTables(tx: Db, mode: 'exclusive' | 'row exclusive'): Promise<void> {
  await tx.query("set local lock_timeout = '30s'")
  await tx.query(`lock table ${CHILDREN_FIRST.map(t => t.name).join(', ')} in ${mode} mode`)
}

export interface MoveOptions {
  /** The source then takes no more rows of the tenant. */
  leave?: boolean
  /** The first work in the transaction of the source: it is done only when the rows move. */
  start?: (source: Db) => Promise<void>
}

/** Moves the rows of a tenant from one database to another. Nothing moves when a side fails. */
export async function moveRows(
  from: Db,
  to: Db,
  tenantId: string,
  { leave = false, start }: MoveOptions = {},
): Promise<number> {
  return from.transaction(async source => {
    // This side waits while the other one writes each row. A limit of the database must not end it.
    await source.query('set local idle_in_transaction_session_timeout = 0')
    await start?.(source)
    // Waits for each write that is in progress, and stops the new ones until the end of the move.
    if (leave) await lockTables(source, 'exclusive')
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
      await lockTables(target, 'row exclusive')
      for (const table of TABLES) {
        for (const row of taken.get(table.name) ?? []) {
          // An owner chooses the team database, so its rows can say anything. The target can have
          // the rows of each tenant, and this work has no row-level security.
          if (row.tenant_id !== tenantId) throw new ForeignRow(table.name)
          const columns = Object.keys(row).filter(c => table.key !== null || !SERIAL.has(c))
          const values = columns.map(c => jsonOf(row[c]))
          const marks = columns.map((_, i) => `$${i + 1}`).join(', ')
          const update = columns.map(c => `${nameOf(c)} = excluded.${nameOf(c)}`).join(', ')
          const conflict =
            table.key === null
              ? ''
              : ` on conflict (${table.key}) do update set ${update}
                  where ${table.name}.tenant_id = excluded.tenant_id`
          const { rows } = await target.query(
            `insert into ${table.name} (${columns.map(nameOf).join(', ')}) values (${marks})${conflict}
             returning 1`,
            values,
          )
          if (rows.length === 0) throw new ForeignRow(table.name)
        }
      }
      for (const [child, key, parent] of PARENTS) {
        const { rows } = await target.query(
          `select 1 from ${child} c join ${parent} p on p.id = c.${key}
           where c.tenant_id = $1 and p.tenant_id <> $1 limit 1`,
          [tenantId],
        )
        if (rows.length > 0) throw new ForeignRow(child)
      }
    })
    return [...taken.values()].reduce((n, rows) => n + rows.length, 0)
  })
}

/**
 * As `moveRows`, with a second try when the end of the first one is not known: a connection can go
 * away after the commit and before its answer. When the rows moved, the second try finds none.
 */
export async function moveSurely(...move: Parameters<typeof moveRows>): Promise<void> {
  await moveRows(...move).catch((error: unknown) => {
    if (isRefusal(error)) throw error
    return moveRows(...move)
  })
}

/** True when a team database has the row of a tenant. It has the row until the tenant leaves it. */
export async function hasTenant(db: Db, tenantId: string): Promise<boolean> {
  return (await db.query('select 1 from tenants where id = $1', [tenantId])).rows.length > 0
}

/** Refuses when a database does not answer, or when it does not let the rows of a tenant go. */
export async function canLeave(db: Db): Promise<void> {
  await db.transaction(async tx => {
    for (const { name } of CHILDREN_FIRST) await tx.query(`delete from ${name} where false`)
    await tx.query('delete from tenants where false')
  })
}

/** True when the shared database still has a row of the tenant in a table that moves. */
export async function hasRows(db: Db, tenantId: string): Promise<boolean> {
  const checks = TABLES.map(t => `exists (select 1 from ${t.name} where tenant_id = $1)`)
  const { rows } = await db.query<{ found: boolean }>(`select (${checks.join(' or ')}) as found`, [
    tenantId,
  ])
  return rows[0]?.found === true
}

/** The tables, the tenant row, and no foreign keys to the users, in a team database. */
export async function prepare(team: Db, tenant: Tenant): Promise<void> {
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
