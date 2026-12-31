// A Skillsaw page in a frame, in embed mode (`?kb=1`). The page has scripts of its author, so it
// has an origin of its own (`sandbox`), and the app cannot read its document. Two scripts in the
// page talk to the app with messages:
//
// - The runtime of Skillsaw (`skillsawKb: 1`): the page sends `ready`, `nav`, `at`, `open`, `md`
//   and `save`; the app sends `theme` and `go`.
// - Our script (`lib/frame-messages.ts`), for the selection and the highlights.
//
// Each script of the page can send these messages, so the app takes them as the text of a stranger.
import Component from '@glimmer/component'
import { tracked } from '@glimmer/tracking'
import { service } from '@ember/service'
import type RouterService from '@ember/routing/router-service'
import { modifier } from 'ember-modifier'
import { Alert } from '@ember-joinery/ember'
import { pageEvent } from 'kb/lib/frame-messages'
import type { Mark, PageEvent, PageState } from 'kb/lib/frame-messages'
import { highlightCss } from 'kb/lib/highlights'
import { pageIdAt } from 'kb/lib/kb-index'
import type { IndexPage } from 'kb/lib/kb-index'
import type ApiService from 'kb/services/api'
import type FlagsService from 'kb/services/flags'
import type KbService from 'kb/services/kb'
import { SHORTCUTS } from 'kb/services/layout'
import type LayoutService from 'kb/services/layout'
import type { Theme } from 'kb/services/layout'
import type LiveryService from 'kb/services/livery'

/** A message of the page to the app. */
interface PageMessage {
  skillsawKb: 1
  type: string
  [key: string]: unknown
}

function isPageMessage(data: unknown): data is PageMessage {
  if (typeof data !== 'object' || data === null) return false
  const message = data as { skillsawKb?: unknown; type?: unknown }
  return message.skillsawKb === 1 && typeof message.type === 'string'
}

/** A path, an id or a URL of a message. A longer text is not one of them. */
const text = (value: unknown): string =>
  typeof value === 'string' && value.length <= 4000 ? value : ''

function decode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export interface PageFrameSignature {
  Element: HTMLDivElement
  Args: {
    page: IndexPage
    /** The section to show. A change scrolls the page to it. */
    section?: string | null
    /** The texts to highlight, and the id of the one that the page scrolls to. */
    marks?: Mark[]
    reveal?: string | null
    /** Gets the events of the page: its load, the selection, a click on a mark. */
    onEvent?: (event: PageEvent) => void
    /** A link of the page to one of its own sections. */
    onSection?: (section: string | null) => void
    /** The section that the reader sees now (the `at` message). */
    onAt?: (section: string) => void
  }
  Blocks: { default: [] }
}

export default class PageFrame extends Component<PageFrameSignature> {
  @service declare api: ApiService
  @service declare flags: FlagsService
  @service declare kb: KbService
  @service declare layout: LayoutService
  @service declare livery: LiveryService
  @service declare router: RouterService

  /** True when the page said `ready`. */
  @tracked ready = false
  /** True when the frame has loaded the page. */
  @tracked loaded = false
  @tracked notice: string | null = null
  /** Changes when a page has loaded with our script: it then gets its state. */
  @tracked loads = 0
  #frame: HTMLIFrameElement | null = null
  /** The section of the last `go`. */
  #went: string | undefined
  /** The theme of the last `theme` message. */
  #sentTheme: Theme | undefined

  /** The theme of the page: the theme of the workspace. */
  get theme(): Theme {
    return this.layout.theme
  }

  get src(): string {
    return this.api.frameUrl(this.args.page.id)
  }

  /** Listens to the frame: its load, and the messages of its page. */
  frame = modifier((iframe: HTMLIFrameElement) => {
    this.#frame = iframe
    const onMessage = (event: MessageEvent) => {
      if (!iframe.contentWindow || event.source !== iframe.contentWindow) return
      if (isPageMessage(event.data)) this.#receive(event.data)
      const ours = pageEvent(event.data)
      if (ours) this.#hear(ours)
    }
    const onLoad = () => {
      this.loaded = true
    }
    window.addEventListener('message', onMessage)
    iframe.addEventListener('load', onLoad)
    return () => {
      window.removeEventListener('message', onMessage)
      iframe.removeEventListener('load', onLoad)
      this.#frame = null
    }
  })

  /**
   * Sends the marks and the styles, after each load and each change. A modifier runs after the
   * render, so the colours of a new livery or theme are in the styles of the app then.
   */
  sendState = modifier(
    (
      _element: HTMLIFrameElement,
      [loads, marks, reveal, theme]: [number, Mark[] | undefined, string | null | undefined, Theme],
    ) => {
      // `highlightCss` reads the colours of the theme from the page: the theme is not in the state.
      void theme
      if (loads === 0) return
      const state: PageState = {
        css: `${this.livery.pageCss}\n${highlightCss()}`,
        marks: marks ?? [],
        reveal: reveal ?? null,
        shortcuts: SHORTCUTS,
      }
      this.#post({ lumberyard: state })
    },
  )

  /** Sends `theme` when the theme of the workspace changes, once the page is ready. */
  sendTheme = modifier((_element: HTMLIFrameElement, [theme]: [Theme]) => {
    if (!this.ready || theme === this.#sentTheme) return
    this.#sentTheme = theme
    this.#tell({ theme })
  })

  /** Sends `go` when the section changes, once the page is ready. */
  goTo = modifier((_element: HTMLIFrameElement, [section]: [string | null | undefined]) => {
    if (!this.ready) return
    const part = section ?? ''
    if (part === this.#went) return
    this.#went = part
    this.#tell({ go: part })
  })

  #tell(message: Record<string, unknown>): void {
    this.#post({ skillsawKb: 1, ...message })
  }

  /** The origin of the page has no name, so the target is `*`: send only what the page can know. */
  #post(message: object): void {
    this.#frame?.contentWindow?.postMessage(message, '*')
  }

  #hear(event: PageEvent): void {
    if (event.type === 'loaded') this.loads++
    if (event.type === 'shortcut') this.layout.shortcut(event.key)
    else this.args.onEvent?.(event)
  }

  #receive(message: PageMessage): void {
    switch (message.type) {
      case 'ready':
        // The page takes the theme of the app. Then the section of the URL, if any.
        this.#sentTheme = this.theme
        this.#tell({ theme: this.#sentTheme })
        this.ready = true
        break
      case 'nav':
        this.#navigate(text(message['path']), text(message['part']))
        break
      case 'at':
        if (text(message['id'])) this.args.onAt?.(text(message['id']))
        break
      case 'open':
        this.#open(text(message['href']))
        break
      case 'save':
        this.#save(text(message['filename']), message['data'])
        break
      default:
        // `md`: the app has no Markdown button.
        break
    }
  }

  /** A link of the page: a part of the same page, another page of the index, or neither. */
  #navigate(path: string, part: string): void {
    // The notice is about the link before.
    this.notice = null
    const own = this.args.page.id
    const here = this.#frame ? decode(new URL(this.#frame.src).pathname) : ''
    const index = this.kb.index
    const target = path === here ? own : index ? pageIdAt(index, path, own) : null
    if (target === own) {
      this.#went = part
      this.args.onSection?.(part || null)
    } else if (target) {
      this.router.transitionTo('org.page', target, {
        queryParams: { section: part || null, thread: null },
      })
    } else {
      this.notice = `No page of the knowledge base has the link ${path}.`
    }
  }

  /** A link to another site opens in a new tab, unless it is the public URL of a page. */
  #open(href: string): void {
    if (!/^https?:\/\//.test(href)) return
    const target = this.kb.index ? pageIdAt(this.kb.index, href) : null
    if (target) {
      const part = decode(new URL(href).hash.slice(1))
      this.router.transitionTo('org.page', target, {
        queryParams: { section: part || null, thread: null },
      })
      return
    }
    // From the app, the request would have the cookie of the person. A page must not send it.
    if (new URL(href).origin === location.origin) return
    window.open(href, '_blank', 'noopener')
  }

  /** The Markdown of the page, as a file. */
  #save(filename: string, data: unknown): void {
    if (typeof data !== 'string' || !/^[^/\\]+\.md$/i.test(filename)) return
    const url = URL.createObjectURL(new Blob([data], { type: 'text/markdown' }))
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  <template>
    <div
      class='kb-frame-box'
      data-test-page-frame-box
      data-ready={{if this.ready 'true' 'false'}}
      data-loaded={{if this.loaded 'true' 'false'}}
      ...attributes
    >
      {{#if this.notice}}
        <Alert @variant='destructive' class='kb-frame-notice' data-test-frame-notice as |a|>
          <a.Description>{{this.notice}}</a.Description>
        </Alert>
      {{/if}}
      <div class='kb-frame-view'>
        <iframe
          class='kb-frame'
          title={{@page.title}}
          src={{this.src}}
          sandbox={{this.api.frameSandbox}}
          allow='clipboard-write'
          data-test-page-frame
          {{this.frame}}
          {{this.sendState this.loads @marks @reveal this.theme}}
          {{this.sendTheme this.theme}}
          {{this.goTo @section}}
        ></iframe>
        {{yield}}
      </div>
    </div>
  </template>
}
