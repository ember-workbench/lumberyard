// The feature flags of the user in the team (CONTRACT.md: `GET /api/orgs/<org>/flags`, Benchdog).
// The server evaluates them and gives the values. They go to the `benchdog` service as its
// payload, so templates use `<Flag @key="kb.comments">` and `(enabled "kb.editing")` of
// `@benchdog-ts/ember`.
import Service, { service } from '@ember/service'
import type BenchdogService from '@benchdog-ts/ember/services/benchdog'
import { defineFlags } from '@benchdog-ts/client'
import { orgApi } from 'kb/lib/org'
import type ApiService from './api.ts'

/** The flags of the app. */
export const flags = defineFlags({
  'kb.comments': { type: 'boolean' },
  'kb.editing': { type: 'boolean' },
  // The team livery in the workspace and in the pages of the frame.
  'kb.team-livery': { type: 'boolean' },
  // The files of the team (ADR-0011). It is the setting `KB_DRIVE` of the server.
  'lumberyard.files': { type: 'boolean' },
  // The Storage dialog of an owner (PRD Storage and Hosting Modes, WI-2).
  'lumberyard.storage-modes': { type: 'boolean' },
})

declare module '@benchdog-ts/ember' {
  interface BenchdogRegistry {
    flags: typeof flags
  }
}

export type FlagValues = Record<keyof typeof flags, boolean>

export default class FlagsService extends Service {
  @service declare api: ApiService
  @service declare benchdog: BenchdogService

  #loaded = false

  /**
   * Reads the flags of the user and gives them to Benchdog. With no answer, each flag keeps its
   * value. At the first load, it is off.
   */
  async load(): Promise<void> {
    try {
      this.#give(await this.api.json<Record<string, unknown>>(orgApi('/flags')))
      this.#loaded = true
    } catch {
      if (!this.#loaded) this.#give({})
    }
  }

  /** Each flag is off: the app shows no team. Benchdog needs values before the first render. */
  allOff(): void {
    this.#give({})
  }

  #give(values: Record<string, unknown>): void {
    const payload = {
      generatedAt: new Date().toISOString(),
      flags: Object.fromEntries(
        Object.keys(flags).map(key => [key, { value: values[key] === true, variation: null }]),
      ),
    }
    this.benchdog.configure({ flags, payload, live: false })
  }

  get comments(): boolean {
    return this.benchdog.enabled('kb.comments')
  }

  get editing(): boolean {
    return this.benchdog.enabled('kb.editing')
  }

  /** The files of the team: the flag `lumberyard.files`. */
  get files(): boolean {
    return this.benchdog.enabled('lumberyard.files')
  }

  /** The Storage dialog of an owner: the flag `lumberyard.storage-modes`. */
  get storageModes(): boolean {
    return this.benchdog.enabled('lumberyard.storage-modes')
  }

  /** The team livery: the flag `kb.team-livery`. */
  get teamLivery(): boolean {
    return this.benchdog.enabled('kb.team-livery')
  }
}

declare module '@ember/service' {
  interface Registry {
    flags: FlagsService
  }
}
