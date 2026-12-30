// The tenants of the server: their store, their roles, their indexes and their databases, and the
// tenants of a user.
import type { KbOptions } from './app.ts'
import { Access } from './access.ts'
import { benchdogRoles } from './benchdog-roles.ts'
import type { Config } from './config.ts'
import { GitHubApp, publishToken } from './github-app.ts'
import { GitHub } from './github.ts'
import type { Host, Settings } from './host.ts'
import { IndexSource } from './index-source.ts'
import { Memberships } from './memberships.ts'
import { orgTeamRoles } from './org-roles.ts'
import type { RoleSource } from './org-roles.ts'
import { recordOf } from './record.ts'
import type { RecordSetting } from './record.ts'
import { TeamDatabases } from './team-databases.ts'
import { CONFIGURED_TENANT, TenantHub } from './tenant-hub.ts'
import type { TenantContext } from './tenant-hub.ts'
import { TenantIndexer } from './tenant-index.ts'
import { TenantStore } from './tenants.ts'
import type { Membership, Tenant } from './tenants.ts'
import type { KbUser } from './types.ts'

/** The owner of a repo `owner/name`. */
const ownerOf = (repo: string): string => repo.split('/')[0] ?? repo

/**
 * ADR-0010: the roles of the configured tenant come from the teams of the GitHub org, with a
 * token of the install of the app there. With no app, nobody has a role there. With KB_ROLES_URL,
 * Benchdog gives the roles, and the teams give none.
 */
function rolesOf(options: KbOptions, app: GitHubApp | null): RoleSource | null {
  if (options.roles !== undefined) return options.roles
  const { benchdogRoles: benchdog } = options.config
  if (benchdog) return benchdogRoles({ ...benchdog, fetch: options.fetch })
  if (!app) return null
  const { githubOrg, teamPrefix } = options.config
  return orgTeamRoles({
    org: githubOrg,
    teamPrefix,
    token: () => app.orgToken(githubOrg),
    fetch: options.fetch,
    api: options.githubApi,
  })
}

/** A publish writes with GITHUB_TOKEN. Without it, with a token of the app for each repo. */
function publishGitHubOf(options: KbOptions, app: GitHubApp | null): GitHub | null {
  const { config, fetch, githubApi: api } = options
  if (config.githubToken) return new GitHub({ token: config.githubToken, fetch, api })
  if (!app || options.appPublish === false) return null
  const owners = [config.githubOrg, ownerOf(config.workbenchRepo)]
  return new GitHub({ token: publishToken(app, owners), fetch, api })
}

/** The tenants of the server, their roles, their indexes and their databases. */
export interface Tenancy {
  store: TenantStore
  githubApp: GitHubApp | null
  access: Access
  memberships: Memberships
  indexer: TenantIndexer | null
  databases: TeamDatabases
  hub: TenantHub
}

/** Loads the index of each loaded context of a tenant again, and checks its anchors. */
export async function reindex(hub: TenantHub, tenantId: string): Promise<void> {
  for (const context of await hub.loaded()) {
    if (context.tenant.id !== tenantId) continue
    await context.index.load()
    await context.reanchor.run()
  }
}

/** The loaded index of an installed tenant, from the pages of the database. */
async function indexOf(tenant: Tenant, pages: TenantIndexer, from: 'github' | 'db') {
  const location = `${from}:${tenant.slug}`
  const source = new IndexSource({ location, store: pages.pagesOf(tenant) })
  await source.load()
  return source
}

export async function tenancyOf(
  options: KbOptions,
  host: Host,
  index: IndexSource,
  settings: Settings,
): Promise<Tenancy> {
  const { config, db } = options
  const { log, onError } = host
  const store = new TenantStore(db)
  await store.ensureConfigured(CONFIGURED_TENANT, config.tenant, config.tenant)
  const githubApp = config.githubApp
    ? new GitHubApp({ ...config.githubApp, fetch: options.fetch, api: options.githubApi })
    : null
  const roles = rolesOf(options, githubApp)
  const access = new Access({ roles, publicComments: config.publicComments, onError })
  const memberships = new Memberships({ store, app: githubApp, onError })
  // The index of each installed tenant comes from its repos (WI-4). After a refresh, each loaded
  // context of the tenant loads its index again and checks the anchors of the changed pages.
  // With no GitHub App, no repo is read, but each tenant has the pages of the database: the
  // seed of the load test writes them (src/load.ts).
  const pages = new TenantIndexer({
    db,
    store,
    app: githubApp,
    log,
    onError,
    onIndexed: async tenant => {
      await reindex(hub, tenant.id)
      host.tell({ kind: 'index', tenant: tenant.id })
    },
  })
  const connect = options.connectTeamDatabase
  const databases = new TeamDatabases({ db, key: config.databaseKey, connect, onError })
  const { tenant: slug, workbenchRepo, workbenchDir } = config
  const github = publishGitHubOf(options, githubApp)
  const people = () => settings.people
  const hub = new TenantHub({
    databases,
    drive: config.drive,
    roleOf: (tenant, user) => memberships.role(tenant, user),
    indexFor: tenant => indexOf(tenant, pages, githubApp ? 'github' : 'db'),
    db,
    store,
    configured: { slug, access, index, people, github, workbenchRepo, workbenchDir },
    onError,
  })
  return { store, githubApp, access, memberships, indexer: githubApp && pages, databases, hub }
}

/** A tenant of a user, with the role there, for `/api/me`. */
interface UserTenant {
  org: string
  name: string
  role: string | null
  kind: string
  publicComments: boolean
  record: RecordSetting
}

/** The `meta` of `/api/me` and of the sign-in: the tenants of a user, with the role in each. */
export function metaOf(config: Config, { store, access, githubApp }: Tenancy, home: TenantContext) {
  async function configured(user: KbUser): Promise<UserTenant> {
    const { role, publicComments } = await access.grant(user)
    const tenant: Tenant = (await store.byId(home.tenant.id)) ?? home.tenant
    return {
      org: config.tenant,
      name: home.index.loaded ? home.index.index.name : config.tenant,
      role,
      kind: 'configured',
      publicComments,
      record: recordOf(tenant, config),
    }
  }
  const installed = ({ tenant, role }: Membership): UserTenant => ({
    org: tenant.slug,
    name: tenant.account,
    role,
    kind: 'installed',
    publicComments: false,
    record: recordOf(tenant, config),
  })
  return async (user: KbUser) => {
    const editor = await access.isEditor(user)
    const first = await configured(user)
    const others = (await store.memberships(user.id)).filter(m => m.tenant.kind !== 'configured')
    return {
      editor,
      tenants: [first, ...others.map(installed)],
      // The link that installs the Lumberyard GitHub App on a new account.
      install: githubApp?.installUrl ?? null,
    }
  }
}
