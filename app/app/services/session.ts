// The signed-in user (CONTRACT.md "Identity and sign-in"), and the live client of the user: the
// `dovetail` service (connection, optimistic ledger, offline queue) and the notification inbox.
//
// - `GET /api/me` gives the user, or 401. Its `meta.tenants` are the teams of the user, with the
//   role in each (owner, editor, member), and `meta.install` the link that adds a team.
// - `GET /api/token` gives a short-lived token for the Dovetail client (`getToken`).
// - Sign-in goes to the URL of the host (`lumberyard-host`): `/auth/github` for Lumberyard alone. In development, `POST /auth/dev` signs in a login.
// - Sign-out is of the host, or `POST /auth/logout`, then a reload: the Dovetail client is made
//   once.
import Service, { service } from '@ember/service'
import { tracked } from '@glimmer/tracking'
import type { PresenceUser } from '@dovetail-ts/core'
import type { DovetailService } from '@dovetail-ts/ember'
import { NotificationInbox } from '@dovetail-ts/notifications'
import type { NotificationItem } from '@dovetail-ts/notifications'
import { storeSink } from '@dovetail-ts/warp-drive'
import { ApiError } from './api.ts'
import type ApiService from './api.ts'
import type FlagsService from './flags.ts'
import type KbService from './kb.ts'
import type { LumberyardHost } from 'kb/lib/host'
import type { StoreService } from 'kb/lib/records'
import { describeNotification } from 'kb/lib/notifications'
import { DEFAULT_ORG, currentOrg } from 'kb/lib/org'
import { skipTypes, userDocument, withLinkage } from 'kb/lib/records'

/** A user of the server: `gh:<numeric GitHub id>`, with `login`, `name` and `avatarUrl`. */
export interface KbUser {
  id: string
  login: string
  name: string
  avatarUrl: string
}

/** The role of a user in a team (CONTRACT.md, "Tenants"). */
export type Role = 'owner' | 'editor' | 'member'

/** A team of the user, as `GET /api/me` names it. */
export interface Team {
  /** The slug: the first segment of the URLs of the team. */
  org: string
  name: string
  /** The role of the user, or null (a public team, where the user can read the pages). */
  role: Role | null
  /** `configured`: the team of the server (`KB_TENANT`). `installed`: a team of the GitHub App. */
  kind: 'configured' | 'installed'
  /** True when each signed-in user can read the comments and the notes (`KB_PUBLIC_COMMENTS`). */
  publicComments?: boolean
}

interface UserDocument {
  data: { id: string; attributes: { login: string; name: string; avatarUrl: string } }
  meta?: { tenants?: Team[]; install?: string | null }
}

interface TokenAnswer {
  token: string
  expiresAt: string
}

// Dark colours, so the white names on the carets and the pointers have enough contrast.
const COLORS = [
  '#c2410c',
  '#1d4ed8',
  '#047857',
  '#7c3aed',
  '#b91c1c',
  '#0e7490',
  '#be185d',
  '#4d7c0f',
]

/** The colour of a user: always the same for one id. */
export function colorOf(id: string): string {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return COLORS[hash % COLORS.length] ?? '#c2410c'
}

/** The presence user of a knowledge base user. */
export function presenceUser(user: KbUser): PresenceUser {
  return {
    id: user.id,
    name: user.name || user.login,
    color: colorOf(user.id),
    ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
  }
}

export type SessionState = 'loading' | 'signed-out' | 'signed-in'

export default class SessionService extends Service {
  @service declare api: ApiService
  @service('lumberyard-host') declare host: LumberyardHost
  @service declare dovetail: DovetailService
  @service declare store: StoreService
  @service declare kb: KbService
  @service declare flags: FlagsService

  @tracked user: KbUser | null = null
  @tracked state: SessionState = 'loading'
  /** The teams of the user. */
  @tracked teams: Team[] = []
  /** The link that installs the GitHub App on an account (a new team), or null. */
  @tracked installUrl: string | null = null
  /** The notifications of the user. Set once the client starts. */
  @tracked inbox: NotificationInbox | null = null
  /** The error of the last sign-in, for the form. */
  @tracked error: string | null = null

  #token: { value: string; expires: number } | undefined
  /** The id of the user of the live client, once it starts. */
  #clientOf: string | null = null
  #stops: (() => void)[] = []

  get signedIn(): boolean {
    return this.user !== null
  }

  get signedOut(): boolean {
    return this.state === 'signed-out'
  }

  get devLogin(): boolean {
    return this.host.devLogin ?? false
  }

  /** The slug of the configured team: the team of `/`. */
  get home(): string {
    return this.teams.find(team => team.kind === 'configured')?.org ?? this.host.team ?? DEFAULT_ORG
  }

  /** The current team, when it is a team of the user. */
  get team(): Team | undefined {
    const org = currentOrg()
    return this.teams.find(team => team.org === org)
  }

  /** The role of the user in the current team, or null. */
  get role(): Role | null {
    return this.team?.role ?? null
  }

  /** Can read the comments and the notes of the current team. */
  get canRead(): boolean {
    return this.signedIn && (this.role !== null || this.team?.publicComments === true)
  }

  /** An owner of the current team: the settings of the team are for owners (livery FR-12). */
  get isOwner(): boolean {
    return this.signedIn && this.role === 'owner'
  }

  /** Can write comments on the pages of the current team: each role. */
  get canComment(): boolean {
    return this.signedIn && this.role !== null
  }

  /** Can write and publish the notes of the current team, and change each record: owner, editor. */
  get canEdit(): boolean {
    return this.signedIn && (this.role === 'owner' || this.role === 'editor')
  }

  /** Reads the user from the server. A signed-in user starts the live client. */
  async load(): Promise<void> {
    let answer: UserDocument | null
    try {
      answer = await this.api.json<UserDocument>('/api/me')
    } catch (error) {
      const status = error instanceof ApiError ? error.status : null
      // A person who comes back to the engine stays signed in when the server gives no answer.
      if (this.user && status !== 401) return
      if (status === null) throw error
      answer = null
    }
    // The live client, the inbox and the records are of the first person. In a host app, the person
    // can change with no page load.
    if (this.#clientOf !== null && this.#clientOf !== answer?.data.id) {
      this.#forget('loading')
      this.api.reload(this.host.root)
      return
    }
    if (!answer) return this.#forget('signed-out')
    this.teams = answer.meta?.tenants ?? []
    this.installUrl = answer.meta?.install ?? null
    this.user = { id: answer.data.id, ...answer.data.attributes }
    this.state = 'signed-in'
    await this.#start()
  }

  #forget(state: SessionState): void {
    this.user = null
    this.teams = []
    this.state = state
  }

  /** The text of the link to the sign-in. */
  get signInLabel(): string {
    return this.host.signInUrl === '/auth/github' ? 'Sign in with GitHub' : 'Sign in'
  }

  /** The URL of the sign-in. */
  get signInUrl(): string {
    return this.host.signInUrl
  }

  /** Signs in a login with the dev route of the server (`KB_DEV_LOGIN=1`). */
  async devSignIn(login: string): Promise<void> {
    this.error = null
    try {
      await this.api.post('/auth/dev', { login })
    } catch (error) {
      this.error =
        error instanceof ApiError && error.status === 404
          ? 'The server has no dev sign-in (KB_DEV_LOGIN is not set).'
          : error instanceof Error
            ? error.message
            : String(error)
      return
    }
    await this.load()
    // A private team shows its index once the user signs in.
    await this.kb.load()
    await this.flags.load()
  }

  /** Signs out of the host, or signs out of the server and loads the app again. */
  async signOut(): Promise<void> {
    if (this.host.signOut) return this.host.signOut()
    try {
      await this.api.post('/auth/logout')
    } finally {
      this.api.reload(this.host.root)
    }
  }

  /** The Dovetail token. It is kept until 30 seconds before it ends. */
  getToken = async (): Promise<string | undefined> => {
    if (this.#token && this.#token.expires - 30_000 > Date.now()) return this.#token.value
    try {
      const answer = await this.api.json<TokenAnswer>('/api/token')
      this.#token = { value: answer.token, expires: Date.parse(answer.expiresAt) || Date.now() }
      return answer.token
    } catch {
      this.#token = undefined
      return undefined
    }
  }

  async #start(): Promise<void> {
    const user = this.user
    if (!user || this.#clientOf !== null) return
    this.#clientOf = user.id
    // The records that the user writes name the user: the store has it at once.
    this.store.push(userDocument(user))
    const inbox = new NotificationInbox({
      userId: user.id,
      url: '/dovetail',
      fetch: (url, init) => this.api.fetch(url, init),
      getToken: this.getToken,
      describe: (item: NotificationItem) => describeNotification(item, this.store, this.kb),
    })
    await this.dovetail.configure({
      transport: () => this.api.transport(),
      getToken: this.getToken,
      user: presenceUser(user),
      sink: inbox.sink(skipTypes(storeSink(this.store, { codec: withLinkage }), ['notification'])),
      ...this.api.dovetailOptions(),
    })
    const sync = this.dovetail.sync
    if (sync) this.#stops.push(inbox.connect(sync))
    this.inbox = inbox
  }

  willDestroy(): void {
    super.willDestroy()
    for (const stop of this.#stops.splice(0)) stop()
  }
}

declare module '@ember/service' {
  interface Registry {
    session: SessionService
  }
}
