// A request to a route of one tenant: its tenant, its user and the rights of the user there. Each
// check gives the answer when the request cannot go on: 404 for no tenant (or a hidden one), 401
// for no user, and 403 for a user with no right.
import type { Context } from 'hono'
import { canRead, canReadPages, isEditor } from './access.ts'
import type { Grant } from './access.ts'
import type { Auth } from './auth.ts'
import { fail } from './http.ts'
import { CONFIGURED_TENANT } from './tenant-hub.ts'
import type { TenantContext } from './tenant-hub.ts'
import type { KbUser } from './types.ts'

/** Finds the tenant of a request, or null (404). */
export type TenantOf = (c: Context) => Promise<TenantContext | null>

/** Who asks, in which tenant, with which rights. */
export interface Who {
  t: TenantContext
  user: KbUser | null
  grant: Grant
}

/**
 * The path of the request after `/<name>/` in the routes of the tenant. Null when the route has a
 * different spelling (`fil%65s`), which the router accepts: the rest is then not what it looks like.
 */
export function restOf(c: Context, name: string): string | null {
  const start = `${baseOf(c)}/${name}/`
  const path = new URL(c.req.url).pathname
  return path.startsWith(start) ? path.slice(start.length) : null
}

/** The base of the routes of the tenant of the request: `/api/orgs/<org>` or `/api`. */
export function baseOf(c: Context): string {
  const path = new URL(c.req.url).pathname
  return path.startsWith('/api/orgs/') ? `/api/orgs/${path.split('/')[3]}` : '/api'
}

export class TenantRequests {
  readonly #auth: Auth
  readonly #ensureIndex: () => Promise<boolean>
  readonly #tenantOf: TenantOf

  constructor(options: {
    auth: Auth
    /** Loads the configured index when it is not loaded. False: it does not load now. */
    ensureIndex: () => Promise<boolean>
    tenantOf: TenantOf
  }) {
    this.#auth = options.auth
    this.#ensureIndex = options.ensureIndex
    this.#tenantOf = options.tenantOf
  }

  tenant(c: Context): Promise<TenantContext | null> {
    return this.#tenantOf(c)
  }

  /**
   * The tenant of a request, with its index, for a route that has its own right (a signed link of a
   * file). It does not check the user.
   */
  async indexed(c: Context): Promise<TenantContext | Response> {
    const t = await this.#tenantOf(c)
    if (!t) return fail(c, 404, 'Not found')
    if (t.tenant.id === CONFIGURED_TENANT && !(await this.#ensureIndex()))
      return fail(c, 503, 'The index is not loaded. Try again soon.')
    return t
  }

  /** The tenant and the user of a request, or the answer: 404 for no tenant (or a hidden one). */
  async who(c: Context): Promise<Who | Response> {
    const t = await this.indexed(c)
    if (t instanceof Response) return t
    const user = await this.#auth.user(c)
    const grant = await t.grant(user)
    // A private tenant does not tell a stranger that it exists.
    if (!canReadPages(user, grant)) return fail(c, 404, 'Not found')
    return { t, user, grant }
  }

  /**
   * The reader of a read route of the comments and the notes: a user who can read, or (in the
   * configured tenant) an agent with an API token. Else an answer: 401 with no user, 403 when
   * the user cannot read.
   */
  async reader(c: Context): Promise<{ t: TenantContext; user: KbUser } | Response> {
    const t = await this.#tenantOf(c)
    if (!t) return fail(c, 404, 'Not found')
    const user = await this.#auth.user(c)
    const grant = await t.grant(user)
    if (user && canRead(user, grant)) return { t, user }
    const agent = !user && t.tenant.id === CONFIGURED_TENANT ? this.#auth.agent(c) : null
    if (agent) return { t, user: agent }
    if (!canReadPages(user, grant)) return fail(c, 404, 'Not found')
    return user
      ? fail(c, 403, 'Forbidden', 'Only an editor can read the comments and the notes.')
      : fail(c, 401, 'Sign in first')
  }

  /**
   * The tenant of a person with a role there, for the files. Not public comments, a public page or
   * an API token: they give no role. A write needs an editor. Else the answer: 401, 403 or 404.
   */
  async insider(c: Context, { write }: { write: boolean }): Promise<Who | Response> {
    const t = await this.#tenantOf(c)
    if (!t) return fail(c, 404, 'Not found')
    const user = await this.#auth.user(c)
    const grant = await t.grant(user)
    if (!canReadPages(user, grant)) return fail(c, 404, 'Not found')
    if (!user) return fail(c, 401, 'Sign in first')
    if (grant.role === null)
      return fail(c, 403, 'Forbidden', 'Only a person of the team can open the files.')
    if (write && !isEditor(user, grant))
      return fail(c, 403, 'Forbidden', 'Only an editor can change the files.')
    return { t, user, grant }
  }

  /** The tenant of an owner, or the answer: 404 for no tenant, 403 for another role. */
  async owner(c: Context, what: string): Promise<Who | Response> {
    const found = await this.who(c)
    if (found instanceof Response || found.grant.role === 'owner') return found
    return fail(c, 403, 'Forbidden', `Only an owner can change ${what}.`)
  }
}
