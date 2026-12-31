// The livery of the current team (PRD Re-skin and Team Livery, FR-16, FR-17, FR-18), with the
// flag `kb.team-livery`. The `org` route loads it with the team, and the
// `page` route reads it again on each page that the user opens, so a member gets a new livery on
// the next page load. The application template puts `css` in a `<style>`. The page in the frame gets
// `pageCss`, with the highlight styles.
import Service, { service } from '@ember/service'
import { tracked } from '@glimmer/tracking'
import { appCss, frameCss, logoSrc } from 'kb/lib/livery'
import type { Livery, LiveryDocument } from 'kb/lib/livery'
import { orgApi } from 'kb/lib/org'
import type ApiService from './api.ts'
import type FlagsService from './flags.ts'

export default class LiveryService extends Service {
  @service declare api: ApiService
  @service declare flags: FlagsService

  /** The effective livery of the team, or null (the flag is off, or no answer yet). */
  @tracked livery: Livery | null = null

  /** The number of the last change of the livery: an older answer of `load` does not apply. */
  #seq = 0

  /** True when the app shows the team livery. */
  get on(): boolean {
    return this.flags.teamLivery
  }

  /** The CSS of the workspace tokens, or ''. The default livery keeps the re-skin tokens. */
  get css(): string {
    return this.team ? appCss(this.team) : ''
  }

  /** The CSS of the livery for a page in the frame, or '' (FR-17). */
  get pageCss(): string {
    return this.team ? frameCss(this.team) : ''
  }

  /** The livery of the team for the brand of the sidebar; null for the Lumberyard default. */
  get team(): Livery | null {
    return this.on && this.livery?.source !== 'default' ? this.livery : null
  }

  /** The `src` of the logo of the team, or null. */
  get logo(): string | null {
    const src = logoSrc(this.team?.logoUrl)
    return src ? this.api.logoUrl(src) : null
  }

  /** Reads the effective livery of the team. With no answer, the app keeps the livery it has. */
  async load(): Promise<void> {
    if (!this.on) return
    const seq = ++this.#seq
    try {
      const answer = await this.api.json<LiveryDocument>(orgApi('/livery'))
      // A newer load or a save came after this request: its livery stays.
      if (seq === this.#seq) this.use(answer.data.attributes)
    } catch {
      // The workspace keeps its colours: the livery is not necessary to read the pages.
    }
  }

  /** Shows a livery in the app and in the page of the frame: an answer of the server. */
  use(livery: Livery): void {
    this.#seq++
    this.livery = livery
  }
}

declare module '@ember/service' {
  interface Registry {
    livery: LiveryService
  }
}
