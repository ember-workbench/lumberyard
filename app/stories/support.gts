// The live stories: the app's services on a new in-page fake server for each story (the same
// `FakeBackend` as the tests), signed in as Ana. A story seeds the server in `seed`, then its
// template reads the records that `<LoadThreads>` puts in the store.
import Component from '@glimmer/component'
import type { TOC } from '@ember/component/template-only'
import type Owner from '@ember/owner'
import type ApplicationInstance from '@ember/application/instance'
import { tracked } from '@glimmer/tracking'
import { service } from '@ember/service'
import { mockServices } from '@jig-ts/ember'
import type { StorySetup } from '@jig-ts/ember'
import { DovetailService } from '@dovetail-ts/ember'
import type { PresenceSource } from '@dovetail-ts/ember'
import type { Presence } from '@dovetail-ts/core'
import type { JsonApiDocument } from '@dovetail-ts/protocol'
import { orgApi } from 'kb/lib/org'
import { pageRoom } from 'kb/lib/records'
import ApiService from 'kb/services/api'
import CommentsService from 'kb/services/comments'
import FlagsService from 'kb/services/flags'
import KbService from 'kb/services/kb'
import NotesService from 'kb/services/notes'
import SessionService, { presenceUser } from 'kb/services/session'
import type { KbUser } from 'kb/services/session'
import StoreService from 'kb/services/store'
import { FakeBackend } from '../fake/backend.ts'
import type { FakeBackendOptions } from '../fake/backend.ts'
import { fakeApi } from '../fake/api.ts'

/** The fake server of the story on the stage, and the ids that its seed gave. */
export const live: { backend: FakeBackend | null; ids: Record<string, string> } = {
  backend: null,
  ids: {},
}

/**
 * The setup of a live story: new services on a new fake server, then the index, the user and
 * the flags, as the application route loads them. The server goes with the story.
 */
export function liveSetup(
  seed: (
    backend: FakeBackend,
  ) => Record<string, string> | Promise<Record<string, string>> = () => ({}),
  options: FakeBackendOptions = {},
): StorySetup[] {
  let backend: FakeBackend | null = null
  return [
    mockServices(() => {
      backend = new FakeBackend(options)
      live.backend = backend
      return {
        api: fakeApi(backend),
        comments: CommentsService,
        dovetail: DovetailService,
        flags: FlagsService,
        kb: KbService,
        notes: NotesService,
        session: SessionService,
        store: StoreService,
      }
    }),
    async ({ owner }) => {
      if (!backend) return
      live.ids = await seed(backend)
      const lookup = (name: string) => (owner as Owner).lookup(`service:${name}`) as unknown
      const kb = lookup('kb') as KbService
      const session = lookup('session') as SessionService
      const flags = lookup('flags') as FlagsService
      await Promise.all([kb.load(), session.load()])
      await flags.load()
      const done = backend
      return async () => {
        live.backend = null
        live.ids = {}
        await done.destroy()
      }
    },
  ]
}

/** Loads the threads of a page (`GET /api/orgs/<org>/threads`), joins its room, shows the block. */
export class LoadThreads extends Component<{ Args: { page: string }; Blocks: { default: [] } }> {
  @service declare api: ApiService
  @service declare dovetail: DovetailService
  @tracked loaded = false

  constructor(owner: Owner, args: { page: string }) {
    super(owner, args)
    this.dovetail.subscribe(this, pageRoom(args.page))
    void this.load()
  }

  async load(): Promise<void> {
    const document = await this.api.json<JsonApiDocument>(
      orgApi(`/threads?page=${encodeURIComponent(this.args.page)}`),
    )
    this.dovetail.sync?.ledger.receive({ op: 'upsert', document })
    this.loaded = true
  }

  <template>
    {{#if this.loaded}}
      {{yield}}
    {{/if}}
  </template>
}

/** A peer of a story room: a user, and what the user does. */
export interface PeerSpec {
  user: KbUser
  typing?: boolean
  away?: boolean
}

const presenceOfUser = (user: KbUser, spec: Omit<PeerSpec, 'user'> = {}): Presence => ({
  user: presenceUser(user),
  status: spec.away ? 'away' : 'online',
  typing: spec.typing ?? false,
  pointer: null,
  extra: {},
})

/** A room with no server, for the presence components: `self` and its peers. */
export function roomOf(self: KbUser, ...peers: PeerSpec[]): PresenceSource {
  return {
    state: {
      self: presenceOfUser(self),
      peers: peers.map(({ user, ...spec }, index) => ({
        ...presenceOfUser(user, spec),
        clientId: `c${index}`,
      })),
    },
  }
}

/** A box of the width of the margin of a page, on the page background. */
export const Margin: TOC<{ Element: HTMLDivElement; Blocks: { default: [] } }> = <template>
  <div
    style='width: 22rem; padding: 0.75rem; background: var(--muted); color: var(--foreground)'
    ...attributes
  >
    {{yield}}
  </div>
</template>

/**
 * The setup of a workspace story: the router, for the links, and the
 * mark of the workspace on `<html>`, for the livery styles. The Jig theme tool sets the theme.
 */
export const workspaceSetup: StorySetup = ({ owner }) => {
  ;(owner as ApplicationInstance).setupRouter()
  return markWorkspace()
}

/** The mark of the workspace on `<html>` only, for a story with no link. */
export const markWorkspace = (): (() => void) => {
  const root = document.documentElement
  root.dataset['kbWorkspace'] = ''
  return () => {
    delete root.dataset['kbWorkspace']
  }
}

/** A box of the height of a window, for a pane of the workspace. */
export const Pane: TOC<{ Element: HTMLDivElement; Blocks: { default: [] } }> = <template>
  <div style='display: flex; height: 36rem; border: 1px solid var(--border)' ...attributes>
    {{yield}}
  </div>
</template>
