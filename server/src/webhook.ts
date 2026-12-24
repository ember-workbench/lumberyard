// The webhook of the Lumberyard GitHub App (PRD WI-2, ADR-0003): POST /api/github/webhook. It
// checks the signature of each delivery and keeps the tenants and their repos in step with the
// installs. A delivery counts once: GitHub can send one again, and a resend changes nothing.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { apiError, isObject } from './jsonapi.ts'
import type { Repos } from './repos.ts'
import type { TenantHub } from './tenant-hub.ts'
import { SLUG, slugOf } from './tenants.ts'
import type { Install, Tenant, TenantRepo, TenantStore } from './tenants.ts'
import type { InstallAccount } from './flags.ts'
import type { KbUser } from './types.ts'

/** The days that the data of an uninstalled tenant stays, so a new install can take it back. */
export const PURGE_DAYS = 30

/** GitHub sends no larger delivery. The server reads the body before it can check the signature. */
const MAX_BODY_BYTES = 25 * 1024 * 1024

/** The `X-Hub-Signature-256` of a body. */
export function signatureOf(secret: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
}

/** True when the header is the signature of the body, in constant time. */
export function verifySignature(secret: string, body: string, header: string | undefined): boolean {
  if (!header) return false
  const expected = Buffer.from(signatureOf(secret, body))
  const given = Buffer.from(header)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export interface WebhookOptions {
  /** `GITHUB_APP_WEBHOOK_SECRET`. Null: the route answers 503. */
  secret: string | null
  store: TenantStore
  hub: TenantHub
  /** The users (global), for the person who installs the app. */
  users: Repos
  /** The indexer of the installed tenants (WI-4). Null with no GitHub App. */
  indexer?: { refresh(tenant: Tenant, repoIds?: number[]): Promise<void> } | null
  /**
   * The flag `lumberyard.installs` (PRD WI-5): true when a new account can install. An account
   * with a tenant can always install again. No function: each account can install.
   */
  mayInstall?: (account: InstallAccount) => boolean
  log: (message: string) => void
  onError: (error: unknown) => void
}

/** The actions of a `repository` event that change the name or the visibility of the repo. */
const CHANGED: readonly unknown[] = ['renamed', 'privatized', 'publicized', 'edited']

/** A payload that does not have the fields that its event needs. */
class PayloadError extends Error {}

type Json = Record<string, unknown>

/** The payload of a body, or the text of what is wrong. */
function payloadOf(body: string): Json | string {
  try {
    const payload: unknown = JSON.parse(body)
    return isObject(payload) ? payload : 'The body is not a JSON object.'
  } catch {
    return 'The body is not JSON.'
  }
}

/** The install of a payload: `installation.id` and an account (its own, or `account`). */
function installOf(installation: unknown, account: unknown): Install {
  if (!isObject(installation) || typeof installation['id'] !== 'number')
    throw new PayloadError('The payload has no installation.')
  const owner = isObject(installation['account']) ? installation['account'] : account
  return { installationId: installation['id'], ...accountOf(owner) }
}

function accountOf(owner: unknown): Omit<Install, 'installationId'> {
  if (!isObject(owner)) throw new PayloadError('The installation has no account.')
  const { id, login, type } = owner
  if (typeof id !== 'number' || typeof login !== 'string' || !SLUG.test(slugOf(login)))
    throw new PayloadError('The account has no id or login.')
  if (type !== 'Organization' && type !== 'User')
    throw new PayloadError('The account is not an organization or a user.')
  return { accountId: id, account: login, accountType: type }
}

function installationId(payload: Json): number {
  const installation = payload['installation']
  if (!isObject(installation) || typeof installation['id'] !== 'number')
    throw new PayloadError('The payload has no installation.')
  return installation['id']
}

/** The repos of a list of the payload. */
function reposOf(value: unknown): Omit<TenantRepo, 'project'>[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new PayloadError('The repositories are not a list.')
  return value.map(repo => {
    if (!isObject(repo)) throw new PayloadError('A repository is not an object.')
    const { id, full_name: name } = repo
    if (typeof id !== 'number' || typeof name !== 'string')
      throw new PayloadError('A repository has no id or full_name.')
    // The repos of `installation_repositories` have `private`. Without it, a repo is private.
    return { repo: name, repoId: id, private: repo['private'] !== false }
  })
}

/** The id of the repo of a push to its default branch, or null for a push to another ref. */
function pushedRepo(payload: Json): number | null {
  const repository = payload['repository']
  if (!isObject(repository) || typeof repository['id'] !== 'number')
    throw new PayloadError('The payload has no repository.')
  const branch = repository['default_branch']
  const isDefault = typeof branch === 'string' && payload['ref'] === `refs/heads/${branch}`
  return isDefault ? repository['id'] : null
}

/** The person who sent the event. */
function senderOf(value: unknown): KbUser | null {
  if (!isObject(value) || typeof value['id'] !== 'number' || typeof value['login'] !== 'string')
    return null
  const avatar = value['avatar_url']
  return {
    id: `gh:${value['id']}`,
    login: value['login'],
    name: value['login'],
    avatarUrl: typeof avatar === 'string' ? avatar : '',
  }
}

const fail = (c: Context, status: 400 | 401 | 422 | 503, title: string, detail?: string) =>
  c.json({ errors: [apiError(status, title, detail)] }, status)

export class GitHubWebhook {
  readonly #o: WebhookOptions

  constructor(options: WebhookOptions) {
    this.#o = options
  }

  /** `/api/github/*`. */
  routes(): Hono {
    const app = new Hono()
    const limit = bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: c => c.json({ errors: [apiError(413, 'Too large')] }, 413),
    })
    app.post('/webhook', limit, c => this.#receive(c))
    return app
  }

  async #receive(c: Context): Promise<Response> {
    const { secret, store, onError } = this.#o
    if (!secret)
      return fail(c, 503, 'The GitHub App is not set up', 'Set GITHUB_APP_WEBHOOK_SECRET.')
    const body = await c.req.text()
    if (!verifySignature(secret, body, c.req.header('x-hub-signature-256')))
      return fail(c, 401, 'Bad signature')
    const event = c.req.header('x-github-event')
    const delivery = c.req.header('x-github-delivery')
    if (!event || !delivery)
      return fail(c, 400, 'Bad request', 'A delivery has an event and an id.')
    const payload = payloadOf(body)
    if (typeof payload === 'string') return fail(c, 400, 'Bad request', payload)
    if (!(await store.firstDelivery(delivery, event))) return c.json({ status: 'resent' })
    try {
      return c.json({ status: await this.#handle(event, payload) })
    } catch (error) {
      // GitHub can send it again: the next try runs the delivery.
      await store.forgetDelivery(delivery).catch(onError)
      if (error instanceof PayloadError) return fail(c, 422, 'Bad payload', error.message)
      throw error
    }
  }

  async #handle(event: string, payload: Json): Promise<string> {
    switch (event) {
      case 'ping':
        return 'pong'
      case 'installation':
        return this.#installation(payload)
      case 'installation_repositories':
        return this.#installationRepositories(payload)
      case 'installation_target':
        return this.#installationTarget(payload)
      case 'repository':
        return this.#repository(payload)
      case 'push':
        return this.#push(payload)
      default:
        return 'ignored'
    }
  }

  /** The tenant of an install. It makes the tenant, unless the flag refuses the account (null). */
  async #tenant(install: Install): Promise<Tenant | null> {
    const known = await this.#o.store.byInstallation(install.installationId)
    if (known && known.state !== 'uninstalled') return known
    if (!(await this.#mayInstall(install))) return null
    return this.#o.store.upsertInstalled(install)
  }

  /**
   * The flag `lumberyard.installs`: true when the account can install. An account with a tenant
   * can always install again, so the existing tenants stay when the flag is off.
   */
  async #mayInstall(install: Install): Promise<boolean> {
    const { mayInstall, store, log } = this.#o
    if (!mayInstall) return true
    if (await store.hasAccount(install.accountId, slugOf(install.account))) return true
    const account = {
      id: install.account.toLowerCase(),
      login: install.account,
      type: install.accountType,
    }
    if (mayInstall(account)) return true
    log(`The flag lumberyard.installs does not let ${install.account} install: no tenant.`)
    return false
  }

  async #installation(payload: Json): Promise<string> {
    const install = installOf(payload['installation'], undefined)
    const action = payload['action']
    if (action === 'created') return this.#installed(install, payload)
    const tenant = await this.#o.store.byInstallation(install.installationId)
    if (!tenant) return 'ignored'
    if (action === 'deleted') return this.#uninstalled(tenant)
    if (action === 'suspend' || action === 'unsuspend')
      return this.#setSuspended(tenant, action === 'suspend')
    return 'ignored'
  }

  async #installed(install: Install, payload: Json): Promise<string> {
    const { store, hub, users, log } = this.#o
    if (!(await this.#mayInstall(install))) return 'refused'
    const tenant = await store.upsertInstalled(install)
    const repos = reposOf(payload['repositories'])
    await store.setRepos(tenant.id, repos)
    // The person who installs the app owns the tenant. Each sign-in checks the roles again (WI-3).
    const sender = senderOf(payload['sender'])
    if (sender && tenant.kind === 'installed') {
      await users.ensureUser(sender)
      await store.setMembership(tenant.id, sender.id, 'owner')
    }
    hub.forget(tenant.slug)
    this.#index(tenant)
    log(
      `The GitHub App is on ${install.account}: the tenant ${tenant.slug}, ${repos.length} repo(s).`,
    )
    return 'installed'
  }

  async #uninstalled(tenant: Tenant): Promise<string> {
    const { store, hub, log } = this.#o
    // The configured tenant stays, with KB_INDEX. Another tenant keeps its data for PURGE_DAYS.
    if (tenant.kind === 'configured') await store.detachInstall(tenant.id)
    else await store.setState(tenant.id, 'uninstalled')
    hub.forget(tenant.slug)
    log(`The GitHub App left ${tenant.account}: the tenant ${tenant.slug}.`)
    return 'uninstalled'
  }

  async #setSuspended(tenant: Tenant, suspended: boolean): Promise<string> {
    if (tenant.kind === 'configured' || tenant.state === 'uninstalled') return 'ignored'
    const state = suspended ? 'suspended' : 'active'
    await this.#o.store.setState(tenant.id, state)
    this.#o.hub.forget(tenant.slug)
    // The repos can have changed while the app was suspended.
    if (!suspended) this.#index({ ...tenant, state })
    return state
  }

  async #installationRepositories(payload: Json): Promise<string> {
    const { store, hub } = this.#o
    const tenant = await this.#tenant(installOf(payload['installation'], undefined))
    if (!tenant) return 'refused'
    const added = reposOf(payload['repositories_added'])
    await store.addRepos(tenant.id, added)
    await store.removeRepoIds(
      tenant.id,
      reposOf(payload['repositories_removed']).map(r => r.repoId),
    )
    hub.forget(tenant.slug)
    // Each run also drops the pages of the removed repos.
    this.#index(
      tenant,
      added.map(r => r.repoId),
    )
    return 'repos'
  }

  /** A new login of the account: the slug of its tenant changes. */
  async #installationTarget(payload: Json): Promise<string> {
    const { store, hub } = this.#o
    if (payload['action'] !== 'renamed') return 'ignored'
    const install = installOf(payload['installation'], payload['account'])
    const tenant = await store.byInstallation(install.installationId)
    // The slug of the configured tenant is KB_TENANT: a new login does not change it.
    if (!tenant || tenant.kind === 'configured') return 'ignored'
    const renamed = await store.upsertInstalled(install)
    if (renamed.state !== tenant.state) await store.setState(renamed.id, tenant.state)
    hub.forget(tenant.slug)
    hub.forget(renamed.slug)
    return 'renamed'
  }

  /** A repo of an install changes its name or its visibility, or goes. */
  async #repository(payload: Json): Promise<string> {
    const { store, hub } = this.#o
    const tenant = await store.byInstallation(installationId(payload))
    if (!tenant) return 'ignored'
    const [repo] = reposOf([payload['repository']])
    if (!repo) return 'ignored'
    const action = payload['action']
    if (CHANGED.includes(action)) {
      await store.updateRepo(tenant.id, repo.repoId, { repo: repo.repo, private: repo.private })
      // A new name is a new project slug, so the page ids change.
      this.#index(tenant, action === 'renamed' ? [repo.repoId] : [])
    } else if (action === 'deleted' || action === 'transferred') {
      await store.removeRepoIds(tenant.id, [repo.repoId])
      this.#index(tenant, [])
    } else return 'ignored'
    hub.forget(tenant.slug)
    return 'repo'
  }

  /** A push to the default branch of a repo of an install: the index of the repo changes. */
  async #push(payload: Json): Promise<string> {
    const tenant = await this.#o.store.byInstallation(installationId(payload))
    // The configured tenant has its index from KB_INDEX.
    if (!tenant || tenant.kind !== 'installed' || tenant.state !== 'active') return 'ignored'
    const repoId = pushedRepo(payload)
    if (repoId === null) return 'ignored'
    if (!(await this.#o.store.repos(tenant.id)).some(r => r.repoId === repoId)) return 'ignored'
    this.#index(tenant, [repoId])
    return 'indexing'
  }

  /**
   * Starts a refresh of the index of a tenant, and does not wait: GitHub waits 10 seconds at
   * most for the answer. The indexer sends its errors to `onError`.
   */
  #index(tenant: Tenant, repoIds?: number[]): void {
    if (tenant.kind !== 'installed') return
    void this.#o.indexer?.refresh(tenant, repoIds)
  }
}
