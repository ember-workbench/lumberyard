// The tenants (ADR-0001, PRD FR-1): one row for the configured tenant (KB_INDEX), and one for
// each install of the Lumberyard GitHub App. These queries are the system: they read across
// tenants (the tenants of a user, the install webhook), so they use the plain Db. Each query of
// the data of one tenant goes through `tenantDb` (db.ts) instead.
import type { Role } from './access.ts'
import { ROLES } from './access.ts'
import type { Db } from './db.ts'
import type { RecordSetting } from './record.ts'

export type TenantState = 'active' | 'suspended' | 'uninstalled'
export type TenantKind = 'configured' | 'installed'

export interface Tenant {
  /** `ember-workbench` for the configured tenant, `gh-<account id>` for an install. */
  id: string
  /** The login of the account in lower case: the URL segment and the room prefix. */
  slug: string
  /** The login as GitHub gives it. */
  account: string
  accountId: number | null
  accountType: 'Organization' | 'User'
  kind: TenantKind
  installationId: number | null
  /** The switch of an owner. The pages are public only when each repo is public too. */
  publicRead: boolean
  state: TenantState
  uninstalledAt: string | null
  /** The record setting (ADR-0008): the store that keeps the pages and the notes. */
  record: RecordSetting
}

export interface TenantRepo {
  repo: string
  repoId: number
  private: boolean
  /** The project slug of the repo in the index of the tenant. */
  project: string
}

/** An install of the Lumberyard GitHub App, as its webhook gives it. */
export interface Install {
  installationId: number
  accountId: number
  account: string
  accountType: 'Organization' | 'User'
}

export interface Membership {
  tenant: Tenant
  role: Role
  checkedAt: string
}

/** A login of GitHub in lower case: the slug of a tenant. */
export const SLUG = /^[a-z0-9][a-z0-9-]{0,38}$/

/**
 * The first path segments that the server or the app has (the routes of the server, the files of
 * the app, the links of the time before teams). A login with one of these names gets `-team`.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'api',
  'assets',
  'auth',
  'comments',
  'dovetail',
  'notes',
  'p',
])

/** The slug of a GitHub login: the login in lower case, with `-team` after a reserved name. */
export function slugOf(login: string): string {
  const slug = login.toLowerCase()
  return RESERVED_SLUGS.has(slug) ? `${slug}-team` : slug
}

interface TenantRow {
  id: string
  slug: string
  account: string
  account_id: string | number | null
  account_type: 'Organization' | 'User'
  kind: TenantKind
  installation_id: string | number | null
  public_read: boolean
  state: TenantState
  uninstalled_at: Date | string | null
  record: RecordSetting
}

const iso = (value: Date | string | null): string | null =>
  value === null
    ? null
    : value instanceof Date
      ? value.toISOString()
      : new Date(value).toISOString()

const num = (value: string | number | null): number | null =>
  value === null ? null : Number(value)

function tenantOf(r: TenantRow): Tenant {
  return {
    id: r.id,
    slug: r.slug,
    account: r.account,
    accountId: num(r.account_id),
    accountType: r.account_type,
    kind: r.kind,
    installationId: num(r.installation_id),
    publicRead: r.public_read,
    state: r.state,
    uninstalledAt: iso(r.uninstalled_at),
    record: r.record,
  }
}

const COLUMNS =
  'id, slug, account, account_id, account_type, kind, installation_id, public_read, state, uninstalled_at, record'
const T_COLUMNS = COLUMNS.split(', ')
  .map(c => `t.${c}`)
  .join(', ')

export class TenantStore {
  readonly #db: Db

  constructor(db: Db) {
    this.#db = db
  }

  async bySlug(slug: string): Promise<Tenant | null> {
    const { rows } = await this.#db.query<TenantRow>(
      `select ${COLUMNS} from tenants where slug = $1`,
      [slug],
    )
    return rows[0] ? tenantOf(rows[0]) : null
  }

  async byId(id: string): Promise<Tenant | null> {
    const { rows } = await this.#db.query<TenantRow>(
      `select ${COLUMNS} from tenants where id = $1`,
      [id],
    )
    return rows[0] ? tenantOf(rows[0]) : null
  }

  /**
   * True when the account has a tenant: an installed one (in each state), or the configured
   * tenant with its slug.
   */
  async hasAccount(accountId: number, slug: string): Promise<boolean> {
    const { rows } = await this.#db.query(
      `select id from tenants where account_id = $1 or (slug = $2 and kind = 'configured')`,
      [accountId, slug],
    )
    return rows.length > 0
  }

  async byInstallation(installationId: number): Promise<Tenant | null> {
    const { rows } = await this.#db.query<TenantRow>(
      `select ${COLUMNS} from tenants where installation_id = $1`,
      [installationId],
    )
    return rows[0] ? tenantOf(rows[0]) : null
  }

  async list(): Promise<Tenant[]> {
    const { rows } = await this.#db.query<TenantRow>(`select ${COLUMNS} from tenants order by slug`)
    return rows.map(tenantOf)
  }

  /** Makes the configured tenant, or changes its slug and account. */
  async ensureConfigured(id: string, slug: string, account: string): Promise<Tenant> {
    if (!SLUG.test(slug))
      throw new Error(`KB_TENANT must be a GitHub login in lower case, not ${slug}.`)
    const { rows } = await this.#db.query<TenantRow>(
      `insert into tenants (id, slug, account, kind) values ($1, $2, $3, 'configured')
       on conflict (id) do update set slug = excluded.slug, account = excluded.account, updated_at = now()
       returning ${COLUMNS}`,
      [id, slug, account],
    )
    const row = rows[0]
    if (!row) throw new Error('The configured tenant was not saved.')
    return tenantOf(row)
  }

  /**
   * Makes or changes the tenant of an install (the `installation` webhook). A new install of an
   * uninstalled account takes its old tenant back, with its data. An install on the account of
   * the configured tenant (the same slug) goes to that tenant: it keeps its id and its data.
   */
  async upsertInstalled(install: Install): Promise<Tenant> {
    const attached = await this.#attachInstall(install)
    if (attached) return attached
    const { rows } = await this.#db.query<TenantRow>(
      `insert into tenants (id, slug, account, account_id, account_type, kind, installation_id, state)
       values ($1, $2, $3, $4, $5, 'installed', $6, 'active')
       on conflict (account_id) do update set
         slug = excluded.slug, account = excluded.account, account_type = excluded.account_type,
         installation_id = excluded.installation_id, state = 'active', uninstalled_at = null, updated_at = now()
       returning ${COLUMNS}`,
      [
        `gh-${install.accountId}`,
        slugOf(install.account),
        install.account,
        install.accountId,
        install.accountType,
        install.installationId,
      ],
    )
    const row = rows[0]
    if (!row) throw new Error('The tenant was not saved.')
    return tenantOf(row)
  }

  /** Gives the install to the configured tenant, when it is on its account. Else null. */
  async #attachInstall(install: Install): Promise<Tenant | null> {
    const { rows } = await this.#db.query<TenantRow>(
      `update tenants set account = $2, account_id = $3, account_type = $4, installation_id = $5,
         state = 'active', uninstalled_at = null, updated_at = now()
       where slug = $1 and kind = 'configured' and (account_id is null or account_id = $3)
       returning ${COLUMNS}`,
      [
        slugOf(install.account),
        install.account,
        install.accountId,
        install.accountType,
        install.installationId,
      ],
    )
    return rows[0] ? tenantOf(rows[0]) : null
  }

  /** Takes the install away from the configured tenant. It stays active, with KB_INDEX. */
  async detachInstall(id: string): Promise<void> {
    await this.#db.query(
      `update tenants set installation_id = null, updated_at = now() where id = $1 and kind = 'configured'`,
      [id],
    )
  }

  async setState(id: string, state: TenantState): Promise<void> {
    await this.#db.query(
      `update tenants set state = $2, updated_at = now(),
         uninstalled_at = case when $2 = 'uninstalled' then coalesce(uninstalled_at, now()) else null end
       where id = $1`,
      [id, state],
    )
  }

  async setPublicRead(id: string, on: boolean): Promise<void> {
    await this.#db.query('update tenants set public_read = $2, updated_at = now() where id = $1', [
      id,
      on,
    ])
  }

  async setRecord(id: string, record: RecordSetting): Promise<void> {
    await this.#db.query('update tenants set record = $2, updated_at = now() where id = $1', [
      id,
      record,
    ])
  }

  /** Deletes each tenant that is uninstalled since before `before`, with all its data. */
  async purge(before: Date): Promise<string[]> {
    const { rows } = await this.#db.query<{ id: string }>(
      `delete from tenants where kind = 'installed' and state = 'uninstalled' and uninstalled_at < $1 returning id`,
      [before.toISOString()],
    )
    return rows.map(r => r.id)
  }

  // ---- repos ----

  async repos(tenantId: string): Promise<TenantRepo[]> {
    const { rows } = await this.#db.query<{
      repo: string
      repo_id: string | number
      private: boolean
      project: string
    }>(
      'select repo, repo_id, private, project from tenant_repos where tenant_id = $1 order by repo',
      [tenantId],
    )
    return rows.map(r => ({
      repo: r.repo,
      repoId: Number(r.repo_id),
      private: r.private,
      project: r.project,
    }))
  }

  async addRepos(tenantId: string, repos: Omit<TenantRepo, 'project'>[]): Promise<void> {
    for (const r of repos) {
      await this.#db.query(
        `insert into tenant_repos (tenant_id, repo, repo_id, private, project) values ($1, $2, $3, $4, $5)
         on conflict (tenant_id, repo) do update set repo_id = excluded.repo_id, private = excluded.private`,
        [tenantId, r.repo, r.repoId, r.private, projectOf(r.repo)],
      )
    }
  }

  /** Changes the name or the visibility of a repo (the `repository` webhook). */
  async updateRepo(
    tenantId: string,
    repoId: number,
    change: { repo: string; private: boolean },
  ): Promise<void> {
    await this.#db.query(
      'update tenant_repos set repo = $3, private = $4, project = $5 where tenant_id = $1 and repo_id = $2',
      [tenantId, repoId, change.repo, change.private, projectOf(change.repo)],
    )
  }

  /** Removes repos by their GitHub id, which stays when a repo changes its name or owner. */
  async removeRepoIds(tenantId: string, repoIds: number[]): Promise<void> {
    if (repoIds.length === 0) return
    await this.#db.query(
      'delete from tenant_repos where tenant_id = $1 and repo_id = any($2::bigint[])',
      [tenantId, repoIds],
    )
  }

  async removeRepos(tenantId: string, repos: string[]): Promise<void> {
    if (repos.length === 0) return
    await this.#db.query(
      'delete from tenant_repos where tenant_id = $1 and repo = any($2::text[])',
      [tenantId, repos],
    )
  }

  /** Replaces the repos of a tenant. */
  async setRepos(tenantId: string, repos: Omit<TenantRepo, 'project'>[]): Promise<void> {
    await this.#db.query('delete from tenant_repos where tenant_id = $1', [tenantId])
    await this.addRepos(tenantId, repos)
  }

  // ---- memberships ----

  /** The role of a user in a tenant, and the time of its check, or null. */
  async membership(
    tenantId: string,
    userId: string,
  ): Promise<{ role: Role; checkedAt: string } | null> {
    const { rows } = await this.#db.query<{ role: Role; checked_at: Date | string }>(
      'select role, checked_at from memberships where tenant_id = $1 and user_id = $2',
      [tenantId, userId],
    )
    const row = rows[0]
    return row ? { role: row.role, checkedAt: iso(row.checked_at) ?? '' } : null
  }

  /** The active tenants where the user has a role. */
  async memberships(userId: string): Promise<Membership[]> {
    const { rows } = await this.#db.query<TenantRow & { role: Role; checked_at: Date | string }>(
      `select ${T_COLUMNS}, m.role, m.checked_at from memberships m join tenants t on t.id = m.tenant_id
       where m.user_id = $1 and t.state = 'active' order by t.slug`,
      [userId],
    )
    return rows.map(r => ({
      tenant: tenantOf(r),
      role: r.role,
      checkedAt: iso(r.checked_at) ?? '',
    }))
  }

  async setMembership(tenantId: string, userId: string, role: Role): Promise<void> {
    if (!(ROLES as readonly string[]).includes(role)) throw new Error(`No role ${role}.`)
    await this.#db.query(
      `insert into memberships (tenant_id, user_id, role, checked_at) values ($1, $2, $3, now())
       on conflict (tenant_id, user_id) do update set role = excluded.role, checked_at = now()`,
      [tenantId, userId, role],
    )
  }

  async removeMembership(tenantId: string, userId: string): Promise<void> {
    await this.#db.query('delete from memberships where tenant_id = $1 and user_id = $2', [
      tenantId,
      userId,
    ])
  }

  // ---- webhook deliveries ----

  /** Forgets a delivery that failed, so that GitHub can send it again. */
  async forgetDelivery(id: string): Promise<void> {
    await this.#db.query('delete from webhook_deliveries where id = $1', [id])
  }

  /** Deletes the records of the deliveries from before `before`. */
  async purgeDeliveries(before: Date): Promise<void> {
    await this.#db.query('delete from webhook_deliveries where received_at < $1', [
      before.toISOString(),
    ])
  }

  /** Records a delivery of GitHub. False when the server had it already (a resend). */
  async firstDelivery(id: string, event: string): Promise<boolean> {
    const { rows } = await this.#db.query(
      'insert into webhook_deliveries (id, event) values ($1, $2) on conflict (id) do nothing returning id',
      [id, event],
    )
    return rows.length > 0
  }
}

/** The project slug of a repo: its name in lower case. */
export const projectOf = (repo: string): string => (repo.split('/').at(-1) ?? repo).toLowerCase()
