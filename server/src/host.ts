// What the parts of the server share: the log, the errors and the bus of the instance, the
// configured index, and the settings that a reload reads again.
import { randomUUID } from 'node:crypto'
import type { FlagSet } from '@benchdog-ts/core'
import type { KbOptions } from './app.ts'
import type { Bus } from './bus.ts'
import type { Config } from './config.ts'
import { loadFlagSet } from './flags.ts'
import { IndexSource } from './index-source.ts'
import { loadPeople } from './people.ts'
import type { People } from './people.ts'

/** The shortest time between two loads of a configured index that did not load. */
const INDEX_RETRY_MS = 30_000

/** A message of the bus of Lumberyard. `from` is the instance that sent it. */
export type BusNote =
  | { from: string; kind: 'index'; tenant: string }
  | { from: string; kind: 'reload' }
  // A setting of a tenant changed (its record setting): forget the cached tenant.
  | { from: string; kind: 'tenant'; slug: string }

/** What each part of the server needs from the outside, with the defaults. */
export class Host {
  readonly log: (message: string) => void
  readonly onError: (error: unknown) => void
  readonly bus: Bus | null
  /** The id of this instance on the bus. */
  readonly instance = randomUUID()
  readonly #waitUntil: KbOptions['waitUntil']

  constructor(options: KbOptions) {
    this.log = options.log ?? (message => console.log(message))
    this.onError = options.onError ?? (error => console.error(error))
    this.bus = options.bus ?? null
    this.#waitUntil = options.waitUntil
  }

  /** Keeps a function alive until the work ends, after its answer. */
  readonly background = (work: Promise<unknown>): void => this.#waitUntil?.(work)

  /** Sends a note to the other instances. An error goes to onError. */
  tell(
    note: { kind: 'index'; tenant: string } | { kind: 'reload' } | { kind: 'tenant'; slug: string },
  ) {
    const message: BusNote = { from: this.instance, ...note }
    if (this.bus) this.background(this.bus.publish(message).catch(this.onError))
  }
}

/**
 * The configured index. On Vercel each cold start loads it from the site. A failed load does not
 * stop the start: the configured tenant answers 503 until its index loads (ADR-0007).
 */
export class ConfiguredIndex {
  readonly source: IndexSource
  readonly #onError: (error: unknown) => void
  #retryAt = 0

  constructor({ config, fetch }: KbOptions, onError: (error: unknown) => void) {
    this.source = new IndexSource({ location: config.index, pagesRoot: config.pagesRoot, fetch })
    this.#onError = onError
  }

  /** Loads the index when it is not loaded. It tries at most each 30 seconds. */
  readonly ensure = async (): Promise<boolean> => {
    if (this.source.loaded) return true
    if (Date.now() < this.#retryAt) return false
    this.#retryAt = Date.now() + INDEX_RETRY_MS
    try {
      await this.source.load()
      return true
    } catch (error) {
      this.#onError(error)
      return false
    }
  }
}

/** `people.json` and the flags: a reload reads them again. */
export class Settings {
  people: People = new Map()
  flagSet: FlagSet = { flags: {} }
  readonly #config: Config

  constructor(config: Config) {
    this.#config = config
  }

  async load(): Promise<void> {
    this.people = await loadPeople(this.#config.people)
    this.flagSet = await loadFlagSet(this.#config.flags)
  }
}
