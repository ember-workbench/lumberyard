// The livery of the current team (PRD Re-skin and Team Livery, FR-16, FR-17, FR-18), with the
// flag `kb.team-livery`. The `org` route loads it with the team, and the
// `page` route reads it again on each page that the user opens, so a member gets a new livery on
// the next page load. The application template puts `css` in a `<style>`; `applyTo` writes the
// livery into the document of a page in the frame, next to the highlight styles.
import Service, { service } from '@ember/service'
import { tracked } from '@glimmer/tracking'
import { appCss, frameCss, logoSrc } from 'kb/lib/livery'
import type { Livery, LiveryDocument } from 'kb/lib/livery'
import { orgApi } from 'kb/lib/org'
import type ApiService from './api.ts'
import type FlagsService from './flags.ts'

type FrameWindow = Window & typeof globalThis

export default class LiveryService extends Service {
  @service declare api: ApiService
  @service declare flags: FlagsService

  /** The effective livery of the team, or null (the flag is off, or no answer yet). */
  @tracked livery: Livery | null = null

  /** The style sheet of each page document in the frame. */
  #sheets = new WeakMap<Document, CSSStyleSheet>()
  /**
   * The page documents that have the livery: a change of the livery goes to them too. The
   * references are weak, so an old page of the frame can go.
   */
  #docs = new Set<WeakRef<Document>>()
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

  /** Shows a livery in the app and in the pages of the frame: an answer of the server. */
  use(livery: Livery): void {
    this.#seq++
    this.livery = livery
    for (const ref of this.#docs) {
      const doc = ref.deref()
      if (doc?.defaultView) this.#write(doc)
      else this.#docs.delete(ref)
    }
  }

  /** Writes the livery into the document of a page in the frame (FR-17). */
  applyTo(doc: Document | null): void {
    // A browser with no adopted style sheets shows the page in its own colours.
    if (!doc?.defaultView || !this.on || !('adoptedStyleSheets' in doc)) return
    this.#docs.add(new WeakRef(doc))
    this.#write(doc)
  }

  /** Writes the CSS of the livery into the sheet of a page document. The default adds none. */
  #write(doc: Document): void {
    const win = doc.defaultView as FrameWindow
    const css = this.team ? frameCss(this.team) : ''
    let sheet = this.#sheets.get(doc)
    if (!sheet) {
      if (!css) return
      // A sheet of the window of the frame: a sheet of another window cannot be adopted.
      sheet = new win.CSSStyleSheet()
      this.#sheets.set(doc, sheet)
      doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet]
    }
    sheet.replaceSync(css)
  }
}

declare module '@ember/service' {
  interface Registry {
    livery: LiveryService
  }
}
