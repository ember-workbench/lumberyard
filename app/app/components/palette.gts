// The command palette (Scribe, ⌘K): go to a page or a section (search over the index), New note,
// Open comments, Resolve thread (in a page, for the thread in focus), Sign in and Sign out.
import Component from '@glimmer/component'
import type Owner from '@ember/owner'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import type RouterService from '@ember/routing/router-service'
import { Button, Kbd } from '@ember-joinery/ember'
import type { Hit, SearchProvider } from '@scribe-ts/core'
import { CommandPalette, PaletteMachine, contexts, defineCommand } from '@scribe-ts/palette'
import type { Option } from '@scribe-ts/palette'
import type BenchdogService from '@benchdog-ts/ember/services/benchdog'
import type LayoutService from 'kb/services/layout'
import type SessionService from 'kb/services/session'
import type KbService from 'kb/services/kb'
import type CommentsService from 'kb/services/comments'
import type ApiService from 'kb/services/api'
import type { SearchDoc } from 'kb/lib/kb-index'

/** The option of a search hit: a page, or a section of a page. */
export function hitOption(hit: Hit): Option {
  const doc = hit.document as unknown as SearchDoc
  return {
    label: doc.title,
    value: doc.id,
    description: doc.section ? `${doc.pageTitle} · ${doc.project}` : doc.project,
    kind: doc.section ? 'Section' : 'Page',
  }
}

export interface PaletteSignature {
  /** In the workspace, the buttons are `SearchButton` and the bar of a phone: here is no button. */
  Args: { workspace?: boolean }
}

export default class Palette extends Component<PaletteSignature> {
  @service declare router: RouterService
  @service declare session: SessionService
  @service declare kb: KbService
  @service declare comments: CommentsService
  @service declare benchdog: BenchdogService
  @service declare api: ApiService
  @service declare layout: LayoutService

  readonly palette: PaletteMachine

  /** The search of the index now: the palette can be there before the index of the team loads. */
  readonly #search: SearchProvider

  constructor(owner: Owner, args: PaletteSignature['Args']) {
    super(owner, args)
    const { kb } = this
    if (args.workspace) this.layout.openPalette = this.open
    this.#search = {
      get name() {
        return kb.search.name
      },
      get supports() {
        return kb.search.supports
      },
      search: (index, query) => kb.search.search(index, query),
      multiSearch: requests => kb.search.multiSearch(requests),
    }
    this.palette = new PaletteMachine({
      commands: this.commands,
      search: {
        provider: this.#search,
        index: 'pages',
        label: hit => hitOption(hit).label,
        onSelect: hit => this.go(hit.id),
        perPage: 8,
      },
    })
  }

  /** Goes to a page (`<page id>`) or a section (`<page id>#<section id>`). */
  go = (value: string) => {
    const [page = '', section] = value.split('#')
    void this.router.transitionTo('page', page, {
      queryParams: { section: section ?? null, thread: null },
    })
  }

  get commands() {
    return [...this.#pageCommands(), ...this.#sessionCommands()]
  }

  /** Go to a page, make a note, and the comments. */
  #pageCommands() {
    return [
      defineCommand({
        id: 'kb.go',
        title: 'Go to page',
        aliases: ['open', 'page', 'section', 'find'],
        steps: [
          {
            name: 'page',
            title: 'Choose a page or a section',
            options: { search: this.#search, index: 'pages', toOption: hitOption, perPage: 8 },
          },
        ],
        run: ({ args }) => this.go(args['page'] ?? ''),
      }),
      defineCommand({
        id: 'kb.new-note',
        title: 'New note',
        aliases: ['write', 'document'],
        allowed: () => this.session.canEdit && this.benchdog.enabled('kb.editing'),
        run: () => this.router.transitionTo('notes.new'),
      }),
      defineCommand({
        id: 'kb.open-comments',
        title: 'Open comments',
        aliases: ['threads', 'review'],
        allowed: () => this.benchdog.enabled('kb.comments'),
        run: () => this.router.transitionTo('comments'),
      }),
      defineCommand({
        id: 'kb.resolve-thread',
        title: 'Resolve thread',
        needs: ['thread'],
        allowed: () => this.session.canComment && this.benchdog.enabled('kb.comments'),
        run: ({ context }) => this.comments.resolveThread(context['thread'] ?? ''),
        undo: (_value, { context }) => this.comments.reopenThread(context['thread'] ?? ''),
      }),
    ]
  }

  /** The sign-in and the sign-out. */
  #sessionCommands() {
    const signedIn = () => this.session.signedIn
    return [
      defineCommand({
        id: 'kb.sign-in',
        title: 'Sign in with GitHub',
        allowed: () => !signedIn(),
        run: () => this.api.reload(this.session.signInUrl),
      }),
      defineCommand({
        id: 'kb.sign-out',
        title: 'Sign out',
        allowed: signedIn,
        run: () => this.session.signOut(),
      }),
    ]
  }

  open = () => this.palette.open(contexts.contextFor(document.activeElement))

  willDestroy(): void {
    super.willDestroy()
    this.palette.stop()
    if (this.layout.openPalette === this.open) this.layout.openPalette = null
  }

  <template>
    {{#unless @workspace}}
      <Button
        @variant='ghost'
        @size='sm'
        class='kb-palette-button'
        aria-label='Search and commands'
        data-test-palette-open
        {{on 'click' this.open}}
      >
        <span class='wide-only'>Search</span>
        <Kbd>⌘K</Kbd>
      </Button>
    {{/unless}}
    <CommandPalette
      @palette={{this.palette}}
      @placeholder='Search pages, or type a command'
      data-test-palette
    />
  </template>
}
