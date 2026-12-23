// A page with its comments: the page in a frame, the highlights of the threads in it, the "Add
// comment" button on a selection, and the comment margin.
//
// The app reads the document of the frame (same origin) and never changes it: the highlights are
// CSS Custom Highlights, and the button is over the frame, in the app.
//
// The anchors are made and found in the text of the HTML of the page (`lib/anchor.ts`), as the
// server does. The page in the frame only gives the selection and the place of each highlight.
import Component from '@glimmer/component'
import type Owner from '@ember/owner'
import { cached, tracked } from '@glimmer/tracking'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { htmlSafe } from '@ember/template'
import type { SafeString } from '@ember/template'
import { modifier } from 'ember-modifier'
import { Button } from '@ember-joinery/ember'
import type { DovetailService, LivePresence } from '@dovetail-ts/ember'
import type { JsonApiDocument } from '@dovetail-ts/protocol'
import { anchorOfSelection, placeAnchor, pageText } from 'kb/lib/anchor'
import type { Anchor, PageText } from 'kb/lib/anchor'
import { paint, pointAt, unpaint } from 'kb/lib/highlights'
import type { IndexPage } from 'kb/lib/kb-index'
import { orgApi } from 'kb/lib/org'
import { anchorOf, pageRoom, withLinkage } from 'kb/lib/records'
import type { StoreService } from 'kb/lib/records'
import type ApiService from 'kb/services/api'
import type CommentsService from 'kb/services/comments'
import type FlagsService from 'kb/services/flags'
import type LayoutService from 'kb/services/layout'
import type SessionService from 'kb/services/session'
import CommentMargin from './comment-margin.gts'
import type { MarginGroup, PlacedThread } from './comment-margin.gts'
import PageFrame from './page-frame.gts'
import Inspector from './inspector.gts'

/** The text of a new thread: its anchor, and its range in the frame. */
interface Selected {
  anchor: Anchor
  range: Range
}

/** A selection in the page: its anchor, or the reason why it cannot have one. */
interface SelectedText {
  range: Range
  anchor: Anchor | null
  problem: string | null
}

export interface PageReaderSignature {
  Args: {
    page: IndexPage
    section: string | null
    thread: string | null
    onSection: (section: string | null) => void
    onThread: (thread: string | null) => void
  }
}

export default class PageReader extends Component<PageReaderSignature> {
  @service declare api: ApiService
  @service declare comments: CommentsService
  @service declare dovetail: DovetailService
  @service declare flags: FlagsService
  /** The panes of the workspace (`layout` is the counter of the frame layout). */
  @service('layout') declare panes: LayoutService
  @service declare session: SessionService
  @service declare store: StoreService

  /** The document of the page in the frame, once it has loaded. */
  @tracked doc: Document | null = null
  @tracked frame: HTMLIFrameElement | null = null
  /** The text of the HTML of the page, where the anchors are. */
  @tracked text: PageText | null = null
  /** The text that the reader selected in the page, with its anchor. */
  @tracked selected: SelectedText | null = null
  /** The text of a new thread, while its first comment is written. */
  @tracked draft: Selected | null = null
  @tracked showResolved = false
  @tracked loading = false
  @tracked error: string | null = null
  /** Changes when the page in the frame scrolls or resizes, for the place of the button. */
  @tracked layout = 0
  /** The readers of the page. */
  presence: LivePresence | null = null
  #revealed: string | null = null

  constructor(owner: Owner, args: PageReaderSignature['Args']) {
    super(owner, args)
    if (this.live) {
      this.dovetail.subscribe(this, this.room)
      this.presence = this.dovetail.presence(this, this.room)
      void this.load()
      void this.loadText()
    }
  }

  get room(): string {
    return pageRoom(this.args.page.id)
  }

  /** True when the comments are on for the user: the flag, and a user who can read them. */
  get live(): boolean {
    return this.flags.comments && this.session.canRead
  }

  get notice(): string | null {
    if (!this.session.signedIn) return 'Sign in to read and write comments.'
    if (!this.session.canRead) return 'Only the people of this team can read the comments.'
    return this.error
  }

  /** The threads of the page, as the server has them. They go through the ledger of Dovetail. */
  async load(): Promise<void> {
    this.loading = true
    try {
      const document = await this.api.json<JsonApiDocument>(
        orgApi(`/threads?page=${encodeURIComponent(this.args.page.id)}`),
      )
      const ledger = this.dovetail.sync?.ledger
      if (ledger) ledger.receive({ op: 'upsert', document })
      else this.store.push(withLinkage(document) as Parameters<StoreService['push']>[0])
    } catch (error) {
      this.error = `The comments did not load: ${error instanceof Error ? error.message : String(error)}`
    } finally {
      this.loading = false
    }
  }

  /** The text of the HTML of the page (the same URL as the frame). */
  async loadText(): Promise<void> {
    try {
      this.text = pageText(await this.api.pageHtml(this.args.page.id))
    } catch (error) {
      this.error = `The text of the page did not load: ${error instanceof Error ? error.message : String(error)}`
    }
  }

  /**
   * Each thread of the page, with where its text is. A thread whose text is not in the HTML of
   * the page is outdated, as the server says (it can say it later, on its next check).
   */
  @cached
  get placed(): PlacedThread[] {
    const { doc, text } = this
    return this.comments.threadsOf(this.args.page.id).map(thread => {
      const place = placeAnchor(anchorOf(thread), text, doc)
      return {
        id: thread.id,
        thread,
        outdated: Boolean(thread.state?.isOutdated) || place.lost,
        range: place.range,
        start: place.start ?? Number.MAX_SAFE_INTEGER,
      }
    })
  }

  get draftAnchor(): Anchor | null {
    return this.draft?.anchor ?? null
  }

  get openCount(): number {
    return this.placed.filter(p => !p.thread.state?.isResolved).length
  }

  get resolvedCount(): number {
    return this.placed.filter(p => p.thread.state?.isResolved).length
  }

  /** The threads by section, in the order of the sections of the page. */
  get groups(): MarginGroup[] {
    const sections = this.args.page.sections
    const order = new Map(sections.map((section, i) => [section.id, i]))
    const rank = (key: string) => (key === '' ? -1 : (order.get(key) ?? sections.length))
    const byKey = new Map<string, PlacedThread[]>()
    for (const placed of this.placed) {
      if (!this.showResolved && placed.thread.state?.isResolved) continue
      const key = placed.thread.anchor?.section ?? ''
      byKey.set(key, [...(byKey.get(key) ?? []), placed])
    }
    const time = (p: PlacedThread) => p.thread.createdAt ?? '￿'
    return [...byKey.keys()]
      .sort((a, b) => rank(a) - rank(b))
      .map(key => ({
        id: key || null,
        title: key ? (sections.find(s => s.id === key)?.title ?? key) : 'Whole page',
        threads: (byKey.get(key) ?? []).sort(
          (a, b) => a.start - b.start || time(a).localeCompare(time(b)),
        ),
      }))
  }

  /** Where the "Add comment" button goes: under the selection, over the frame. */
  get buttonStyle(): SafeString | null {
    void this.layout
    const { selected, frame } = this
    if (!selected || !frame || !this.live || !this.session.canComment) return null
    const rect = selected.range.getBoundingClientRect()
    if (rect.bottom < 0 || rect.top > frame.clientHeight) return null
    const top = frame.offsetTop + rect.bottom + 6
    const left = frame.offsetLeft + Math.max(8, Math.min(rect.left, frame.clientWidth - 150))
    return htmlSafe(`top: ${Math.round(top)}px; left: ${Math.round(left)}px;`)
  }

  setDocument = (doc: Document | null): void => {
    this.doc = doc
    const frame = doc?.defaultView?.frameElement
    this.frame = frame instanceof HTMLIFrameElement ? frame : null
    this.selected = null
  }

  setFocus = (threadId: string): void => {
    this.#revealed = null
    this.args.onThread(threadId)
  }

  toggleResolved = (): void => {
    this.showResolved = !this.showResolved
  }

  typing = (): void => {
    this.presence?.typing()
  }

  addComment = (): void => {
    const anchor = this.selected?.anchor
    if (!this.selected || !anchor) return
    this.draft = { anchor, range: this.selected.range }
    this.selected = null
    // In the workspace, the form is in the Comments tab of the inspector: show it.
    this.panes.openComments()
  }

  cancelDraft = (): void => {
    this.draft = null
  }

  submitDraft = async (body: string): Promise<void> => {
    const draft = this.draft
    if (!draft) return
    const id = await this.comments.createThread(this.args.page.id, draft.anchor, body)
    this.draft = null
    this.presence?.stopTyping()
    this.doc?.getSelection()?.removeAllRanges()
    this.setFocus(id)
  }

  #readSelection(doc: Document): void {
    if (!this.live) return
    const selection = doc.getSelection()
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      this.selected = null
      return
    }
    const range = selection.getRangeAt(0)
    const found = this.text ? anchorOfSelection(range, this.text, this.args.page.sha256) : null
    this.selected = found ? { range: range.cloneRange(), ...found } : null
  }

  /** A click on the text of a thread focuses the thread. */
  #click(doc: Document, event: MouseEvent): void {
    const selection = doc.getSelection()
    if (selection && !selection.isCollapsed) return
    const point = pointAt(doc, event.clientX, event.clientY)
    if (!point) return
    const hit = this.placed.find(placed => {
      if (!placed.range || placed.outdated || placed.thread.state?.isResolved) return false
      try {
        return placed.range.isPointInRange(point.node, point.offset)
      } catch {
        return false
      }
    })
    if (!hit) return
    this.setFocus(hit.thread.id)
    this.panes.openComments()
  }

  /** Listens to the page in the frame: the selection, the clicks, the scroll. */
  listen = modifier((_element: HTMLElement, [doc]: [Document | null]) => {
    if (!doc) return
    const win = doc.defaultView
    const onSelection = () => this.#readSelection(doc)
    const onClick = (event: MouseEvent) => this.#click(doc, event)
    const onLayout = () => {
      this.layout++
    }
    // The shortcuts of the workspace also work when the focus is in the page.
    const onKey = this.panes.onKey
    doc.addEventListener('selectionchange', onSelection)
    doc.addEventListener('click', onClick)
    if (onKey) doc.addEventListener('keydown', onKey)
    win?.addEventListener('scroll', onLayout, { passive: true })
    win?.addEventListener('resize', onLayout)
    return () => {
      doc.removeEventListener('selectionchange', onSelection)
      doc.removeEventListener('click', onClick)
      if (onKey) doc.removeEventListener('keydown', onKey)
      win?.removeEventListener('scroll', onLayout)
      win?.removeEventListener('resize', onLayout)
    }
  })

  /** Paints the open threads, the thread in focus and the draft in the page. */
  highlight = modifier(
    (
      _element: HTMLElement,
      [doc, placed, focused, draft]: [
        Document | null,
        PlacedThread[],
        string | null,
        Selected | null,
      ],
    ) => {
      if (!doc) return
      const shown = placed.filter(p => p.range && !p.outdated)
      const ranges = (list: PlacedThread[]) => list.flatMap(p => (p.range ? [p.range] : []))
      paint(doc, {
        thread: ranges(shown.filter(p => p.thread.id !== focused && !p.thread.state?.isResolved)),
        active: ranges(shown.filter(p => p.thread.id === focused)),
        draft: draft ? [draft.range] : [],
      })
      return () => unpaint(doc)
    },
  )

  /** Scrolls the page to the text of the thread in focus, once for each thread. */
  reveal = modifier((_element: HTMLElement, [focused, placed]: [string | null, PlacedThread[]]) => {
    if (!focused || focused === this.#revealed) return
    const range = placed.find(p => p.thread.id === focused)?.range
    if (!range) return
    this.#revealed = focused
    range.startContainer.parentElement?.scrollIntoView({ block: 'center' })
  })

  <template>
    {{#let
      (component
        CommentMargin
        groups=this.groups
        openCount=this.openCount
        resolvedCount=this.resolvedCount
        showResolved=this.showResolved
        onToggleResolved=this.toggleResolved
        focused=@thread
        onFocus=this.setFocus
        presence=this.presence
        draft=this.draftAnchor
        onSubmitDraft=this.submitDraft
        onCancelDraft=this.cancelDraft
        onTyping=this.typing
        notice=this.notice
        loading=this.loading
      )
      as |Margin|
    }}
      <div class='kb-reader-body'>
        <PageFrame
          @page={{@page}}
          @section={{@section}}
          @onSection={{@onSection}}
          @onDocument={{this.setDocument}}
        >
          {{#if this.buttonStyle}}
            {{#if this.selected.anchor}}
              <Button
                @size='sm'
                class='kb-add-comment'
                style={{this.buttonStyle}}
                data-test-add-comment
                {{on 'click' this.addComment}}
              >Add comment</Button>
            {{else if this.selected.problem}}
              <p
                class='kb-selection-note'
                style={{this.buttonStyle}}
                role='status'
                data-test-selection-note
              >
                {{this.selected.problem}}
              </p>
            {{/if}}
          {{/if}}
          <span
            hidden
            {{this.listen this.doc}}
            {{this.highlight this.doc this.placed @thread this.draft}}
            {{this.reveal @thread this.placed}}
          ></span>
        </PageFrame>

      </div>
      {{! In the workspace, the margin is in the Comments tab of the inspector, in the Aside region. }}

      {{#if this.panes.inspectorHost}}
        {{#in-element this.panes.inspectorHost insertBefore=null}}
          <Inspector
            @page={{@page}}
            @section={{@section}}
            @onSection={{@onSection}}
            @commentCount={{if this.flags.comments this.openCount null}}
          >
            <Margin />
          </Inspector>
        {{/in-element}}
      {{/if}}

    {{/let}}
  </template>
}
