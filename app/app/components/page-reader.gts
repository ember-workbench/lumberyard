// A page with its comments: the page in a frame, the highlights of the threads in it, the "Add
// comment" button on a selection, and the comment margin.
//
// The page has an origin of its own. Our script in it gives the selection and its place, and paints
// the highlights (`lib/frame-messages.ts`). The button is over the frame, in the app.
//
// The anchors are made and found in the text of the HTML of the page (`lib/anchor.ts`), as the
// server does.
import Component from '@glimmer/component'
import type Owner from '@ember/owner'
import { cached, tracked } from '@glimmer/tracking'
import { service } from '@ember/service'
import { htmlSafe } from '@ember/template'
import type { SafeString } from '@ember/template'
import type { DovetailService, LivePresence } from '@dovetail-ts/ember'
import type { JsonApiDocument } from '@dovetail-ts/protocol'
import { anchorOfSelection, placeAnchor, pageText } from 'kb/lib/anchor'
import type { Anchor, PageText, SelectionAnchor } from 'kb/lib/anchor'
import type { Box, Mark, PageEvent } from 'kb/lib/frame-messages'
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
import SelectionTools from './selection-tools.gts'

/** The id of the mark of the new thread. The id of a thread is a UUID. */
const DRAFT = 'draft'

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

  /** The text of the HTML of the page, where the anchors are. */
  @tracked text: PageText | null = null
  /** The text that the reader selected in the page, with its anchor. */
  @tracked selected: SelectionAnchor | null = null
  /** Where the selection is in the window of the frame. */
  @tracked box: Box | null = null
  /** The text of a new thread, while its first comment is written. */
  @tracked draft: Anchor | null = null
  @tracked showResolved = false
  @tracked loading = false
  @tracked error: string | null = null
  /** The readers of the page. */
  presence: LivePresence | null = null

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
    return this.comments.threadsOf(this.args.page.id).map(thread => {
      const place = placeAnchor(anchorOf(thread), this.text)
      return {
        id: thread.id,
        thread,
        outdated: Boolean(thread.state?.isOutdated) || place.lost,
        quote: place.quote,
        start: place.start ?? Number.MAX_SAFE_INTEGER,
      }
    })
  }

  /** The open threads, the thread in focus and the draft, for the page in the frame. */
  @cached
  get marks(): Mark[] {
    const marks = this.placed.flatMap(({ id, thread, outdated, quote }): Mark[] => {
      const active = id === this.args.thread
      if (!quote || outdated || (thread.state?.isResolved && !active)) return []
      const section = thread.anchor?.section ?? null
      return [{ id, section, ...quote, look: active ? 'active' : 'thread' }]
    })
    if (!this.draft) return marks
    const { section, exact, prefix, suffix } = this.draft
    return [...marks, { id: DRAFT, section, exact, prefix, suffix, look: 'draft' }]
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
    const { selected, box } = this
    if (!selected || !box || !this.live || !this.session.canComment) return null
    const top = Math.round(box.bottom + 6)
    // At the end of the view there is no room under the selection: the button (28 px) or the note
    // (two lines) then goes over it.
    const room = this.canAdd ? 36 : 64
    return htmlSafe(
      `top: min(${top}px, 100% - ${room}px); ` +
        `left: max(8px, min(${Math.round(box.left)}px, 100% - 150px));`,
    )
  }

  /** True when the selection can get a comment. */
  get canAdd(): boolean {
    return Boolean(this.selected?.anchor)
  }

  onPage = (event: PageEvent): void => {
    switch (event.type) {
      case 'selected':
        if (!this.live) return
        this.box = event.box
        this.selected = this.text
          ? anchorOfSelection(event.selection, this.text, this.args.page.sha256)
          : null
        break
      case 'moved':
        this.box = event.box
        break
      case 'clicked':
        this.#click(event.ids)
        break
      default:
        this.selected = null
    }
  }

  setFocus = (threadId: string): void => {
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
    if (!anchor) return
    this.draft = anchor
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
    const id = await this.comments.createThread(this.args.page.id, draft, body)
    this.draft = null
    this.presence?.stopTyping()
    this.setFocus(id)
  }

  /** A click on the text of a thread focuses the thread. */
  #click(ids: string[]): void {
    const hit = this.placed.find(
      placed => ids.includes(placed.id) && !placed.outdated && !placed.thread.state?.isResolved,
    )
    if (!hit) return
    this.setFocus(hit.id)
    this.panes.openComments()
  }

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
        draft=this.draft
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
          @marks={{this.marks}}
          @reveal={{@thread}}
          @onEvent={{this.onPage}}
        >
          {{#if this.buttonStyle}}
            <SelectionTools
              @style={{this.buttonStyle}}
              @canAdd={{this.canAdd}}
              @problem={{this.selected.problem}}
              @onAdd={{this.addComment}}
            />
          {{/if}}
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
