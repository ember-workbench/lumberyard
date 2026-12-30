// The roles of the configured tenant from Benchdog, in place of the teams of the GitHub org. The
// server that hosts Benchdog gives the roles of a login at `GET /service/roles/<login>`.
import { ROLES } from './access.ts'
import type { Role } from './access.ts'
import { isObject } from './jsonapi.ts'
import { GITHUB_USER } from './org-roles.ts'
import type { RoleSource } from './org-roles.ts'

const APP = 'lumberyard'

/** How long a role stays in the cache. The rooms ask for the role at each write. */
export const BENCHDOG_ROLES_CACHE_MS = 60_000

export interface BenchdogRolesOptions {
  /** `KB_ROLES_URL`: the origin of the server. */
  url: string
  /** `KB_ROLES_SECRET`: the secret of Lumberyard there. */
  secret: string
  fetch?: typeof fetch
  now?: () => number
}

/** The highest role of an answer. Throws when the answer is not for this person and this app. */
function roleIn(answer: unknown, login: string): Role | null {
  const { login: who, app, roles } = isObject(answer) ? answer : {}
  if (typeof who !== 'string' || who.toLowerCase() !== login || app !== APP)
    throw new Error('Benchdog gave the roles of a different person or app.')
  if (!Array.isArray(roles)) throw new Error('Benchdog gave no list of roles.')
  return ROLES.find(role => roles.includes(`${APP}-${role}`)) ?? null
}

/**
 * The roles `lumberyard-owner`, `lumberyard-editor` and `lumberyard-member` from Benchdog. A
 * failure throws, so the user gets no role, and the next check asks again.
 */
export function benchdogRoles(options: BenchdogRolesOptions): RoleSource {
  const { url, secret, fetch: ask = fetch, now = Date.now } = options
  const cache = new Map<string, { until: number; role: Promise<Role | null> }>()

  const read = async (login: string): Promise<Role | null> => {
    const response = await ask(`${url}/service/roles/${encodeURIComponent(login)}?app=${APP}`, {
      headers: { authorization: `Bearer ${secret}` },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) throw new Error(`Benchdog answered ${response.status} for a role.`)
    return roleIn(await response.json(), login)
  }

  return {
    async roleFor(user) {
      // Only a login that GitHub verified is checked, as for the teams of the org.
      if (!GITHUB_USER.test(user.id)) return null
      const login = user.login.toLowerCase()
      const saved = cache.get(login)
      if (saved && now() < saved.until) return saved.role
      const entry = { until: now() + BENCHDOG_ROLES_CACHE_MS, role: read(login) }
      cache.set(login, entry)
      try {
        return await entry.role
      } catch (error) {
        if (cache.get(login) === entry) cache.delete(login)
        throw error
      }
    },
    invalidate: login => void (login ? cache.delete(login.toLowerCase()) : cache.clear()),
  }
}
