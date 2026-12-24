// The roles of the people in the installed tenants (PRD FR-2). The memberships table keeps the
// role of a person and the time of its check. With the GitHub App set up, a role older than
// CHECK_MS comes from GitHub again, and a person with no role is checked once each CHECK_MS. The
// sign-in reads the installs that the person can see, so the tenant menu lists them at once.
import type { Role } from './access.ts'
import type { GitHubApp } from './github-app.ts'
import type { Tenant, TenantStore } from './tenants.ts'
import type { KbUser } from './types.ts'

/** The time that a role stays good before the next check with GitHub. */
export const CHECK_MS = 10 * 60 * 1000

/** The numeric GitHub id of a user (`gh:<id>`), or null for a dev user or an agent. */
export function githubIdOf(user: KbUser): number | null {
  const match = /^gh:(\d+)$/.exec(user.id)
  return match ? Number(match[1]) : null
}

/** True for a tenant whose roles GitHub knows: it has an install of the app. */
const onGitHub = (tenant: Tenant) => tenant.kind === 'installed' && tenant.installationId !== null

const keyOf = (tenant: Tenant, user: KbUser) => `${tenant.id} ${user.id}`

export interface MembershipsOptions {
  store: TenantStore
  /** Null: the roles come from the table only (dev runs and tests). */
  app: GitHubApp | null
  now?: () => number
  onError: (error: unknown) => void
}

export class Memberships {
  readonly #o: MembershipsOptions
  readonly #now: () => number
  /** The last check that found no role: `<tenant id> <user id>` to the time. */
  readonly #none = new Map<string, number>()

  constructor(options: MembershipsOptions) {
    this.#o = options
    this.#now = options.now ?? Date.now
  }

  /** The role of a user in an installed tenant. A failed check keeps the role of the table. */
  async role(tenant: Tenant, user: KbUser, force = false): Promise<Role | null> {
    const { store, app, onError } = this.#o
    const row = await store.membership(tenant.id, user.id)
    const role = row?.role ?? null
    const githubId = githubIdOf(user)
    if (!app || !onGitHub(tenant) || githubId === null) return role
    const checkedAt = row ? Date.parse(row.checkedAt) : this.#none.get(keyOf(tenant, user))
    if (!force && checkedAt !== undefined && this.#now() - checkedAt < CHECK_MS) return role
    try {
      return await this.#check(app, tenant, user, githubId)
    } catch (error) {
      onError(error)
      return role
    }
  }

  /** Reads the role from GitHub, and saves it. */
  async #check(
    app: GitHubApp,
    tenant: Tenant,
    user: KbUser,
    githubId: number,
  ): Promise<Role | null> {
    const { store } = this.#o
    const now = this.#now()
    const role = await app.roleOf(tenant, await store.repos(tenant.id), {
      githubId,
      login: user.login,
    })
    if (role) {
      await store.setMembership(tenant.id, user.id, role)
      this.#none.delete(keyOf(tenant, user))
    } else {
      await store.removeMembership(tenant.id, user.id)
      this.#none.set(keyOf(tenant, user), now)
    }
    return role
  }

  /**
   * At the sign-in: the role in each installed tenant that the person can see on GitHub. A
   * membership of a tenant that the person cannot see any more goes.
   */
  async signIn(user: KbUser, userToken: string): Promise<void> {
    const { store, app } = this.#o
    if (!app || githubIdOf(user) === null) return
    const seen = new Set<string>()
    for (const id of await app.installationsOf(userToken)) {
      const tenant = await store.byInstallation(id)
      if (tenant?.kind !== 'installed' || tenant.state !== 'active') continue
      seen.add(tenant.id)
      await this.role(tenant, user, true)
    }
    const lost = (await store.memberships(user.id)).filter(
      m => m.tenant.kind === 'installed' && !seen.has(m.tenant.id),
    )
    for (const m of lost) await store.removeMembership(m.tenant.id, user.id)
  }
}
