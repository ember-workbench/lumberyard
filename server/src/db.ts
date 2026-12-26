// The database: a tiny interface with two implementations. `DATABASE_URL` set: Postgres through
// `pg`. Not set: PGlite, in memory or in `KB_DATA_DIR`. The SQL is the same for both.
import type { PGlite } from '@electric-sql/pglite'
import pg from 'pg'
import { MIGRATIONS } from './migrations.ts'

export interface Db {
  query<R extends object = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: R[] }>
  /** Runs `work` in one transaction. A throw rolls it back. */
  transaction<T>(work: (tx: Db) => Promise<T>): Promise<T>
  close(): Promise<void>
  /**
   * LISTENs on a channel, and gives each payload to `onPayload`. Gives a function that stops it.
   * Only the plain database has it, not a transaction or a tenant database.
   */
  listen?(channel: string, onPayload: (payload: string) => void): Promise<() => Promise<void>>
  /**
   * Runs `work` when no other work with this key runs, in any process that uses the database.
   * Only the plain database on Postgres has it: PGlite has one process.
   */
  alone?<T>(key: string, work: () => Promise<T>): Promise<T>
}

interface Queryable {
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>
}

const run = async <R>(target: Queryable, sql: string, params: unknown[] = []) => ({
  rows: (await target.query(sql, params)).rows as R[],
})

/**
 * LISTEN on one connection of its own, which `listenUrl` gives. A pooler in transaction mode
 * (as the pooled URL of Neon) cannot LISTEN, so give the direct URL. When the connection
 * drops, it connects again after one second. A NOTIFY in the gap is lost.
 */
function pgListen(listenUrl: string, onError: (error: unknown) => void): NonNullable<Db['listen']> {
  return async (channel, onPayload) => {
    if (!/^[a-z_][a-z0-9_]*$/.test(channel)) throw new Error('A channel is a lower-case SQL name.')
    let client: pg.Client | null = null
    let stopped = false
    let retry: NodeJS.Timeout | null = null
    const again = (error?: unknown) => {
      if (error) onError(error)
      if (stopped || retry) return
      void client?.end().catch(() => {})
      client = null
      retry = setTimeout(() => {
        retry = null
        connect().catch(again)
      }, 1000)
      retry.unref()
    }
    const connect = async () => {
      const next = new pg.Client({ connectionString: listenUrl })
      next.on('notification', note => {
        if (note.channel === channel) onPayload(note.payload ?? '')
      })
      next.on('error', again)
      next.on('end', () => {
        if (client === next) again()
      })
      await next.connect()
      await next.query(`listen ${channel}`)
      client = next
    }
    await connect()
    return async () => {
      stopped = true
      if (retry) clearTimeout(retry)
      const last = client
      client = null
      await last?.end()
    }
  }
}

/**
 * The settings of the transaction of a lock. It is idle for the whole work, so no limit may end it.
 * And when the network goes silent, Postgres finds that and frees the lock after one minute, not
 * after the two hours of the system.
 */
const LOCK_SETTINGS = `select set_config('idle_in_transaction_session_timeout', '0', true),
         set_config('tcp_keepalives_idle', '30', true),
         set_config('tcp_keepalives_interval', '10', true),
         set_config('tcp_keepalives_count', '3', true)`

/**
 * A lock on one connection of its own, so the work can use the whole pool. The end of the
 * connection frees the lock, also when the process stops. When the connection goes away before
 * that, the work goes on with no lock.
 */
function pgAlone(url: string, onError: (error: unknown) => void): NonNullable<Db['alone']> {
  return async (key, work) => {
    const client = new pg.Client({
      connectionString: url,
      connectionTimeoutMillis: 10_000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
    })
    client.on('error', onError)
    await client.connect()
    try {
      // The lock of a transaction, not of a session: a pooler can share a session.
      await client.query('begin')
      await client.query(LOCK_SETTINGS)
      await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [key])
      return await work()
    } finally {
      // With no wait: on a silent network, the end of the connection does not come.
      void client.end().catch(onError)
    }
  }
}

export interface PostgresOptions {
  /** The URL for LISTEN and for a lock: a direct connection. Default: the URL of the queries. */
  listenUrl?: string | null
  /** The most connections of the pool. Default 10. */
  max?: number
  onError?: (error: unknown) => void
  /** Gets the pool, for example to close its idle connections before a function sleeps. */
  onPool?: (pool: pg.Pool) => void
}

/** A Db on a `pg` pool. */
export function postgresDb(connectionString: string, options: PostgresOptions = {}): Db {
  const pool = new pg.Pool({ connectionString, max: options.max ?? 10 })
  const onError = options.onError ?? (error => console.error(error))
  // An idle client that the server drops must not stop the process.
  pool.on('error', onError)
  // The pool does not listen on a client that a transaction uses, and an error with no listener
  // stops the process. So each client has a listener from its start, which keeps the reason.
  const ended = new WeakMap<object, Error>()
  pool.on('connect', client => {
    client.on('error', error => {
      if (!ended.has(client)) ended.set(client, error)
    })
  })
  options.onPool?.(pool)
  const directUrl = options.listenUrl ?? connectionString
  return {
    listen: pgListen(directUrl, onError),
    alone: pgAlone(directUrl, onError),
    query: (sql, params) => run(pool, sql, params),
    async transaction(work) {
      const client = await pool.connect()
      let broken: Error | undefined
      const query = <R extends object>(sql: string, params?: unknown[]) =>
        run<R>(client, sql, params).catch((error: unknown) => {
          // After the end, each query says only that the client does not work: give the reason.
          throw ended.get(client) ?? error
        })
      const tx: Db = { query, transaction: inner => inner(tx), close: async () => {} }
      try {
        await query('begin')
        const result = await work(tx)
        await query('commit')
        return result
      } catch (error) {
        // A connection that cannot roll back goes, and the caller gets the first error.
        await query('rollback').catch((failed: Error) => (broken = failed))
        throw error
      } finally {
        client.release(broken ?? ended.get(client))
      }
    },
    close: () => pool.end(),
  }
}

/** A Db on PGlite: in memory when `dataDir` is undefined. */
export async function pgliteDb(dataDir?: string): Promise<Db> {
  // A dynamic import: the Vercel bundle has Postgres only, with no PGlite.
  const { PGlite } = await import('@electric-sql/pglite')
  const lite = await PGlite.create(dataDir)
  const wrap = (target: Pick<PGlite, 'query'>): Db => ({
    query: (sql, params) => run(target, sql, params),
    transaction: work => lite.transaction(tx => work(wrap(tx))),
    close: () => lite.close(),
  })
  return { ...wrap(lite), listen: (channel, onPayload) => lite.listen(channel, onPayload) }
}

/** The role that row-level security applies to (migration 2). */
export const APP_ROLE = 'lumberyard_app'

const SCOPE = `select set_config('role', '${APP_ROLE}', true), set_config('app.tenant_id', $1, true)`

/**
 * The database as one tenant sees it (ADR-0001). Each query runs in a transaction that takes the
 * role `lumberyard_app` and sets `app.tenant_id`, so row-level security gives only the rows of
 * the tenant, and a new row gets the tenant. `transaction` sets them once for all its queries.
 * The plain Db is the system: it is the owner of the tables and skips the policies. `readOnly`
 * refuses each write.
 */
export function tenantDb(db: Db, tenantId: string, options: { readOnly?: boolean } = {}): Db {
  if (!tenantId) throw new Error('A tenant database needs a tenant id.')
  const scoped = <T>(work: (tx: Db) => Promise<T>) =>
    db.transaction(async tx => {
      // While the rows of a tenant move to or from a team database (ADR-0008), it can only read.
      if (options.readOnly) await tx.query('set transaction read only')
      await tx.query(SCOPE, [tenantId])
      const inner: Db = {
        query: (sql, params) => tx.query(sql, params),
        transaction: nested => nested(inner),
        close: async () => {},
      }
      return work(inner)
    })
  return {
    query: <R extends object>(sql: string, params?: unknown[]) =>
      scoped(tx => tx.query<R>(sql, params)),
    transaction: scoped,
    close: async () => {},
  }
}

/** Opens the database of the config and brings its tables up to date. */
export async function openDb(
  options: {
    databaseUrl: string | null
    dataDir: string | null
    databaseListenUrl?: string | null
  },
  postgres: PostgresOptions = {},
): Promise<Db> {
  const db = options.databaseUrl
    ? postgresDb(options.databaseUrl, { listenUrl: options.databaseListenUrl, ...postgres })
    : await pgliteDb(options.dataDir ?? undefined)
  await migrate(db)
  return db
}

/** Applies each migration that the database does not have, in order, one transaction each. */
export async function migrate(db: Db): Promise<number[]> {
  await db.query(
    'create table if not exists kb_migrations (version integer primary key, applied_at timestamptz not null default now())',
  )
  const applied: number[] = []
  for (const [index, sql] of MIGRATIONS.entries()) {
    const version = index + 1
    const done = await db.transaction(async tx => {
      // Two processes that start at the same time apply each migration once.
      await tx.query('select pg_advisory_xact_lock(81723)')
      const found = await tx.query('select 1 from kb_migrations where version = $1', [version])
      if (found.rows.length > 0) return false
      for (const statement of sql
        .split(/;\s*$/m)
        .map(s => s.trim())
        .filter(Boolean))
        await tx.query(statement)
      await tx.query('insert into kb_migrations (version) values ($1)', [version])
      return true
    })
    if (done) applied.push(version)
  }
  return applied
}
