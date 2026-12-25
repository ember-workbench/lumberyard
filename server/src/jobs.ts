// The work that no request starts: the jobs of the timers and of the cron routes, and the notes of
// the other instances (ADR-0007).
import { PgBus } from './bus.ts'
import type { Config } from './config.ts'
import type { Db } from './db.ts'
import type { BusNote, Host, Settings } from './host.ts'
import type { IndexSource } from './index-source.ts'
import type { TeamDatabases } from './team-databases.ts'
import { reindex } from './tenancy.ts'
import type { Tenancy } from './tenancy.ts'
import { PURGE_DAYS } from './webhook.ts'

/** The work of the timers, of the cron jobs and of the notes of the bus. */
export class Jobs {
  readonly #db: Db
  readonly #host: Host
  readonly #index: IndexSource
  readonly #settings: Settings
  readonly #tenancy: Tenancy

  constructor(parts: {
    db: Db
    host: Host
    /** The configured index. */
    index: IndexSource
    settings: Settings
    tenancy: Tenancy
  }) {
    this.#db = parts.db
    this.#host = parts.host
    this.#index = parts.index
    this.#settings = parts.settings
    this.#tenancy = parts.tenancy
  }

  /** Loads the index, people.json and the flags again, and checks the anchors of changed pages. */
  readonly reload = async (): Promise<void> => {
    let changed: string[] = []
    try {
      changed = await this.#index.load()
    } catch (error) {
      // The last index stays. The next reload tries again.
      this.#host.onError(error)
    }
    await this.#settings.load()
    if (changed.length > 0) this.#host.log(`The index changed: ${changed.length} page(s).`)
    for (const context of await this.#tenancy.hub.loaded()) await context.reanchor.run()
  }

  /** Loads the configured index again, tells the other instances, and reads the repos. */
  readonly readIndexes = async (): Promise<void> => {
    await this.reload()
    this.#host.tell({ kind: 'reload' })
    const { indexer } = this.#tenancy
    if (!indexer) return
    await indexer.catchUp()
    await indexer.idle()
  }

  /** Checks the open pull requests of the notes of each loaded context. */
  readonly checkPulls = async (): Promise<void> => {
    for (const context of await this.#tenancy.hub.loaded()) await context.publisher.checkPulls()
  }

  /**
   * Deletes the data of a tenant that is uninstalled for PURGE_DAYS, the old deliveries, and the
   * old large messages of the bus.
   */
  readonly purge = async (): Promise<void> => {
    const { databases, store } = this.#tenancy
    const before = new Date(Date.now() - PURGE_DAYS * 86_400_000)
    await databases.purge(before)
    const gone = await store.purge(before)
    await store.purgeDeliveries(before)
    await PgBus.purge(this.#db)
    if (gone.length > 0) this.#host.log(`Deleted the data of ${gone.length} uninstalled tenant(s).`)
  }

  /**
   * Does the work of a note of another instance: a tenant with a new index, a reload of the
   * configured index, or a tenant with a new setting.
   */
  readonly receive = (message: unknown): void => {
    const note = message as Partial<BusNote>
    if (note.from === this.#host.instance) return
    const work = this.#workOf(note)
    if (work) this.#host.background(work.catch(this.#host.onError))
  }

  #workOf(note: Partial<BusNote>): Promise<void> | null {
    const { hub } = this.#tenancy
    if (note.kind === 'reload') return this.reload()
    if (note.kind === 'index' && typeof note.tenant === 'string') return reindex(hub, note.tenant)
    if (note.kind === 'tenant' && typeof note.slug === 'string')
      return Promise.resolve(hub.forget(note.slug))
    return null
  }
}

/** Runs each job of the config again and again. Gives a function that stops them. */
export function startTimers(
  config: Config,
  jobs: Jobs,
  databases: TeamDatabases,
  { onError }: Host,
) {
  const work: [number, () => Promise<unknown>][] = [
    [config.indexReloadSeconds, jobs.reload],
    [config.prCheckSeconds, jobs.checkPulls],
    [config.purgeSeconds, jobs.purge],
    [60, () => databases.closeIdle()],
  ]
  const timers = work
    .filter(([seconds]) => seconds > 0)
    .map(([seconds, run]) => setInterval(() => void run().catch(onError), seconds * 1000).unref())
  return () => {
    for (const timer of timers) clearInterval(timer)
  }
}
