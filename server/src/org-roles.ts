// The roles of the configured tenant (ADR-0010). They come from the teams of a GitHub organization,
// through `githubOrgRoles` of @benchdog-ts/authz, or from Benchdog (`benchdog-roles.ts`). A dev run
// and the tests use `fixedRoles`.
import { githubOrgRoles } from '@benchdog-ts/authz'
import type { Role } from './access.ts'
import type { KbUser } from './types.ts'

/** The team slugs (after the prefix) to their roles. An org owner gets `owner`. */
export const TEAM_ROLES = { editors: 'editor', viewers: 'member' } as const satisfies Record<
  string,
  Role
>

/** How long a role stays in the cache. @benchdog-ts/authz accepts 5 minutes at most. */
export const ORG_ROLES_CACHE_MS = 5 * 60_000

/** A user that signed in with GitHub: `gh:<numeric id>`. A dev user (`gh:dev-…`) is not one. */
export const GITHUB_USER = /^gh:\d+$/

/** Gives the role of a user in the configured tenant. */
export interface RoleSource {
  /** The role, or null for no role. Throws when the source cannot answer: then refuse. */
  roleFor(user: KbUser): Promise<Role | null>
  /** Removes one login (any case), or each login, from the cache. */
  invalidate(login?: string): void
}

export interface OrgTeamRolesOptions {
  /** `KB_GITHUB_ORG`. */
  org: string
  /** `KB_TEAM_PREFIX`. */
  teamPrefix: string
  /** A new token for each lookup: an install token with the permission Members (read). */
  token: () => Promise<string>
  fetch?: typeof fetch
  api?: string
  now?: () => number
}

/**
 * The roles from the teams of the org: an org owner is `owner`, `<prefix>editors` is `editor`, and
 * `<prefix>viewers` is `member`. A person in two teams gets the higher role. Only a user that
 * signed in with GitHub is checked, because only that login is verified.
 */
export function orgTeamRoles(options: OrgTeamRolesOptions): RoleSource {
  const roles = githubOrgRoles({
    org: options.org,
    teamPrefix: options.teamPrefix,
    roles: ['member', 'editor', 'owner'],
    teams: TEAM_ROLES,
    ownerRole: 'owner',
    token: options.token,
    cacheMs: ORG_ROLES_CACHE_MS,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.api ? { apiUrl: options.api } : {}),
    ...(options.now ? { now: options.now } : {}),
  })
  return {
    async roleFor(user) {
      if (!GITHUB_USER.test(user.id)) return null
      return (await roles.roleFor(user.login)) ?? null
    },
    invalidate: login => roles.invalidate(login),
  }
}

/** Fixed roles by login (any case), for a dev run and the tests. They never touch GitHub. */
export function fixedRoles(map: Readonly<Record<string, Role>>): RoleSource {
  const byLogin = new Map(Object.entries(map).map(([login, role]) => [login.toLowerCase(), role]))
  return {
    roleFor: async user => byLogin.get(user.login.toLowerCase()) ?? null,
    invalidate: () => {},
  }
}
