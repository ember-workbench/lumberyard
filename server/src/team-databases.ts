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
import pg from 'pg'
import { postgresDb } from './db.ts'
import type { Db } from './db.ts'
import { checkDatabaseUrl, openSealed, seal } from './seal.ts'
import { canLeave, hasRows, hasTenant, moveRows, moveSurely, prepare } from './team-rows.ts'
import type { Tenant } from './tenants.ts'

/** The most connections of the pool of one team database (NFR-5). */
export const TEAM_POOL_MAX = 2
/** A pool with no use for this time closes. */
export const TEAM_IDLE_MS = 5 * 60_000
/** The time that the old team database has to answer before a move out of it. */
export const LEAVE_CHECK_MS = 10_000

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

/** The link that a tenant asks for. */
interface NewLink {
  tenant: Tenant
  url: string
  sealed: string
  options: LinkOptions
}

/** A link with its open URL, and the seal of it that the row has. */
type Link = LinkInfo & { url: string; sealed: string }

interface Pool {
  url: string
  db: Db | null
  usedAt: number
  /** The requests that use the pool now, or wait for a connection of it. */
  uses: Set<Promise<unknown>>
}

/**
 * The database that the Postgres client opens for a URL. One pooler can serve many projects. The
 * part of the user name after its first dot (as in Supabase), or `options`, then names the project.
 */
function placeOf(url: string): string {
  const { host, port, database, user = '' } = new pg.Client({ connectionString: url })
  const project = user.split('.').slice(1).join('.')
  const options = new URL(url).searchParams.get('options')
  return JSON.stringify([host.toLowerCase(), port, database, project, options])
}

/** True when two URLs name the same database. When it is not sure, the answer is false. */
const sameDatabase = (a: string, b: string) => placeOf(a) === placeOf(b)

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Rejects when the work takes more than `ms`. */
async function within(ms: number, work: Promise<void>): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`No answer in ${ms} ms.`)), ms)
  })
  await Promise.race([work, late]).finally(() => clearTimeout(timer))
}

export class TeamDatabases {
  readonly #o: TeamDatabasesOptions
  readonly #pools = new Map<string, Pool>()
  /** The last move of each tenant that has one now. */
  readonly #moves = new Map<string, Promise<void>>()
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
    if (!(await hasRows(shared, tenantId))) return { db: team, readOnly: false }
    try {
      await moveRows(shared, team, tenantId)
      return { db: team, readOnly: false }
    } catch (error) {
      if (await hasTenant(team, tenantId)) throw error
      // The tenant left this database, and the server did not get the answer of it. Only this
      // link goes: another request can have changed it in between.
      this.#o.onError(error)
      await shared.query(
        `delete from tenant_databases where tenant_id = $1 and url_sealed = $2 and state = 'linked'`,
        [tenantId, link.sealed],
      )
      return this.route(tenantId)
    }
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

  /**
   * Checks that the rows of a tenant can leave its team database, before a move to the database
   * of `url` (null: the hosted one). Throws a LinkError when they cannot: the link then stays.
   */
  async checkLeave(tenantId: string, url: string | null): Promise<void> {
    const old = await (url === null ? this.#link(tenantId) : this.#current(tenantId))
    if (!old || old.state === 'failed' || (url !== null && sameDatabase(old.url, url))) return
    const probe = this.#connect(old.url)
    try {
      await within(LEAVE_CHECK_MS, canLeave(probe))
    } catch {
      throw new LinkError(
        409,
        'The data of the team cannot leave its database of now: this database does not answer, or it refuses the change. The team stays on it.',
      )
    } finally {
      // With no wait: a database that does not answer can also hold the close.
      void probe.close().catch(() => {})
    }
  }

  /** Links a team database to a tenant and moves its rows there (FR-10, FR-11). */
  async link(tenant: Tenant, url: string, options: LinkOptions = {}): Promise<void> {
    const next = { tenant, url, sealed: seal(this.#checkedKey(url, tenant), url), options }
    await this.#inTurn(tenant.id, async () => {
      const old = await this.#current(tenant.id)
      if (old && sameDatabase(old.url, url)) return this.#renew(old, next)
      // The rows go first to the shared database, and the link takes them along from there.
      if (old) await this.#leave(tenant.id, options.onState)
      await this.#enter(next)
    })
  }

  /**
   * Moves the rows of a tenant back to the shared database, and removes the link. `onState` is
   * as in LinkOptions.
   */
  async unlink(tenantId: string, onState?: () => void): Promise<void> {
    await this.#inTurn(tenantId, () => this.#leave(tenantId, onState))
  }

  /** Runs the moves of a tenant one after the other, also those of the other instances. */
  async #inTurn(tenantId: string, move: () => Promise<void>): Promise<void> {
    const { db } = this.#o
    const turn = () => (db.alone ? db.alone(`team-database:${tenantId}`, move) : move())
    const moved = (this.#moves.get(tenantId) ?? Promise.resolve()).then(turn, turn)
    this.#moves.set(tenantId, moved)
    try {
      await moved
    } finally {
      if (this.#moves.get(tenantId) === moved) this.#moves.delete(tenantId)
    }
  }

  /**
   * The link whose database has the rows of the tenant now, or null. When a move starts, the state
   * `copying` is there only after a stop of the server in an earlier one: the rows had moved when
   * the shared database has none.
   */
  async #current(tenantId: string): Promise<Link | null> {
    const old = await this.#link(tenantId).catch((error: unknown) => {
      // With another KB_DATABASE_KEY the old URL does not open. The new link is then the only way.
      if (error instanceof LinkError) return null
      throw error
    })
    if (!old || old.state === 'failed') return null
    return old.state === 'copying' && (await hasRows(this.#o.db, tenantId)) ? null : old
  }

  /** Saves the link of a tenant, and tells it. */
  async #save(state: LinkState, { tenant, sealed, options }: NewLink): Promise<void> {
    const { provider = 'url', project = '', onState } = options
    await this.#o.db.query(
      `insert into tenant_databases (tenant_id, provider, project, url_sealed, state)
       values ($1, $2, $3, $4, $5)
       on conflict (tenant_id) do update set provider = excluded.provider, project = excluded.project,
         url_sealed = excluded.url_sealed, state = excluded.state, error = '', updated_at = now()`,
      [tenant.id, provider, project, sealed, state],
    )
    void this.#close(tenant.id)
    onState?.()
  }

  /**
   * Saves another URL of the database that the tenant is on, for example with a new password. No
   * row moves. The old link stays when the new URL cannot have the tables.
   */
  async #renew(old: Link, next: NewLink): Promise<void> {
    const team = this.#connect(next.url)
    try {
      await prepare(team, next.tenant)
    } catch (error) {
      await this.#setState(next.tenant.id, old.state, messageOf(error))
      throw error
    } finally {
      void team.close().catch(() => {})
    }
    await this.#save('linked', next)
  }

  /** Links a database that the tenant is not on, and moves its rows there. */
  async #enter(next: NewLink): Promise<void> {
    const { tenant, url } = next
    await this.#save('copying', next)
    try {
      const team = this.#lazy(tenant.id, url)
      await prepare(team, tenant)
      await moveSurely(this.#o.db, team, tenant.id)
      await this.#setState(tenant.id, 'linked')
    } catch (error) {
      await this.#setState(tenant.id, 'failed', messageOf(error))
      void this.#close(tenant.id)
      throw error
    }
  }

  /** Moves the rows of a tenant out of its team database, and removes the link. */
  async #leave(tenantId: string, onState?: () => void): Promise<void> {
    const link = await this.#link(tenantId)
    if (!link) return
    if (link.state !== 'failed') {
      await this.#setState(tenantId, 'unlinking')
      onState?.()
      try {
        await moveSurely(this.#lazy(tenantId, link.url), this.#o.db, tenantId, true)
      } catch (error) {
        await this.#setState(tenantId, 'linked', messageOf(error))
        throw error
      }
    }
    await this.#o.db.query('delete from tenant_databases where tenant_id = $1', [tenantId])
    void this.#close(tenantId)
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
      void this.#close(id)
    }
  }

  /** Closes each pool with no use for 5 minutes. The next query opens it again. */
  async closeIdle(): Promise<void> {
    const now = this.#now()
    for (const pool of this.#pools.values())
      if (pool.db && pool.uses.size === 0 && now - pool.usedAt > TEAM_IDLE_MS) {
        const db = pool.db
        pool.db = null
        await db.close().catch(this.#o.onError)
      }
  }

  async close(): Promise<void> {
    await Promise.all([...this.#pools.keys()].map(id => this.#close(id)))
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
    return { ...info, sealed, url: this.#open(this.#o.key, sealed) }
  }

  /** The URL of a seal. Another KB_DATABASE_KEY does not open it. */
  #open(key: string, sealed: string): string {
    try {
      return openSealed(key, sealed)
    } catch {
      throw new LinkError(
        409,
        'KB_DATABASE_KEY changed, so the server cannot open the team database. Link it again.',
      )
    }
  }

  async #setState(tenantId: string, state: LinkState, error = ''): Promise<void> {
    await this.#o.db.query(
      `update tenant_databases set state = $2, error = $3, updated_at = now(),
         linked_at = case when $2 = 'linked' then now() else linked_at end
       where tenant_id = $1`,
      [tenantId, state, error],
    )
  }

  /** A Db for the team database that opens its pool at each use, after an idle close. */
  #lazy(tenantId: string, url: string): Db {
    const use = <T>(work: (db: Db) => Promise<T>): Promise<T> => {
      let entry = this.#pools.get(tenantId)
      if (!entry || entry.url !== url) {
        // A request from before a change of the link still has the other URL.
        if (entry) void this.#end(entry)
        entry = { url, db: null, usedAt: 0, uses: new Set() }
        this.#pools.set(tenantId, entry)
      }
      entry.usedAt = this.#now()
      entry.db ??= this.#connect(url)
      const { uses } = entry
      const used = work(entry.db)
      uses.add(used)
      const end = () => void uses.delete(used)
      used.then(end, end)
      return used
    }
    return {
      query: (sql, params) => use(db => db.query(sql, params)),
      transaction: work => use(db => db.transaction(work)),
      close: async () => {},
    }
  }

  /** Closes the pool of a tenant. The next use opens another one. */
  async #close(tenantId: string): Promise<void> {
    const entry = this.#pools.get(tenantId)
    this.#pools.delete(tenantId)
    if (entry) await this.#end(entry)
  }

  /**
   * Closes a pool after its last request: a request that waits for a connection of a closed pool
   * never gets an answer. A database that is gone can make this slow, so a change of the link
   * does not wait for it.
   */
  async #end({ db, uses }: Pool): Promise<void> {
    if (!db) return
    await Promise.allSettled(uses)
    await db.close().catch(this.#o.onError)
  }
}
