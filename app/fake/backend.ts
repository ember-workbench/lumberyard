// An in-page fake of the knowledge base server (CONTRACT.md), for the tests and the stories. It
// has the HTTP routes of the contract (`fetch`), the pages (as blob URLs, which have the origin
// of the app, so the app reads their documents), and the real Dovetail server core
// (`inPageServer`) with `authenticate`, `authorize` and `handleWrite` as the contract says.
//
// It keeps its records in memory. It is not the server: it has the rules that the app needs.
import { LOCAL_LOCKS } from '@dovetail-ts/core'
import type { NetworkSignal } from '@dovetail-ts/core'
import { MemoryDocStorage } from '@dovetail-ts/crdt'
import type { DovetailConfig } from '@dovetail-ts/ember'
import type {
  ClientTransport,
  JsonApiDocument,
  JsonApiError,
  JsonObject,
  Resource,
  ResourceIdentifier,
} from '@dovetail-ts/protocol'
import { inPageServer } from '@dovetail-ts/server/browser'
import type {
  InPageServer,
  RoomAction,
  WriteContext,
  WriteResult,
} from '@dovetail-ts/server/browser'
import { CONTEXT, MAX_EXACT, isLost, pageText } from 'kb/lib/anchor'
import type { Anchor } from 'kb/lib/anchor'
import type { KbIndex } from 'kb/lib/kb-index'
import { DEFAULT_ORG, setOrg } from 'kb/lib/org'
import { DEFAULT_LIVERY, checkDraft } from 'kb/lib/livery'
import { docRoom, innerRoom, kbRoom, pageRoom } from 'kb/lib/records'
import type { KbUser, Role, Team } from 'kb/services/session'
import { ANA, PAGE_TEXT, PEOPLE, USERS, fixtureIndex, pageHtml } from './fixtures.ts'

export type FlagKey =
  'kb.comments' | 'kb.editing' | 'kb.viewer-v2' | 'kb.team-livery' | 'lumberyard.storage-modes'

/** The team database of the configured team (`tenant_databases`), as `GET /storage` gives it. */
export interface FakeTeamDatabase {
  provider: 'url' | 'neon' | 'supabase'
  project: string
  state: 'copying' | 'linked' | 'unlinking' | 'failed'
  error: string
}

/** The storage of the configured team (ADR-0008): the record setting and the team database. */
export interface FakeStorage {
  record: 'postgres' | 'claude'
  database: FakeTeamDatabase | null
  /** `KB_RECORD` of the deploy: the record setting cannot change (409). Default false. */
  fixedRecord?: boolean
  /** False when the deploy has no `KB_DATABASE_KEY` (503). Default true. */
  databases?: boolean
}

/** The livery block of a repo of the configured team (`.skillsaw/config.json`). */
export interface FakeRepoLivery {
  /** The repo, as `owner/name`. */
  repo: string
  name: string
  accent: string
  accentDark: string
}

/** The team livery of the configured team (a row of `tenant_livery`). */
export interface FakeLivery {
  name: string
  mark: string
  accent: string
  accentDark: string
  paper: string
  /** The bytes of the logo, or none. */
  logo?: Uint8Array | null
  /** The type of the logo. Default `image/png`. */
  logoType?: string
}

/** A team of the GitHub App (an installed tenant). It has no pages and no records. */
export interface FakeTeam {
  org: string
  name: string
  /** The role of each login in the team. */
  roles: Record<string, Role>
  /** True when each person can read its (empty) index. Default false: a private team. */
  public?: boolean
}

export interface FakeBackendOptions {
  /** The index. Default: the fixture index. */
  index?: KbIndex
  /** The known users. Default: Ana, Ben and Cal. */
  users?: KbUser[]
  /** The signed-in user of the app, or null. Default: Ana. */
  me?: KbUser | null
  /** The flags of `GET /api/flags`. Default: the comments and the notes on, the workspace off. */
  flags?: Partial<Record<FlagKey, boolean>>
  /** The slug of the configured team (`KB_TENANT`). Default `ember-workbench`. */
  org?: string
  /** The logins that are editors of the configured team. Default: each user. */
  editors?: string[]
  /** The logins that are members of the configured team. Default: none. */
  members?: string[]
  /** The other teams (installs of the GitHub App). Default: none. */
  teams?: FakeTeam[]
  /** The link that installs the GitHub App (`meta.install`). Default: a link; null for none. */
  install?: string | null
  /** True when `POST /auth/dev` is there (`KB_DEV_LOGIN=1`). Default true. */
  devLogin?: boolean
  /** The time in ms of each HTTP answer. Default 0. */
  latency?: number
  /** A name for the IndexedDB databases of the clients. Default: a new one. */
  name?: string
  /** The team livery of the configured team. Default: none (the default livery). */
  livery?: FakeLivery | null
  /** The repo livery of the configured team. Default: none. */
  repoLivery?: FakeRepoLivery | null
  /** The logins that are owners of the configured team. Default: none. */
  owners?: string[]
  /** The pull request URL of a publish. Default: a GitHub URL. */
  prUrl?: string
  /** When set, a publish ends as `open` after this time in ms. Default: `finishPublish` ends it. */
  publishAfter?: number | null
  /** The storage of the configured team. Default: Postgres keeps the records, hosted database. */
  storage?: Partial<FakeStorage>
  /** When set, a move of the database ends after this time in ms. Default: `finishMove` ends it. */
  moveAfter?: number | null
}

/** An online switch, for one client. */
export class NetworkSwitch implements NetworkSignal {
  isOnline = true
  #listeners = new Set<() => void>()

  set(online: boolean): void {
    if (this.isOnline === online) return
    this.isOnline = online
    for (const listener of [...this.#listeners]) listener()
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }
}

const key = (ref: ResourceIdentifier) => `${ref.type}:${ref.id}`
const MAX_BODY = 10000
const MAX_TITLE = 200
const STATUSES = ['draft', 'in-review', 'current', 'superseded']
const THREAD_STATES = ['open', 'resolved', 'outdated']

/** The count of characters, as the server counts them: an emoji is one. */
const characters = (text: string): number => [...text].length

let runs = 0

/** The index of a team with no pages. */
const EMPTY_INDEX: KbIndex = {
  version: 1,
  name: '',
  url: null,
  changed: '2026-12-06',
  projects: [],
  pages: [],
}

function reject(status: number, detail: string): WriteResult {
  const errors: JsonApiError[] = [{ status: String(status), title: detail, detail }]
  return { ok: false, status, errors }
}

function json(body: unknown, status = 200): Response {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/vnd.api+json' },
  })
}

function error(status: number, detail: string): Response {
  return json({ errors: [{ status: String(status), title: detail, detail }] }, status)
}

const attrs = (resource: Resource | undefined): JsonObject => resource?.attributes ?? {}

function relId(resource: Resource | undefined, name: string): string | null {
  const data = resource?.relationships?.[name]?.data
  return data && !Array.isArray(data) ? data.id : null
}

const userRef = (id: string) => ({ data: { type: 'user', id } })

/** The mark of a team with no livery: the first letters of the words of its slug (as the server). */
const markOf = (slug: string): string => {
  const [first = 'LY', second] = slug.split(/[^A-Za-z0-9]+/).filter(Boolean)
  return (second ? `${first[0]}${second[0]}` : first.slice(0, 2)).toUpperCase()
}

/** The text of each section, as a page in the fixture has it. */
export type PageText = Record<string, string[]>

export class FakeBackend {
  readonly index: KbIndex
  readonly users: KbUser[]
  me: KbUser | null
  flags: Record<FlagKey, boolean>
  readonly org: string
  editors: Set<string>
  members: Set<string>
  teams: FakeTeam[]
  install: string | null
  devLogin: boolean
  latency: number
  readonly name: string
  readonly live: InPageServer<KbUser>
  /** The online switch of the app. */
  readonly network = new NetworkSwitch()
  /** Each HTTP request, as `GET /api/threads?page=…`. */
  readonly requests: string[] = []
  /** Each URL that the app loaded again (sign-out). */
  readonly reloads: string[] = []
  readonly records = new Map<string, Resource>()
  /**
   * The id of each publish that started (`POST /api/documents/<id>/publish`). A publish does not
   * end by itself: `finishPublish` ends it.
   */
  readonly publishes: string[] = []
  /** When set, a publish answers 503 with this text, as the server with no `GITHUB_TOKEN`. */
  publishBlocked: string | null = null
  readonly prUrl: string
  readonly publishAfter: number | null
  /** The team livery of the configured team, or null. A test can change it. */
  livery: FakeLivery | null
  repoLivery: FakeRepoLivery | null
  owners: Set<string>
  /**
   * Answers that a test gives in place of the routes of the configured team, by
   * `<METHOD> <path in the team>`, as `PUT /livery`. Each request makes a new answer.
   */
  readonly overrides = new Map<string, () => Response>()
  /** The hash of each logo, and the blob URL of each hash: an `img` loads a blob URL. */
  #logoHashes = new WeakMap<Uint8Array, string>()
  #logoUrls = new Map<string, string>()
  #texts = new Map<string, PageText>()
  /** `anchorLost` of each thread: the server keeps it, and does not send it. */
  #lost = new Map<string, boolean>()
  #urls = new Map<string, string>()
  #time = Date.parse('2026-12-06T09:00:00Z')
  #databases = new Set<string>()
  #starts = 0

  constructor(options: FakeBackendOptions = {}) {
    this.index = options.index ?? fixtureIndex()
    this.users = [...(options.users ?? USERS)]
    this.me = options.me === undefined ? ANA : options.me
    this.flags = {
      'kb.comments': true,
      'kb.editing': true,
      'kb.viewer-v2': false,
      'kb.team-livery': false,
      'lumberyard.storage-modes': false,
      ...options.flags,
    }
    this.org = options.org ?? DEFAULT_ORG
    this.editors = new Set(options.editors ?? this.users.map(user => user.login))
    this.members = new Set(options.members ?? [])
    this.teams = [...(options.teams ?? [])]
    this.install =
      options.install === undefined
        ? 'https://github.com/apps/lumberyard/installations/new'
        : options.install
    // Each test starts in the configured team: the rooms of the seeds are of that team.
    setOrg(this.org)
    this.devLogin = options.devLogin ?? true
    this.latency = options.latency ?? 0
    this.prUrl = options.prUrl ?? 'https://github.com/joegaudet/example/pull/7'
    this.publishAfter = options.publishAfter ?? null
    this.livery = options.livery ?? null
    this.repoLivery = options.repoLivery ?? null
    this.owners = new Set(options.owners ?? [])
    this.storage = { record: 'postgres', database: null, ...options.storage }
    this.moveAfter = options.moveAfter ?? null
    this.name = options.name ?? `kb-fake-${Date.now()}-${++runs}`
    for (const [id, text] of Object.entries(PAGE_TEXT)) this.#texts.set(id, text)
    this.live = inPageServer<KbUser>({
      authenticate: token => this.#userOfToken(token),
      authorize: (user, room, action) => this.#authorize(user, room, action),
      handleWrite: write => this.#write(write),
    })
  }

  // ---------- the app side ----------

  /** The HTML of a page of the index, as `GET /api/pages/<id>` sends it. Null for no page. */
  html(pageId: string): string | null {
    const entry = this.index.pages.find(page => page.id === pageId)
    return entry ? pageHtml(entry, this.#texts.get(pageId)) : null
  }

  /** The URL of a page for the frame: a blob URL of its HTML. */
  frameUrl(pageId: string): string {
    let url = this.#urls.get(pageId)
    if (!url) {
      const html =
        this.html(pageId) ??
        '<!doctype html><title>Not found</title><p>The server has no such page.</p>'
      url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
      this.#urls.set(pageId, url)
    }
    return url
  }

  /** True when the text of the anchor is not in the HTML of the page (server/src/anchor.ts). */
  isLost(pageId: string, anchor: Anchor): boolean {
    const html = this.html(pageId)
    return html === null || isLost(pageText(html), anchor)
  }

  /**
   * Changes the text of a page and its hash in the index (a new version of the page in git). As
   * the server does on a new index, it checks the anchors of the threads of the page: a thread
   * whose text is gone is `outdated`, and an outdated thread whose text is back is `open`.
   */
  changePage(pageId: string, text: PageText, sha256: string): void {
    this.#texts.set(pageId, text)
    const entry = this.index.pages.find(page => page.id === pageId)
    if (entry) {
      entry.sha256 = sha256
      entry.sections = Object.keys(text).map(id => ({
        id,
        title: entry.sections.find(s => s.id === id)?.title ?? id,
      }))
    }
    const url = this.#urls.get(pageId)
    if (url) URL.revokeObjectURL(url)
    this.#urls.delete(pageId)
    for (const thread of this.all('comment-thread')) {
      if (attrs(thread)['page'] !== pageId) continue
      const lost = this.isLost(pageId, attrs(thread)['anchor'] as unknown as Anchor)
      this.#lost.set(thread.id, lost)
      const old = attrs(thread)['state']
      const state = old === 'resolved' ? 'resolved' : lost ? 'outdated' : 'open'
      if (state !== old)
        this.#save({ ...thread, attributes: { ...attrs(thread), state } }, [
          pageRoom(pageId),
          kbRoom(),
        ])
    }
  }

  /** A new transport to the in-page Dovetail server, for the app. */
  connect(): ClientTransport {
    return this.live.connect()
  }

  /**
   * The options of `dovetail.configure()` for the app: an own database, lock and network. Each
   * start of the app gets a new database, so the demo can start the app again on this server.
   */
  dovetailOptions(): Partial<DovetailConfig> {
    const name = this.database(`app-${++this.#starts}`)
    return {
      dbName: name,
      docStorage: new MemoryDocStorage(),
      connection: { network: this.network, backoff: { base: 20, max: 200 } },
      sync: {
        locks: LOCAL_LOCKS,
        lockName: name,
        channel: undefined,
        backoff: { base: 20, max: 200 },
      },
    }
  }

  /** The name of the database of a client. `destroy` deletes it. */
  database(client: string): string {
    const name = `${this.name}-${client}`
    this.#databases.add(name)
    return name
  }

  /** The time that the server sets: each call is one second later. */
  now(): string {
    this.#time += 1000
    return new Date(this.#time).toISOString()
  }

  // ---------- HTTP ----------

  /** The HTTP routes of the contract, for the user `me` (default: the signed-in user). */
  async fetch(input: string, init: RequestInit = {}, me = this.me): Promise<Response> {
    const url = new URL(input, 'http://kb.test')
    const method = (init.method ?? 'GET').toUpperCase()
    this.requests.push(`${method} ${url.pathname}${url.search}`)
    if (this.latency) await new Promise(resolve => setTimeout(resolve, this.latency))
    const path = url.pathname
    // The routes of a team: `/api/orgs/<org>/...` (CONTRACT.md, "HTTP routes").
    const scoped = /^\/api\/orgs\/([^/]+)(\/.*)$/.exec(path)
    if (scoped?.[1] && scoped[2]) {
      let org: string
      try {
        org = decodeURIComponent(scoped[1])
      } catch {
        return error(404, 'Not found.')
      }
      return this.#teamFetch(org, scoped[2], method, url, me, init)
    }
    if (method === 'GET' && path === '/api/me') {
      if (!me) return error(401, 'Sign in.')
      const role = this.roleIn(this.org, me)
      return json({
        data: this.userResource(me),
        meta: {
          editor: role === 'owner' || role === 'editor',
          tenants: this.teamsOf(me),
          install: this.install,
        },
      })
    }
    if (method === 'GET' && path === '/api/token') {
      if (!me) return error(401, 'Sign in.')
      return json({
        token: `fake:${me.id}`,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      })
    }
    if (method === 'POST' && path === '/auth/dev') {
      if (!this.devLogin) return error(404, 'Not found.')
      const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as {
        login?: string
      }
      const login = body.login ?? ''
      let user = this.users.find(u => u.login === login)
      if (!user) {
        user = { id: `gh:dev-${login}`, login, name: login, avatarUrl: '' }
        this.users.push(user)
      }
      this.me = user
      return json({ data: this.userResource(user) })
    }
    if (method === 'POST' && path === '/auth/logout') {
      this.me = null
      return json(null, 204)
    }
    if (path === '/dovetail/notifications/read-all' && method === 'POST') {
      if (!me) return error(401, 'Sign in.')
      return json({ meta: { updated: await this.live.server.markAllRead(me.id) } })
    }
    if (path === '/dovetail/notifications' && method === 'GET') {
      if (!me) return error(401, 'Sign in.')
      const before = url.searchParams.get('before')
      const page = await this.live.server.notifications.list(me.id, {
        filter: url.searchParams.get('filter') === 'unread' ? 'unread' : 'all',
        limit: Number(url.searchParams.get('limit')) || 20,
        ...(before ? { before } : {}),
      })
      const unread = await this.live.server.notifications.unreadCount(me.id)
      return json({ data: page.data, meta: { next: page.next, unread } })
    }
    return error(404, `The fake server has no route ${method} ${path}.`)
  }

  // ---------- teams ----------

  /** The role of a user in a team, or null. */
  roleIn(org: string, user: KbUser | null): Role | null {
    if (!user) return null
    if (org === this.org) {
      if (this.owners.has(user.login)) return 'owner'
      if (this.editors.has(user.login)) return 'editor'
      return this.members.has(user.login) ? 'member' : null
    }
    return this.teams.find(team => team.org === org)?.roles[user.login] ?? null
  }

  /** The teams of `GET /api/me`: the configured team, and each team where the user has a role. */
  teamsOf(user: KbUser): Team[] {
    const teams: Team[] = [
      {
        org: this.org,
        name: this.index.name,
        role: this.roleIn(this.org, user),
        kind: 'configured',
        publicComments: false,
      },
    ]
    for (const team of this.teams) {
      const role = this.roleIn(team.org, user)
      if (role)
        teams.push({
          org: team.org,
          name: team.name,
          role,
          kind: 'installed',
          publicComments: false,
        })
    }
    return teams
  }

  /**
   * The routes of a team. The configured team has the pages and the records. Another team has no
   * pages and no records. A private team is not there (404) for a person with no role in it.
   */
  async #teamFetch(
    org: string,
    rest: string,
    method: string,
    url: URL,
    me: KbUser | null,
    init: RequestInit = {},
  ): Promise<Response> {
    const role = this.roleIn(org, me)
    const home = org === this.org
    const team = this.teams.find(t => t.org === org)
    if (!home && (!team || (!team.public && role === null))) return error(404, 'Not found.')
    const override = home ? this.overrides.get(`${method} ${rest}`) : undefined
    if (override) return override()
    if (method === 'GET' && rest === '/index')
      return json(home ? this.index : { ...EMPTY_INDEX, name: team?.name ?? org })
    if (method === 'GET' && rest.startsWith('/pages/')) {
      const html = home ? this.html(decodeURIComponent(rest.slice('/pages/'.length))) : null
      if (html === null) return error(404, 'Not found.')
      return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } })
    }
    if (method === 'GET' && rest === '/flags') {
      return json({ ...this.flags })
    }
    if (rest === '/storage' || rest === '/storage/database') {
      // The storage of the team (server: app.ts): owners only.
      if (!me) return error(401, 'Sign in.')
      if (role !== 'owner' || !home) return error(403, 'Only an owner can change the storage.')
      return this.#storage(org, method, rest, init)
    }
    if (method === 'GET' && rest === '/livery') return json({ data: this.liveryResource(org) })
    if (rest === '/livery' || rest === '/livery/logo') {
      // The writes of the livery: owners only (FR-12).
      if (!me) return error(401, 'Sign in.')
      if (role !== 'owner' || !home) return error(403, 'Only an owner can change the livery.')
      if (method === 'PUT' && rest === '/livery') return this.#saveLivery(org, init)
      if (method === 'DELETE' && rest === '/livery') {
        this.livery = null
        return json({ data: this.liveryResource(org) })
      }
      if (method === 'PUT') return this.#saveLogo(org, init)
      if (method === 'DELETE') {
        // The team livery stays, with no logo (server: `LiveryStore.deleteLogo`).
        if (this.livery) this.livery = { ...this.livery, logo: null, logoType: undefined }
        return json({ data: this.liveryResource(org) })
      }
    }
    // The comments and the notes: for the people of the team.
    const read = (): Response | null =>
      !me ? error(401, 'Sign in.') : role === null ? error(403, 'Only the team reads them.') : null
    if (method === 'GET' && rest === '/threads') {
      const refused = read()
      if (refused) return refused
      if (!home) return json({ data: [], included: [] })
      return json(this.threadsDocument(url.searchParams.get('page'), url.searchParams.get('state')))
    }
    if (method === 'GET' && rest === '/documents') {
      const refused = read()
      if (refused) return refused
      return json(home ? this.documentsDocument() : { data: [], included: [] })
    }
    const one = /^\/documents\/([^/]+)$/.exec(rest)
    if (method === 'GET' && one?.[1]) {
      const refused = read()
      if (refused) return refused
      const note = home ? this.get('document', decodeURIComponent(one[1])) : undefined
      return note ? json({ data: note, included: this.#usersOf([note]) }) : error(404, 'Not found.')
    }
    const publish = /^\/documents\/([^/]+)\/publish$/.exec(rest)
    if (method === 'POST' && publish?.[1]) {
      if (!me) return error(401, 'Sign in.')
      if (role !== 'owner' && role !== 'editor') return error(403, 'Only an editor can publish.')
      return this.#publish(decodeURIComponent(publish[1]), me)
    }
    return error(404, `The fake server has no route ${method} ${url.pathname}.`)
  }

  // ---------- the storage (ADR-0008) ----------

  /** The storage of the configured team. A test can change it. */
  storage: FakeStorage
  moveAfter: number | null
  #moveTimer: ReturnType<typeof setTimeout> | undefined

  /** `GET`, `PATCH /storage` and `PUT /storage/database`, as the server answers them. */
  #storage(org: string, method: string, rest: string, init: RequestInit): Response {
    const { record, database } = this.storage
    if (method === 'GET' && rest === '/storage') return json({ org, record, database })
    let body: Record<string, unknown> = {}
    try {
      body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
    } catch {
      body = {}
    }
    if (method === 'PATCH' && rest === '/storage') {
      if (this.storage.fixedRecord)
        return error(409, 'KB_RECORD sets the record setting of this deploy.')
      if (body['record'] !== 'postgres' && body['record'] !== 'claude')
        return error(422, 'record is postgres or claude.')
      this.storage = { ...this.storage, record: body['record'] }
      return json({ org, record: body['record'] })
    }
    if (method === 'PUT' && rest === '/storage/database') {
      const provider = body['provider']
      if (provider === 'neon' || provider === 'supabase')
        return error(422, 'The Neon and Supabase logins come later. Give a URL.')
      if (provider !== 'url' && provider !== 'hosted')
        return error(422, 'provider is url or hosted.')
      if (this.storage.databases === false)
        return error(503, 'Set KB_DATABASE_KEY to link a team database.')
      const url = body['url']
      if (provider === 'url' && (typeof url !== 'string' || !/^postgres(ql)?:\/\//.test(url)))
        return error(422, 'The URL is not a Postgres URL.')
      const state = provider === 'hosted' ? 'unlinking' : 'copying'
      this.storage = {
        ...this.storage,
        database: { provider: 'url', project: '', state, error: '' },
      }
      if (this.moveAfter !== null)
        this.#moveTimer = setTimeout(() => this.finishMove(), this.moveAfter)
      return json({ org, database: { provider, state } }, 202)
    }
    return error(405, 'Not allowed.')
  }

  /** Ends the move of the database: a link is `linked`, a move back has no team database. */
  finishMove(failure?: string): void {
    clearTimeout(this.#moveTimer)
    const database = this.storage.database
    if (!database) return
    if (failure) this.storage.database = { ...database, state: 'failed', error: failure }
    else if (database.state === 'copying') this.storage.database = { ...database, state: 'linked' }
    else if (database.state === 'unlinking') this.storage.database = null
  }

  // ---------- the livery ----------

  /** The effective livery of a team (`GET /api/orgs/<org>/livery`): the team livery, or the default. */
  liveryResource(org: string): Resource {
    const team = org === this.org ? this.livery : null
    const repo = org === this.org ? this.repoLivery : null
    const logoUrl = team?.logo
      ? `/api/orgs/${encodeURIComponent(org)}/livery/logo/${this.#logoHash(team.logo, team.logoType)}`
      : null
    const attributes = team
      ? {
          name: team.name,
          mark: team.mark,
          accent: team.accent,
          accentDark: team.accentDark,
          paper: team.paper,
          logoUrl,
          source: 'team',
          sourceRepo: null,
        }
      : repo
        ? {
            name: repo.name,
            mark: markOf(repo.name),
            accent: repo.accent,
            accentDark: repo.accentDark,
            paper: DEFAULT_LIVERY.paper,
            logoUrl,
            source: 'repo',
            sourceRepo: repo.repo,
          }
        : { ...DEFAULT_LIVERY, mark: markOf(org), logoUrl, source: 'default', sourceRepo: null }
    return { type: 'livery', id: org, attributes }
  }

  /** `PUT /livery`: the checks of the server (FR-13), then the team livery. A logo stays. */
  #saveLivery(org: string, init: RequestInit): Response {
    const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as {
      data?: { attributes?: Record<string, unknown> }
    }
    const at = body.data?.attributes ?? {}
    const text = (key: string) => (typeof at[key] === 'string' ? at[key] : '')
    const draft = {
      name: text('name'),
      mark: text('mark'),
      accent: text('accent'),
      accentDark: text('accentDark'),
      paper: text('paper'),
    }
    const issues: Record<string, string> = checkDraft(draft)
    // As the server: no control, zero-width or direction character in the name.
    if (/[\p{Cc}\p{Cf}]/u.test(draft.name))
      issues['name'] = 'Remove the control, zero-width and direction characters from the name.'
    const errors = Object.entries(issues).map(([field, detail]) => ({
      status: '422',
      title: 'Not valid',
      detail,
      source: { pointer: `/data/attributes/${field}` },
    }))
    if (errors.length) return json({ errors }, 422)
    this.livery = {
      ...draft,
      name: draft.name.trim(),
      accent: draft.accent.toLowerCase(),
      accentDark: draft.accentDark.toLowerCase(),
      paper: draft.paper.toLowerCase(),
      logo: this.livery?.logo ?? null,
      ...(this.livery?.logoType ? { logoType: this.livery.logoType } : {}),
    }
    return json({ data: this.liveryResource(org) })
  }

  /** `PUT /livery/logo`: a PNG or an SVG of 256 KB or less, with no script (FR-14, NFR-5). */
  async #saveLogo(org: string, init: RequestInit): Promise<Response> {
    const bytes = new Uint8Array(await new Response(init.body ?? null).arrayBuffer())
    const type = new Headers(init.headers).get('content-type') ?? ''
    if (bytes.length > 256 * 1024) return error(413, 'Use a file of 256 KB or less.')
    const png = [0x89, 0x50, 0x4e, 0x47].every((byte, i) => bytes[i] === byte)
    const svg = new TextDecoder().decode(bytes)
    if (!(type === 'image/png' && png) && !(type === 'image/svg+xml' && svg.includes('<svg')))
      return error(415, 'Use a PNG or an SVG file.')
    if (type === 'image/svg+xml' && /<script/i.test(svg))
      return error(422, 'The SVG has a script element. Remove it and upload again.')
    // A team with no team livery gets one from the effective livery.
    const now = attrs(this.liveryResource(org))
    const text = (key: string) => String(now[key] ?? '')
    this.livery = {
      name: text('name'),
      mark: text('mark'),
      accent: text('accent'),
      accentDark: text('accentDark'),
      paper: text('paper'),
      logo: bytes,
      logoType: type,
    }
    return json({ data: this.liveryResource(org) })
  }

  /** A blob URL for the server URL of a logo, so that an `img` shows it. Else the URL itself. */
  logoUrl(url: string): string {
    return this.#logoUrls.get(url.slice(url.lastIndexOf('/') + 1)) ?? url
  }

  /** A hash for the bytes of a logo (the server uses SHA-256), with a blob URL for it. */
  #logoHash(bytes: Uint8Array, type = 'image/png'): string {
    let hash = this.#logoHashes.get(bytes)
    if (!hash) {
      hash = (this.#logoUrls.size + 1).toString(16).padStart(64, '0')
      this.#logoHashes.set(bytes, hash)
      this.#logoUrls.set(hash, URL.createObjectURL(new Blob([bytes.slice()], { type })))
    }
    return hash
  }

  // ---------- records ----------

  get(type: string, id: string): Resource | undefined {
    return this.records.get(key({ type, id }))
  }

  all(type: string): Resource[] {
    return [...this.records.values()].filter(record => record.type === type)
  }

  user(id: string): KbUser | undefined {
    return this.users.find(user => user.id === id)
  }

  userResource(user: KbUser): Resource {
    return {
      type: 'user',
      id: user.id,
      attributes: { login: user.login, name: user.name, avatarUrl: user.avatarUrl },
    }
  }

  /** The users that the records name. */
  #usersOf(records: Resource[]): Resource[] {
    const ids = new Set<string>()
    for (const record of records) {
      for (const name of ['author', 'resolvedBy', 'owner']) {
        const id = relId(record, name)
        if (id) ids.add(id)
      }
    }
    return [...ids].flatMap(id => {
      const user = this.user(id)
      return user ? [this.userResource(user)] : []
    })
  }

  /** `GET /api/threads`: the threads, with their comments and their users in `included`. */
  threadsDocument(page: string | null, state: string | null): JsonApiDocument {
    const threads = this.all('comment-thread').filter(
      thread =>
        (!page || attrs(thread)['page'] === page) && (!state || attrs(thread)['state'] === state),
    )
    const ids = new Set(threads.map(thread => thread.id))
    const comments = this.all('comment').filter(comment => ids.has(relId(comment, 'thread') ?? ''))
    return { data: threads, included: [...comments, ...this.#usersOf([...threads, ...comments])] }
  }

  /** `GET /api/documents`: the documents, with their owners in `included`. */
  documentsDocument(): JsonApiDocument {
    const documents = this.all('document')
    return { data: documents, included: this.#usersOf(documents) }
  }

  /** Saves a record, and sends it to the rooms that the contract names. */
  #save(record: Resource, rooms: string[]): JsonApiDocument {
    this.records.set(key(record), record)
    const document: JsonApiDocument = { data: record, included: this.#usersOf([record]) }
    for (const room of rooms) this.live.server.publish(room, document)
    return document
  }

  /**
   * Puts a thread with its comments in the server, as if users had written them. `state` can be
   * `outdated`. Gives the thread id. The records go to the rooms too.
   */
  seedThread(options: {
    page: string
    anchor: {
      section: string | null
      exact: string
      prefix?: string
      suffix?: string
      pageHash?: string
    }
    author: KbUser
    comments: { author: KbUser; body: string }[]
    state?: 'open' | 'resolved' | 'outdated'
  }): string {
    const id = crypto.randomUUID()
    const entry = this.index.pages.find(p => p.id === options.page)
    const anchor: Anchor = {
      section: options.anchor.section,
      exact: options.anchor.exact,
      prefix: options.anchor.prefix ?? '',
      suffix: options.anchor.suffix ?? '',
      pageHash: options.anchor.pageHash ?? entry?.sha256 ?? '',
    }
    const lost = this.isLost(options.page, anchor)
    this.#lost.set(id, lost)
    const thread: Resource = {
      type: 'comment-thread',
      id,
      attributes: {
        page: options.page,
        anchor,
        state: options.state ?? (lost ? 'outdated' : 'open'),
        createdAt: this.now(),
        resolvedAt: null,
      },
      relationships: { author: userRef(options.author.id), resolvedBy: { data: null } },
    }
    this.#save(thread, [pageRoom(options.page), kbRoom()])
    for (const comment of options.comments) {
      this.#save(
        {
          type: 'comment',
          id: crypto.randomUUID(),
          attributes: { body: comment.body, createdAt: this.now(), editedAt: null, deleted: false },
          relationships: {
            thread: { data: { type: 'comment-thread', id } },
            author: userRef(comment.author.id),
          },
        },
        [pageRoom(options.page)],
      )
    }
    return id
  }

  /** Puts a note in the server, as if a user had made it. Gives its id. */
  seedDocument(fields: {
    title: string
    owner: KbUser
    project?: string
    group?: string
    status?: string
  }): string {
    const id = crypto.randomUUID()
    const time = this.now()
    this.#save(
      {
        type: 'document',
        id,
        attributes: {
          title: fields.title,
          kind: 'note',
          project: fields.project ?? 'workbench',
          group: fields.group ?? '',
          parent: null,
          status: fields.status ?? 'draft',
          createdAt: time,
          updatedAt: time,
          publish: { state: 'none', prUrl: null, key: null, hash: null, error: null },
        },
        relationships: { owner: userRef(fields.owner.id) },
      },
      [docRoom(id), kbRoom()],
    )
    return id
  }

  // ---------- Dovetail ----------

  #userOfToken(token: string | undefined): KbUser | null {
    const id = token?.startsWith('fake:') ? token.slice(5) : null
    return (id && this.user(id)) || null
  }

  /**
   * The rule of the server (server/src/access.ts, `authorizeRoom`): an owner or an editor joins
   * and writes each room of the team; a member joins each room and writes in the `page:` rooms.
   */
  #authorize(user: KbUser | null, room: string, action: RoomAction): boolean {
    if (!user) return false
    if (room.startsWith('user:')) return room === `user:${user.id}`
    const slash = room.indexOf('/')
    if (slash < 0) return false
    const role = this.roleIn(room.slice(0, slash), user)
    if (role === 'owner' || role === 'editor') return true
    return role === 'member' && (action === 'join' || room.slice(slash + 1).startsWith('page:'))
  }

  #write({ user, room, op }: WriteContext<KbUser>): WriteResult {
    if (!user) return reject(401, 'Sign in.')
    if (op.op === 'delete') return reject(422, 'The knowledge base keeps each record: change it.')
    const data = op.document.data
    if (!data || Array.isArray(data)) return reject(422, 'A write has one record.')
    switch (data.type) {
      case 'comment-thread':
        return this.#writeThread(user, room, data)
      case 'comment':
        return this.#writeComment(user, room, data)
      case 'document':
        return this.#writeDocument(user, room, data)
      case 'comment-event':
        return this.#writeEvent(user, room, data)
      default:
        return reject(422, `The knowledge base has no record type ${data.type}.`)
    }
  }

  #writeThread(user: KbUser, room: string, data: Resource): WriteResult {
    const inner = innerRoom(room) ?? ''
    const page = inner.startsWith('page:') ? inner.slice(5) : null
    if (!page) return reject(422, 'A thread goes to the room of its page.')
    const old = this.get('comment-thread', data.id)
    const state = attrs(data)['state']
    if (old) {
      if (attrs(old)['page'] !== page) return reject(422, 'The thread is on another page.')
      const same: WriteResult = {
        ok: true,
        document: { data: old, included: this.#usersOf([old]) },
      }
      if (state === undefined) return same
      if (typeof state !== 'string' || !THREAD_STATES.includes(state))
        return reject(422, 'The state is not known.')
      const resolved = state === 'resolved'
      // Only a resolve or a reopen changes the state. A reopen of a thread whose text is gone
      // gives `outdated`: only the server sets it.
      if (resolved === (attrs(old)['state'] === 'resolved')) return same
      const next: Resource = {
        ...old,
        attributes: {
          ...attrs(old),
          state: resolved ? 'resolved' : this.#lost.get(old.id) ? 'outdated' : 'open',
          resolvedAt: resolved ? this.now() : null,
        },
        relationships: {
          ...old.relationships,
          resolvedBy: resolved ? userRef(user.id) : { data: null },
        },
      }
      const author = relId(old, 'author')
      if (resolved && attrs(old)['state'] !== 'resolved' && author && author !== user.id) {
        void this.#notify(
          author,
          user,
          'resolved',
          { type: 'comment-thread', id: old.id },
          this.#pageAttributes(page),
        )
      }
      return { ok: true, document: this.#save(next, [room, kbRoom()]) }
    }
    if (attrs(data)['page'] !== page)
      return reject(422, 'The page of a thread is the page of its room.')
    const anchor = attrs(data)['anchor']
    if (!anchor || typeof anchor !== 'object' || Array.isArray(anchor))
      return reject(422, 'A thread needs its anchor.')
    // The checks of the server (server/src/writes.ts, `checkAnchor`).
    const { section, exact, prefix, suffix, pageHash } = anchor
    if (
      section !== null &&
      (typeof section !== 'string' || section === '' || section.length > 256)
    ) {
      return reject(422, 'The section is the id of a section of the page, or null.')
    }
    if (typeof exact !== 'string' || exact === '' || exact.length > MAX_EXACT) {
      return reject(422, `The exact text has 1 to ${MAX_EXACT} characters.`)
    }
    for (const part of [prefix, suffix]) {
      if (typeof part !== 'string' || part.length > CONTEXT)
        return reject(422, `The prefix and the suffix have at most ${CONTEXT} characters.`)
    }
    if (typeof pageHash !== 'string' || pageHash.length > 128)
      return reject(422, 'The pageHash is the sha256 of the page.')
    const entry = this.index.pages.find(p => p.id === page)
    if (!entry) return reject(422, `No page ${page} in the index.`)
    // The client made the anchor on another version of the page: the server checks it.
    const lost =
      anchor['pageHash'] !== entry.sha256 && this.isLost(page, anchor as unknown as Anchor)
    this.#lost.set(data.id, lost)
    const next: Resource = {
      type: 'comment-thread',
      id: data.id,
      attributes: {
        page,
        anchor,
        state: lost ? 'outdated' : 'open',
        createdAt: this.now(),
        resolvedAt: null,
      },
      relationships: { author: userRef(user.id), resolvedBy: { data: null } },
    }
    return { ok: true, document: this.#save(next, [room, kbRoom()]) }
  }

  #writeComment(user: KbUser, room: string, data: Resource): WriteResult {
    const threadId = relId(data, 'thread')
    const thread = threadId ? this.get('comment-thread', threadId) : undefined
    if (!thread) return reject(422, 'The thread of the comment is not there.')
    if (room !== pageRoom(String(attrs(thread)['page'])))
      return reject(422, 'The thread is on another page.')
    const old = this.get('comment', data.id)
    const body = attrs(data)['body']
    if (old) {
      if (relId(old, 'author') !== user.id)
        return reject(403, 'Only the author can change a comment.')
      if (attrs(data)['deleted'] === true) {
        const next = { ...old, attributes: { ...attrs(old), body: '', deleted: true } }
        return { ok: true, document: this.#save(next, [room]) }
      }
      if (attrs(old)['deleted'] === true) return reject(422, 'The comment is deleted.')
      if (typeof body !== 'string' || !body.trim() || characters(body) > MAX_BODY) {
        return reject(422, 'A comment has 1 to 10000 characters.')
      }
      const next = { ...old, attributes: { ...attrs(old), body, editedAt: this.now() } }
      return { ok: true, document: this.#save(next, [room]) }
    }
    if (typeof body !== 'string' || !body.trim() || characters(body) > MAX_BODY) {
      return reject(422, 'A comment has 1 to 10000 characters.')
    }
    const earlier = this.all('comment').filter(c => relId(c, 'thread') === thread.id)
    const next: Resource = {
      type: 'comment',
      id: data.id,
      attributes: { body, createdAt: this.now(), editedAt: null, deleted: false },
      relationships: {
        thread: { data: { type: 'comment-thread', id: thread.id } },
        author: userRef(user.id),
      },
    }
    const document = this.#save(next, [room])
    const target = { type: 'comment-thread', id: thread.id }
    if (earlier.length === 0) {
      // A new thread: the owner of the page.
      const owner = this.index.pages.find(p => p.id === attrs(thread)['page'])?.owner ?? ''
      const login = PEOPLE[owner]
      const to = this.users.find(u => u.login === login)
      if (to && to.id !== user.id)
        void this.#notify(
          to.id,
          user,
          'commented',
          target,
          this.#pageAttributes(String(attrs(thread)['page']), body),
        )
    } else {
      const authors = new Set(
        earlier.map(c => relId(c, 'author')).filter(id => id && id !== user.id),
      )
      const attributes = this.#pageAttributes(String(attrs(thread)['page']), body)
      for (const id of authors) if (id) void this.#notify(id, user, 'replied', target, attributes)
    }
    return { ok: true, document }
  }

  #writeDocument(user: KbUser, room: string, data: Resource): WriteResult {
    if (room !== docRoom(data.id)) return reject(422, 'A note goes to its own room.')
    const fields = attrs(data)
    const title = fields['title']
    if (typeof title !== 'string' || !title.trim() || characters(title) > MAX_TITLE) {
      return reject(422, 'A title has 1 to 200 characters.')
    }
    const status = fields['status']
    if (typeof status !== 'string' || !STATUSES.includes(status))
      return reject(422, 'The status is not known.')
    const old = this.get('document', data.id)
    const time = this.now()
    const next: Resource = {
      type: 'document',
      id: data.id,
      attributes: {
        title,
        kind: 'note',
        project: typeof fields['project'] === 'string' ? fields['project'] : 'workbench',
        group: typeof fields['group'] === 'string' ? fields['group'] : '',
        parent: typeof fields['parent'] === 'string' ? fields['parent'] : null,
        status,
        createdAt: old ? (attrs(old)['createdAt'] ?? time) : time,
        updatedAt: time,
        publish: old
          ? (attrs(old)['publish'] ?? null)
          : { state: 'none', prUrl: null, key: null, hash: null, error: null },
      },
      relationships: { owner: old?.relationships?.['owner'] ?? userRef(user.id) },
    }
    return { ok: true, document: this.#save(next, [room, kbRoom()]) }
  }

  #writeEvent(user: KbUser, room: string, data: Resource): WriteResult {
    const documentId = attrs(data)['document']
    const kind = attrs(data)['kind']
    if (typeof documentId !== 'string' || room !== docRoom(documentId)) {
      return reject(422, 'A comment event goes to the room of its note.')
    }
    if (kind !== 'commented' && kind !== 'replied' && kind !== 'resolved') {
      return reject(422, 'The kind of the event is not known.')
    }
    const note = this.get('document', documentId)
    if (!note) return reject(422, 'The note is not there.')
    const earlier = this.all('comment-event').filter(e => attrs(e)['document'] === documentId)
    // The fake keeps the author of an event in `meta`, for the next notifications.
    const next: Resource = {
      type: 'comment-event',
      id: data.id,
      attributes: { ...attrs(data) },
      meta: { author: user.id },
    }
    this.records.set(key(next), next)
    const to = new Set<string>()
    const owner = relId(note, 'owner')
    if (owner) to.add(owner)
    for (const event of earlier) {
      const author = event.meta?.['author']
      if (typeof author === 'string') to.add(author)
    }
    to.delete(user.id)
    const attributes: JsonObject = {
      title: String(attrs(note)['title'] ?? ''),
      threadId: String(attrs(data)['threadId'] ?? ''),
      commentId: String(attrs(data)['commentId'] ?? ''),
    }
    for (const id of to)
      void this.#notify(id, user, kind, { type: 'document', id: documentId }, attributes)
    return { ok: true, document: { data: next } }
  }

  /** A notification, with the attributes that the server gives (server/src/writes.ts). */
  #notify(
    to: string,
    actor: KbUser,
    verb: string,
    target: ResourceIdentifier,
    attributes: JsonObject = {},
  ) {
    return this.live.server.notify(to, {
      verb,
      actor: { type: 'user', id: actor.id },
      target,
      attributes,
    })
  }

  /** The attributes of a notification on a thread: the page, its title, and the comment. */
  #pageAttributes(pageId: string, body?: string): JsonObject {
    const title = this.index.pages.find(p => p.id === pageId)?.title ?? pageId
    const attributes: JsonObject = { page: pageId, title }
    if (body !== undefined)
      attributes['excerpt'] =
        characters(body) > 140 ? `${[...body].slice(0, 139).join('')}…` : body
    return attributes
  }

  // ---------- publish ----------

  #publish(id: string, me: KbUser | null): Response {
    if (!me) return error(401, 'Sign in first.')
    if (!this.editors.has(me.login)) return error(403, 'Only an editor can publish.')
    if (this.publishBlocked) return error(503, this.publishBlocked)
    const note = this.get('document', id)
    if (!note) return error(404, 'Not found.')
    const old = attrs(note)['publish']
    const previous = old && typeof old === 'object' && !Array.isArray(old) ? old : {}
    if (previous['state'] === 'pending') return error(409, 'A publish of this note is in progress.')
    const next = this.#setPublish(id, { ...previous, state: 'pending', error: null })
    this.publishes.push(id)
    if (this.publishAfter !== null)
      setTimeout(() => this.finishPublish(id, 'open'), this.publishAfter)
    return json({ data: next, included: this.#usersOf([next]) }, 202)
  }

  /** Ends the publish of a note: `open` (with a pull request), `merged` or `failed`. */
  finishPublish(id: string, state: 'open' | 'merged' | 'failed', error?: string): void {
    this.#setPublish(id, {
      state,
      prUrl: state === 'failed' ? null : this.prUrl,
      key: 'notes/2026-12-06-note',
      hash: state === 'failed' ? null : 'abc123',
      error: state === 'failed' ? (error ?? 'The pull request could not be made.') : null,
    })
  }

  #setPublish(id: string, publish: JsonObject): Resource {
    const note = this.get('document', id)
    if (!note) throw new Error(`No note ${id}.`)
    const next = {
      ...note,
      attributes: {
        ...attrs(note),
        publish: { prUrl: null, key: null, hash: null, error: null, ...publish },
      },
    }
    this.#save(next, [docRoom(id), kbRoom()])
    return next
  }

  // ---------- the end ----------

  /** Closes the server, frees the page URLs and deletes the databases of the clients. */
  async destroy(): Promise<void> {
    clearTimeout(this.#moveTimer)
    this.live.server.close()
    for (const url of [...this.#urls.values(), ...this.#logoUrls.values()]) URL.revokeObjectURL(url)
    this.#urls.clear()
    this.#logoUrls.clear()
    await Promise.all(
      [...this.#databases].map(
        name =>
          new Promise<void>(resolve => {
            const request = indexedDB.deleteDatabase(name)
            request.onsuccess = request.onerror = request.onblocked = () => resolve()
          }),
      ),
    )
  }
}
