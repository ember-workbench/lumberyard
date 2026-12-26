// The Lumberyard GitHub App (ADR-0003): the app JWT, the install tokens, the installs of a person,
// and the role of a person in the account of an install. `fetch` is given, so the tests use a
// fake GitHub. An error never has a token or the key.
import { createPrivateKey, sign } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import type { Role } from './access.ts'
import { GitHubError } from './github.ts'
import { isObject } from './jsonapi.ts'
import type { Tenant, TenantRepo } from './tenants.ts'

export interface GitHubAppOptions {
  /** `GITHUB_APP_ID`. */
  appId: string
  /** `GITHUB_APP_PRIVATE_KEY`: the PEM key. `\n` in one line is a new line. */
  privateKey: string
  /** `GITHUB_APP_SLUG`: the name of the app in its URL, for the install link. */
  slug: string | null
  fetch?: typeof fetch
  api?: string
  now?: () => number
}

/** A person of GitHub: the numeric id and the login. */
export interface GitHubPerson {
  githubId: number
  login: string
}

/** The repos that the role check reads at most, so one check makes a known number of calls. */
export const MAX_ROLE_REPOS = 50

/** How long the app keeps the id of the install of an org or a repo. */
const INSTALL_CACHE_MS = 60 * 60_000

/** The repos and the permissions of a token that has less than its install. */
export interface TokenScope {
  repositories?: string[]
  permissions?: Record<string, 'read' | 'write'>
}

/** The largest file that `contents` gives. */
export const MAX_CONTENTS_BYTES = 20 * 1024 * 1024

/** The permissions of a person on a repo that make an editor, and those that only read. */
const PUSH: readonly unknown[] = ['admin', 'maintain', 'write']
const READ: readonly unknown[] = ['read', 'triage']

const b64url = (data: string | Buffer) => Buffer.from(data).toString('base64url')
const segment = (value: string) => encodeURIComponent(value)
const repoPath = (repo: string) => repo.split('/').map(segment).join('/')

/**
 * True when GitHub refuses a call because of its rate limit. The status can be 403, as for a repo
 * that the install cannot see. For such a repo the index goes, and for a limit it must stay. The
 * secondary limit can come with no header for it: then only the message says it.
 */
async function isLimited(response: Response): Promise<boolean> {
  const { status, headers } = response
  if (status !== 403) return false
  if (headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after')) return true
  // A copy, so the caller can still read the answer.
  return /rate limit/i.test(await response.clone().text())
}

/**
 * False when an answer of GitHub is about another person. GitHub finds a person by the login, and
 * a login that its person changed can go to someone else.
 */
function isAbout(answer: Record<string, unknown>, person: GitHubPerson): boolean {
  const user = answer['user']
  return !isObject(user) || typeof user['id'] !== 'number' || user['id'] === person.githubId
}

export class GitHubApp {
  readonly appId: string
  readonly slug: string | null
  readonly #key: KeyObject
  readonly #fetch: typeof fetch
  readonly #api: string
  readonly #now: () => number
  readonly #tokens = new Map<string, { token: string; expires: number }>()
  /** The install of an org or a repo (lower case), and the time of the lookup. */
  readonly #installs = new Map<string, { id: number; at: number }>()

  constructor(options: GitHubAppOptions) {
    this.appId = options.appId
    this.slug = options.slug
    this.#key = createPrivateKey(options.privateKey.replace(/\\n/g, '\n'))
    this.#fetch = options.fetch ?? fetch
    this.#api = options.api ?? 'https://api.github.com'
    this.#now = options.now ?? Date.now
  }

  /** The link that installs the app on an account, or null with no slug. */
  get installUrl(): string | null {
    return this.slug ? `https://github.com/apps/${segment(this.slug)}/installations/new` : null
  }

  /** The JWT of the app (RS256), for 9 minutes. GitHub takes 10 minutes at most. */
  jwt(): string {
    const now = Math.floor(this.#now() / 1000)
    const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
    // One minute back, for a clock of GitHub that is a little behind.
    const body = b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: this.appId }))
    const signature = sign('sha256', Buffer.from(`${head}.${body}`), this.#key)
    return `${head}.${body}.${b64url(signature)}`
  }

  async #request(
    method: string,
    route: string,
    token: string,
    options: { accept?: string; redirect?: RequestRedirect; body?: object | undefined } = {},
  ): Promise<Response> {
    const { accept = 'application/vnd.github+json', redirect = 'follow', body } = options
    const response = await this.#fetch(`${this.#api}${route}`, {
      method,
      redirect,
      headers: {
        accept,
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        'user-agent': 'lumberyard',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    if (await isLimited(response))
      throw new GitHubError(429, 'GitHub limits the calls. Try again later.')
    return response
  }

  async #json(response: Response, what: string): Promise<Record<string, unknown>> {
    if (!response.ok)
      throw new GitHubError(response.status, `GitHub refused ${what} (${response.status}).`)
    const data: unknown = await response.json().catch(() => null)
    if (typeof data !== 'object' || data === null)
      throw new GitHubError(502, `GitHub gave no ${what}.`)
    return data as Record<string, unknown>
  }

  /**
   * A token of an install, for one hour. The app keeps it until 5 minutes before its end. With a
   * scope, the token has only those repos and permissions (GitHub refuses more than the install).
   */
  async installationToken(installationId: number, scope?: TokenScope): Promise<string> {
    const key = `${installationId}:${scope ? JSON.stringify(scope) : ''}`
    const cached = this.#tokens.get(key)
    if (cached && cached.expires - 5 * 60_000 > this.#now()) return cached.token
    const response = await this.#request(
      'POST',
      `/app/installations/${installationId}/access_tokens`,
      this.jwt(),
      { body: scope },
    )
    const data = await this.#json(response, 'an install token')
    const token = data['token']
    if (typeof token !== 'string') throw new GitHubError(502, 'GitHub gave no install token.')
    const at = typeof data['expires_at'] === 'string' ? Date.parse(data['expires_at']) : NaN
    this.#tokens.set(key, {
      token,
      expires: Number.isFinite(at) ? at : this.#now() + 3_600_000,
    })
    return token
  }

  /** The id of the install at `route` (with the app JWT). It is kept for one hour. */
  async #installOf(route: string, what: string): Promise<number> {
    const key = route.toLowerCase()
    const cached = this.#installs.get(key)
    if (cached && this.#now() - cached.at < INSTALL_CACHE_MS) return cached.id
    const response = await this.#request('GET', route, this.jwt())
    if (response.status === 404)
      throw new GitHubError(404, `The app has no install on ${what}. Install it there.`)
    const id = (await this.#json(response, `the install on ${what}`))['id']
    if (typeof id !== 'number') throw new GitHubError(502, `GitHub gave no install on ${what}.`)
    this.#installs.set(key, { id, at: this.#now() })
    return id
  }

  /** Forgets the install of a route, so that the next token looks it up again. */
  #forget(route: string): void {
    this.#installs.delete(route.toLowerCase())
  }

  /**
   * A token of the install of the app on an organization, with only the permission Members
   * (read): for the roles from the teams of the org (ADR-0010).
   */
  async orgToken(org: string): Promise<string> {
    const route = `/orgs/${segment(org)}/installation`
    const id = await this.#installOf(route, `the org ${org}`)
    try {
      return await this.installationToken(id, { permissions: { members: 'read' } })
    } catch (error) {
      this.#forget(route)
      throw error
    }
  }

  /**
   * A token of the install of the app that has the repo, for that one repo and these permissions
   * only: for a publish with no `GITHUB_TOKEN`.
   */
  async repoToken(repo: string, permissions: Record<string, 'read' | 'write'>): Promise<string> {
    const name = repo.split('/')[1]
    if (!name || !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new GitHubError(400, `No repo ${repo}.`)
    const route = `/repos/${repoPath(repo)}/installation`
    const id = await this.#installOf(route, `the repo ${repo}`)
    try {
      return await this.installationToken(id, { repositories: [name], permissions })
    } catch (error) {
      this.#forget(route)
      throw error
    }
  }

  /**
   * The commit SHA of a ref of a repo (default: the head of the default branch), or null for an
   * empty repo (409). A repo that the install cannot see gives a 404 GitHubError.
   */
  async commitOf(installationId: number, repo: string, ref = 'HEAD'): Promise<string | null> {
    const response = await this.#request(
      'GET',
      `/repos/${repoPath(repo)}/commits/${segment(ref)}`,
      await this.installationToken(installationId),
      { accept: 'application/vnd.github.sha' },
    )
    if (response.status === 409) return null
    if (!response.ok)
      throw new GitHubError(response.status, `GitHub refused the commit (${response.status}).`)
    const sha = (await response.text()).trim()
    if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new GitHubError(502, 'GitHub gave no commit.')
    return sha
  }

  /** The bytes of a file of a repo at a commit, or null when there is no such file. */
  async contents(
    installationId: number,
    repo: string,
    path: string,
    ref: string,
  ): Promise<Uint8Array | null> {
    const file = path.split('/').map(segment).join('/')
    const response = await this.#request(
      'GET',
      `/repos/${repoPath(repo)}/contents/${file}?ref=${segment(ref)}`,
      await this.installationToken(installationId),
      { accept: 'application/vnd.github.raw' },
    )
    if (response.status === 404) return null
    if (!response.ok)
      throw new GitHubError(response.status, `GitHub refused a file (${response.status}).`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length > MAX_CONTENTS_BYTES) throw new GitHubError(502, 'The file is too large.')
    return bytes
  }

  /**
   * The tarball of a repo at a commit: a gzip stream. GitHub answers with a redirect to a
   * download URL that has its own token, so the next request has no token of the app.
   */
  async tarball(
    installationId: number,
    repo: string,
    ref: string,
  ): Promise<ReadableStream<Uint8Array>> {
    let response = await this.#request(
      'GET',
      `/repos/${repoPath(repo)}/tarball/${segment(ref)}`,
      await this.installationToken(installationId),
      { redirect: 'manual' },
    )
    for (let hop = 0; hop < 3; hop++) {
      const next = this.#redirectOf(response)
      if (!next) break
      await response.body?.cancel()
      response = await this.#fetch(next, {
        redirect: 'manual',
        headers: { 'user-agent': 'lumberyard' },
      })
    }
    if (!response.ok || !response.body)
      throw new GitHubError(response.status, `GitHub refused the tarball (${response.status}).`)
    return response.body
  }

  /** The next URL of a redirect, or null when the answer is not a redirect. */
  #redirectOf(response: Response): URL | null {
    const location = response.headers.get('location')
    if (response.status < 300 || response.status >= 400 || !location) return null
    const next = new URL(location, this.#api)
    if (next.protocol !== 'https:' && next.protocol !== 'http:')
      throw new GitHubError(502, 'GitHub gave a bad tarball link.')
    return next
  }

  /** The ids of the installs of the app that a person can see, with the token of the sign-in. */
  async installationsOf(userToken: string): Promise<number[]> {
    const ids: number[] = []
    for (let page = 1; page <= 10; page++) {
      const response = await this.#request(
        'GET',
        `/user/installations?per_page=100&page=${page}`,
        userToken,
      )
      const data = await this.#json(response, 'the installs of the user')
      const list = Array.isArray(data['installations']) ? data['installations'] : []
      for (const item of list) {
        const id = (item as Record<string, unknown> | null)?.['id']
        if (typeof id === 'number') ids.push(id)
      }
      if (list.length < 100) break
    }
    return ids
  }

  /**
   * The role of a person in the account of an install (PRD FR-2): `owner` for an admin of the
   * organization or for the account of a person; `editor` with push on a repo of the install;
   * `member` for a member of the organization or a reader of a private repo. Null: no role.
   */
  async roleOf(tenant: Tenant, repos: TenantRepo[], person: GitHubPerson): Promise<Role | null> {
    if (tenant.installationId === null) return null
    if (tenant.accountType === 'User' && tenant.accountId === person.githubId) return 'owner'
    const token = await this.installationToken(tenant.installationId)
    const inOrg =
      tenant.accountType === 'Organization'
        ? await this.#orgRole(tenant.account, person, token)
        : null
    if (inOrg === 'owner') return 'owner'
    return (await this.#reposRole(repos, person, token)) ?? inOrg
  }

  async #orgRole(org: string, person: GitHubPerson, token: string): Promise<Role | null> {
    const route = `/orgs/${segment(org)}/memberships/${segment(person.login)}`
    const response = await this.#request('GET', route, token)
    if (response.status === 404) return null
    const membership = await this.#json(response, 'the membership')
    if (!isAbout(membership, person) || membership['state'] !== 'active') return null
    return membership['role'] === 'admin' ? 'owner' : 'member'
  }

  /** The role from the repos. It stops at the first repo with push. */
  async #reposRole(repos: TenantRepo[], person: GitHubPerson, token: string): Promise<Role | null> {
    let role: Role | null = null
    for (const repo of repos.slice(0, MAX_ROLE_REPOS)) {
      const route = `/repos/${repoPath(repo.repo)}/collaborators/${segment(person.login)}/permission`
      const response = await this.#request('GET', route, token)
      if (response.status === 404) continue
      const answer = await this.#json(response, 'the permission')
      if (!isAbout(answer, person)) return null
      const permission = answer['permission']
      if (PUSH.includes(permission)) return 'editor'
      // Each person can read a public repo, so only a private repo makes a member.
      if (READ.includes(permission) && repo.private) role = 'member'
    }
    return role
  }
}

/** The permissions of a publish: a branch, a file and a pull request. */
export const PUBLISH_PERMISSIONS = { contents: 'write', pull_requests: 'write' } as const

/**
 * The token of a publish with the app (no `GITHUB_TOKEN`): a token of one repo, with Contents and
 * Pull requests (write). Only the repos of `owners` (the org and the owner of the Workbench repo):
 * the app is on the accounts of other teams too, and a publish of this tenant must not write there.
 */
export function publishToken(app: GitHubApp, owners: string[]): (repo: string) => Promise<string> {
  const allowed = new Set(owners.map(owner => owner.toLowerCase()))
  return async repo => {
    const owner = repo.split('/')[0]?.toLowerCase() ?? ''
    if (!allowed.has(owner))
      throw new GitHubError(
        403,
        `The app publishes only to the repos of ${[...allowed].join(', ')}. Set GITHUB_TOKEN to publish to ${repo}.`,
      )
    return app.repoToken(repo, { ...PUBLISH_PERMISSIONS })
  }
}
