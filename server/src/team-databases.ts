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
import {
  OtherChange,
  canLeave,
  hasRows,
  hasTenant,
  moveRows,
  moveSurely,
  prepare,
  twice,
} from './team-rows.ts'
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

/** One link of a tenant. Each link has its own seal, also for the same URL. */
interface LinkId {
  tenantId: string
  sealed: string
}

/** The link that a tenant asks for. */
interface NewLink extends LinkId {
  tenant: Tenant
  url: string
  options: LinkOptions
}

/** A link as the shared database has it. */
type SavedLink = LinkInfo & LinkId

/** A link with its open URL. */
type Link = SavedLink & { url: string }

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

/**
 * Saves the state of a link. False when the tenant has another link now, or none. A link that is
 * not `copying` any more did not fail: its rows moved.
 */
async function saveState(db: Db, link: LinkId, state: LinkState, error = ''): Promise<boolean> {
  const { rows } = await db.query(
    `update tenant_databases set state = $2, error = $3, updated_at = now(),
       linked_at = case when $2 = 'linked' then now() else linked_at end
     where tenant_id = $1 and url_sealed = $4 and ($2 <> 'failed' or state = 'copying')
     returning state`,
    [link.tenantId, state, error, link.sealed],
  )
  return rows.length > 0
}

/** Stops a move when a link is not `linked` any more. A change of the link then waits for it. */
async function isLinked(tx: Db, { tenantId, sealed }: LinkId): Promise<void> {
  const { rows } = await tx.query(
    `select 1 from tenant_databases
     where tenant_id = $1 and url_sealed = $2 and state = 'linked' for share`,
    [tenantId, sealed],
  )
  if (rows.length === 0) throw new OtherChange()
}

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
      await moveRows(shared, team, tenantId, { start: tx => isLinked(tx, link) })
      return { db: team, readOnly: false }
    } catch (error) {
      if (error instanceof OtherChange) return this.route(tenantId)
      if (await hasTenant(team, tenantId)) throw error
      // The tenant left this database, and the server did not get the answer of it. Only this
      // link goes: another request can have changed it in between.
      this.#o.onError(error)
      await this.#remove(link, 'linked')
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
    const old = await (url === null
      ? this.#link(tenantId)
      : this.#current(await this.#saved(tenantId)))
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
    const sealed = seal(this.#checkedKey(url, tenant), url)
    const next = { tenantId: tenant.id, tenant, url, sealed, options }
    await this.#inTurn(tenant.id, async () => {
      const saved = await this.#saved(tenant.id)
      const old = await this.#current(saved)
      if (old && sameDatabase(old.url, url)) return this.#renew(old, next)
      // The rows go first to the shared database, and the link takes them along from there.
      if (old) await this.#leave(tenant.id, options.onState)
      await this.#enter(next, old ? null : saved)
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
   * `copying` is there only after a stop of the server in an earlier one. Its rows are in the shared
   * database, or an older server moved them and did not save that: then the shared one has none.
   */
  async #current(saved: SavedLink | null): Promise<Link | null> {
    if (!saved || saved.state === 'failed') return null
    if (saved.state === 'copying' && (await hasRows(this.#o.db, saved.tenantId))) return null
    try {
      return { ...saved, url: this.#open(saved.sealed) }
    } catch {
      // With another KB_DATABASE_KEY the old URL does not open. The new link is then the only way.
      return null
    }
  }

  /**
   * Saves the link of a tenant in the place of `old`, the link that the move read (null: none), and
   * tells it. Stops when the tenant has another link or another state now.
   */
  async #save(state: LinkState, next: NewLink, old: SavedLink | null): Promise<void> {
    const { tenantId, sealed, options } = next
    const { provider = 'url', project = '', onState } = options
    const sql = `insert into tenant_databases as t (tenant_id, provider, project, url_sealed, state)
       values ($1, $2, $3, $4, $5)
       on conflict (tenant_id) do update set provider = excluded.provider, project = excluded.project,
         url_sealed = excluded.url_sealed, state = excluded.state, error = '', updated_at = now()
       where t.url_sealed = $4 or (t.url_sealed = $6 and t.state = $7)
       returning state`
    const values = [tenantId, provider, project, sealed, state, old?.sealed, old?.state]
    const { rows } = await twice(() => this.#o.db.query(sql, values))
    if (rows.length === 0) throw new OtherChange()
    void this.#close(tenantId)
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
      await this.#setState(old, old.state, messageOf(error))
      throw error
    } finally {
      void team.close().catch(() => {})
    }
    await this.#save('linked', next, old)
  }

  /** Links a database that the tenant is not on, and moves its rows there. */
  async #enter(next: NewLink, old: SavedLink | null): Promise<void> {
    const { tenant, url } = next
    await this.#save('copying', next, old)
    try {
      const team = this.#lazy(tenant.id, url)
      await prepare(team, tenant)
      await moveSurely(this.#o.db, team, tenant.id, {
        // The state changes with the rows, in one transaction: they cannot be there without a link.
        // It also locks the row of the link, so another move waits, also when its lock is lost.
        start: async tx => {
          if (!(await saveState(tx, next, 'linked'))) throw new OtherChange()
        },
      })
    } catch (error) {
      await this.#setState(next, 'failed', messageOf(error))
      void this.#close(tenant.id)
      throw error
    }
  }

  /** Moves the rows of a tenant out of its team database, and removes the link. */
  async #leave(tenantId: string, onState?: () => void): Promise<void> {
    const link = await this.#link(tenantId)
    if (!link) return
    if (link.state !== 'failed') {
      if (!(await this.#setState(link, 'unlinking'))) throw new OtherChange()
      onState?.()
      try {
        await moveSurely(this.#lazy(tenantId, link.url), this.#o.db, tenantId, { leave: true })
      } catch (error) {
        // The rows of a link that is `copying` did not reach its database.
        const before = link.state === 'copying' ? 'copying' : 'linked'
        await this.#setState(link, before, messageOf(error))
        throw error
      }
    }
    await this.#remove(link, link.state === 'failed' ? 'failed' : 'unlinking')
    void this.#close(tenantId)
  }

  /** Removes a link in a state. Another link of the tenant, and the move of another one, stay. */
  async #remove({ tenantId, sealed }: LinkId, state: LinkState): Promise<void> {
    const sql =
      'delete from tenant_databases where tenant_id = $1 and url_sealed = $2 and state = $3'
    await twice(() => this.#o.db.query(sql, [tenantId, sealed, state]))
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

  async #saved(tenantId: string): Promise<SavedLink | null> {
    const { rows } = await this.#o.db.query<SavedLink>(
      `select provider, project, state, error, tenant_id as "tenantId", url_sealed as sealed
       from tenant_databases where tenant_id = $1`,
      [tenantId],
    )
    return rows[0] ?? null
  }

  async #link(tenantId: string): Promise<Link | null> {
    const saved = await this.#saved(tenantId)
    return saved && { ...saved, url: this.#open(saved.sealed) }
  }

  /** The URL of a seal. Another KB_DATABASE_KEY does not open it. */
  #open(sealed: string): string {
    if (!this.#o.key)
      throw new LinkError(503, 'KB_DATABASE_KEY is not set: a team database is linked.')
    try {
      return openSealed(this.#o.key, sealed)
    } catch {
      throw new LinkError(
        409,
        'KB_DATABASE_KEY changed, so the server cannot open the team database. Link it again.',
      )
    }
  }

  #setState(link: LinkId, state: LinkState, error?: string): Promise<boolean> {
    return twice(() => saveState(this.#o.db, link, state, error))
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
