// The index of each installed tenant (PRD FR-4, WI-4). The indexer reads each repo of the
// install with the install token: the commit of the default branch, `.skillsaw/config.json`, and
// the tarball of that commit, of which it keeps only the files of the knowledge base. It keeps
// the project and the pages of each repo in `tenant_repos.built`, and the HTML of each page in
// `pages`. The index of a tenant comes from those rows, so each process serves the same index.
//
// A refresh runs one at a time for each tenant, and a refresh that waits takes the repos of each
// later request. A repo at the same commit as its last read is not read again. When GitHub
// fails, the last index of the repo stays and the error goes to `onError`.
//
// More than one instance can serve the tenants (ADR-0007). A refresh first writes `wanted_at` on
// its repos, and a read writes `indexed_at`: the time at which it started. A run takes a lease on
// the tenant row, so one instance reads a tenant at a time. Another instance skips the tenant,
// and `catchUp` reads each repo with `wanted_at` after `indexed_at` later.
import { posix } from 'node:path'
import { tenantDb } from './db.ts'
import type { Db } from './db.ts'
import { GitHubError } from './github.ts'
import type { GitHubApp } from './github-app.ts'
import type { IndexPage, IndexProject, KbIndex, PageStore } from './index-source.ts'
import { CONFIG_PATH, RepoError, configOf, emptyProject, keepOf, repoIndex } from './repo-index.ts'
import type { RepoConfig, RepoIndex, RepoLivery, RepoRef } from './repo-index.ts'
import { TarError, untarGzip } from './tarball.ts'
import type { Tenant, TenantRepo, TenantStore } from './tenants.ts'

/** What `tenant_repos.built` keeps of a repo. */
export interface BuiltRepo {
  project: IndexProject
  pages: IndexPage[]
  /** The path of the file of each page, by page id. */
  paths: Record<string, string>
  /** The folder above the docs folders (the files route of the project), or null. */
  root: string | null
  /** The livery of the config of the repo (FR-11). A row from before the livery has none. */
  livery?: RepoLivery | null
}

export interface TenantIndexerOptions {
  db: Db
  store: TenantStore
  /**
   * The GitHub App, which reads the repos. With no app, the indexer reads no repo: it serves the
   * pages that the database has, as the pages of the seed of the load test (src/load.ts).
   */
  app: GitHubApp | null
  /** After a refresh of a tenant: the server loads its index again. */
  onIndexed?: (tenant: Tenant) => Promise<void>
  log?: (message: string) => void
  onError: (error: unknown) => void
  /** The most bytes of a tarball after gzip. Default 512 MB. */
  maxTarBytes?: number
  /** The count of asset files that the cache keeps. Default 300. */
  cacheSize?: number
}

/** The problem of a repo that the indexer did not read yet. */
export const NOT_READ = 'Lumberyard did not read the repo yet.'
/** The problem of a repo with no commit. */
export const EMPTY_REPO = 'The repo is empty.'
/** The time of the lease of a run on a tenant. It is longer than a run of a function. */
export const LEASE_MINUTES = 15

const MAX_CACHED_FILE = 2 * 1024 * 1024

interface RepoRow {
  repo: string
  repo_id: string | number
  project: string
  commit_sha: string | null
  built: BuiltRepo | null
}

/** The folder above the docs folders when each docs folder has the same one, else null. */
export function rootOf(config: RepoConfig): string | null {
  const parents = new Set(Object.values(config.docs).map(dir => posix.dirname(dir)))
  const [only] = parents
  // A root of `.` would serve each file of the repo: only a folder of the docs is a root.
  return parents.size === 1 && only !== undefined && only !== '.' ? only : null
}

function builtOf(index: RepoIndex, root: string | null): BuiltRepo {
  return {
    project: index.project,
    pages: index.pages,
    paths: Object.fromEntries([...index.sources].map(([id, source]) => [id, source.path])),
    root,
    livery: index.livery,
  }
}

/**
 * Keeps the index of a repo and the HTML of its pages, in one transaction. `db` is the database
 * of the tenant. `started` is the time at the start of the read: it goes into `indexed_at`.
 */
// skillsaw-exempt CQ-PARAM: a public function, and the seed of the load test calls it too
export async function saveRepo(
  db: Db,
  repoId: number,
  commit: string | null,
  index: RepoIndex,
  root: string | null,
  started: string,
): Promise<void> {
  await db.transaction(async tx => {
    await tx.query(
      `update tenant_repos set commit_sha = $2, built = $3, links = $4, indexed_at = $5,
         livery_logo = $6
       where repo_id = $1`,
      [
        repoId,
        commit,
        JSON.stringify(builtOf(index, root)),
        index.links ? JSON.stringify(index.links) : null,
        started,
        index.liveryLogo,
      ],
    )
    await tx.query('delete from pages where repo_id = $1 and key <> all($2::text[])', [
      repoId,
      [...index.sources.keys()],
    ])
    for (const [id, source] of index.sources) {
      await tx.query(
        `insert into pages (key, html, sha256, repo_id, path) values ($1, $2, $3, $4, $5)
         on conflict (tenant_id, key) do update
           set html = excluded.html, sha256 = excluded.sha256, repo_id = excluded.repo_id,
               path = excluded.path, updated_at = now()
         where pages.sha256 <> excluded.sha256 or pages.repo_id is distinct from excluded.repo_id
           or pages.path <> excluded.path`,
        [id, source.html, source.sha256, repoId, source.path],
      )
    }
  })
}

/** What a read of a repo gives: the commit (null for none), the index and the root of its files. */
interface RepoRead {
  commit: string | null
  index: RepoIndex
  root: string | null
}

const isNoAccess = (error: unknown): error is GitHubError =>
  error instanceof GitHubError && (error.status === 403 || error.status === 404)

const refOf = ({ repo, project }: TenantRepo): RepoRef => ({ repo, project })

/**
 * True when the row has the index of this commit. A row from before the livery, or from before
 * the check of its logo, is read once more, for its config and its logo file.
 */
function isRead(row: RepoRow | undefined, repo: TenantRepo, commit: string): boolean {
  const built = row?.built
  if (row?.commit_sha !== commit || built?.project.slug !== repo.project) return false
  if (built.livery === undefined) return false
  return !built.livery?.logo || built.livery.logoHash !== undefined
}

const decode = (bytes: Uint8Array | null) => (bytes ? new TextDecoder().decode(bytes) : null)

/** The newest dated change of the pages, or ''. */
function changedOf(pages: IndexPage[]): string {
  return (
    pages
      .flatMap(page => page.changes.map(c => c.date))
      .filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort()
      .at(-1) ?? ''
  )
}

/** The files route: a URL path (`<project>` or `<page id>`) to its folder in a repo at a commit. */
type Mounts = Map<string, { repo: string; repoId: number; commit: string; folder: string }>

/** Mounts the folder of each page of a repo, and the root of the repo at its project. */
function addMounts(mounts: Mounts, row: RepoRow, built: BuiltRepo): void {
  if (!row.commit_sha) return
  const at = { repo: row.repo, repoId: Number(row.repo_id), commit: row.commit_sha }
  for (const [id, path] of Object.entries(built.paths))
    mounts.set(id, { ...at, folder: posix.dirname(path) })
  if (built.root !== null && !mounts.has(built.project.slug))
    mounts.set(built.project.slug, { ...at, folder: built.root })
}

export class TenantIndexer {
  readonly #o: TenantIndexerOptions
  /** The refresh of each tenant that runs or waits: the newest one. */
  readonly #runs = new Map<string, Promise<void>>()
  /** The repos of the refresh that waits, by tenant id: each repo, or some repo ids. */
  readonly #waiting = new Map<string, { all: boolean; ids: Set<number> }>()
  /** The asset files of the files route: `<repo id>@<commit>/<path>` to the bytes, or null. */
  readonly #files = new Map<string, Uint8Array | null>()
  /** The catch-up at the start, until it has started its refreshes. */
  #catchingUp: Promise<void> | null = null

  constructor(options: TenantIndexerOptions) {
    this.#o = options
  }

  /**
   * Reads the repos of a tenant again: each repo, or the repos with these ids. Each run also
   * drops the pages of the repos that left the install. The promise ends with the run.
   */
  refresh(tenant: Tenant, repoIds?: number[]): Promise<void> {
    // The want stays in the database, so a run that stops or skips does not lose it.
    const marked = tenantDb(this.#o.db, tenant.id)
      .query(
        `update tenant_repos set wanted_at = now()
         where $1::bigint[] is null or repo_id = any($1::bigint[])`,
        [repoIds ?? null],
      )
      .catch(error => this.#o.onError(error))
    const waiting = this.#waiting.get(tenant.id)
    const want = waiting ?? { all: false, ids: new Set<number>() }
    if (!repoIds) want.all = true
    else for (const id of repoIds) want.ids.add(id)
    const queued = this.#runs.get(tenant.id)
    if (waiting && queued) return queued
    this.#waiting.set(tenant.id, want)
    const run = Promise.all([queued, marked])
      .then(async () => {
        this.#waiting.delete(tenant.id)
        await this.#run(tenant.id, want)
      })
      .catch(error => this.#o.onError(error))
    this.#runs.set(tenant.id, run)
    void run.then(() => {
      if (this.#runs.get(tenant.id) === run) this.#runs.delete(tenant.id)
    })
    return run
  }

  /** Waits until no refresh runs or waits. */
  async idle(): Promise<void> {
    await this.#catchingUp
    while (this.#runs.size > 0) await Promise.all(this.#runs.values())
  }

  /**
   * Reads each repo that the indexer did not read yet, and each repo that a request wants after
   * its last read: after a stop in the middle of a read, a failed read, or a run that another
   * instance had the lease for. It does not wait for the reads.
   */
  catchUp(): Promise<void> {
    if (!this.#o.app) return Promise.resolve()
    this.#catchingUp = (async () => {
      const { rows } = await this.#o.db.query<{ tenant_id: string; ids: (string | number)[] }>(
        `select tenant_id, array_agg(repo_id) as ids from tenant_repos
         where built is null or wanted_at > indexed_at or (wanted_at is not null and indexed_at is null)
         group by tenant_id`,
      )
      for (const row of rows) {
        const tenant = await this.#o.store.byId(row.tenant_id)
        if (tenant) void this.refresh(tenant, row.ids.map(Number))
      }
    })().catch(error => this.#o.onError(error))
    return this.#catchingUp
  }

  async #run(tenantId: string, want: { all: boolean; ids: Set<number> }): Promise<void> {
    const { store, log } = this.#o
    if (!this.#o.app) return
    const tenant = await store.byId(tenantId)
    if (!tenant || tenant.kind !== 'installed' || tenant.state !== 'active') return
    if (tenant.installationId === null) return
    const leased = await this.#o.db.query(
      `update tenants set index_lease = now() + make_interval(mins => $2)
       where id = $1 and (index_lease is null or index_lease < now()) returning id`,
      [tenant.id, LEASE_MINUTES],
    )
    if (leased.rows.length === 0) {
      log?.(`Another instance reads the tenant ${tenant.slug}: the catch-up reads it later.`)
      return
    }
    try {
      await this.#leasedRun(tenant, want)
    } finally {
      await this.#o.db.query('update tenants set index_lease = null where id = $1', [tenant.id])
    }
  }

  async #leasedRun(tenant: Tenant, want: { all: boolean; ids: Set<number> }): Promise<void> {
    const { store, log, onError } = this.#o
    if (tenant.installationId === null) return
    const db = tenantDb(this.#o.db, tenant.id)
    const repos = await store.repos(tenant.id)
    const { rows } = await db.query<RepoRow>(
      'select repo, repo_id, project, commit_sha, built from tenant_repos',
    )
    const known = new Map(rows.map(r => [Number(r.repo_id), r]))
    const { installationId } = tenant
    let read = 0
    for (const repo of repos.filter(r => want.all || want.ids.has(r.repoId))) {
      // One repo that the database refuses does not stop the other repos.
      const done = await this.#refreshRepo(installationId, db, repo, known.get(repo.repoId)).catch(
        onError,
      )
      if (done) read++
    }
    // The pages of a repo that left the install go.
    await db.query('delete from pages where repo_id is not null and repo_id <> all($1::bigint[])', [
      repos.map(r => r.repoId),
    ])
    if (read > 0) log?.(`Read ${read} repo(s) of the tenant ${tenant.slug}.`)
    await this.#o.onIndexed?.(tenant)
  }

  /** Reads one repo and keeps its index. False when the repo did not change or GitHub failed. */
  async #refreshRepo(
    installationId: number,
    db: Db,
    repo: TenantRepo,
    row: RepoRow | undefined,
  ): Promise<boolean> {
    const { app, onError } = this.#o
    if (!app) return false
    // The time of the start: a want after it needs one more read.
    const started = await this.#now()
    let read: RepoRead | null
    try {
      read = await this.#readHead(app, installationId, repo, row)
      if (!read) {
        await db.query('update tenant_repos set indexed_at = $2 where repo_id = $1', [
          repo.repoId,
          started,
        ])
        return false
      }
    } catch (error) {
      // No access to the repo is a problem of the repo. Another error can go: the old index stays.
      if (!isNoAccess(error)) {
        onError(error)
        return false
      }
      const problem = `Lumberyard cannot read the repo: ${error.message}`
      read = { commit: null, index: emptyProject(refOf(repo), problem), root: null }
    }
    await saveRepo(db, repo.repoId, read.commit, read.index, read.root, started)
    return true
  }

  /** Reads a repo at the head of its default branch. Null when the row has that commit. */
  async #readHead(
    app: GitHubApp,
    installationId: number,
    repo: TenantRepo,
    row: RepoRow | undefined,
  ): Promise<RepoRead | null> {
    const commit = await app.commitOf(installationId, repo.repo)
    if (commit === null) return { commit, index: emptyProject(refOf(repo), EMPTY_REPO), root: null }
    if (isRead(row, repo, commit)) return null
    return { commit, ...(await this.#readRepo(app, installationId, repo, commit)) }
  }

  /** Reads the config and the files of a repo at a commit. A bad file is a problem of the repo. */
  async #readRepo(
    app: GitHubApp,
    installationId: number,
    { repo, project }: TenantRepo,
    commit: string,
  ): Promise<Omit<RepoRead, 'commit'>> {
    const ref = { repo, project }
    let config: RepoConfig | undefined
    try {
      config = configOf(decode(await app.contents(installationId, repo, CONFIG_PATH, commit)))
      const { files } = await untarGzip(await app.tarball(installationId, repo, commit), {
        keep: keepOf(config),
        maxTarBytes: this.#o.maxTarBytes ?? 512 * 1024 * 1024,
      })
      return { index: repoIndex(ref, config, files), root: rootOf(config) }
    } catch (error) {
      if (!(error instanceof RepoError || error instanceof TarError)) throw error
      return {
        index: emptyProject(ref, error.message, config),
        root: config ? rootOf(config) : null,
      }
    }
  }

  async #now(): Promise<string> {
    const { rows } = await this.#o.db.query<{ now: string | Date }>('select now() as now')
    const now = rows[0]?.now
    return now instanceof Date ? now.toISOString() : String(now)
  }

  /** The index of a tenant from its rows: each repo in the order of its name. */
  async index(tenant: Tenant): Promise<KbIndex> {
    return (await this.#read(tenant)).index
  }

  async #read(tenant: Tenant) {
    const db = tenantDb(this.#o.db, tenant.id)
    const { rows } = await db.query<RepoRow>(
      'select repo, repo_id, project, commit_sha, built from tenant_repos order by repo',
    )
    const mounts: Mounts = new Map()
    const projects: IndexProject[] = []
    const pages: IndexPage[] = []
    for (const row of rows) {
      const { built } = row
      const project =
        built?.project ?? emptyProject({ repo: row.repo, project: row.project }, NOT_READ).project
      projects.push(project)
      if (!built) continue
      pages.push(...built.pages)
      addMounts(mounts, row, built)
    }
    const index: KbIndex = {
      version: 1,
      name: tenant.account,
      url: null,
      changed: changedOf(pages),
      projects,
      pages,
    }
    return { index, mounts }
  }

  /** The pages of a tenant for its IndexSource: the index and the HTML from the database. */
  pagesOf(tenant: Tenant): PageStore {
    let mounts: Mounts = new Map()
    const db = tenantDb(this.#o.db, tenant.id)
    return {
      index: async () => {
        const read = await this.#read(tenant)
        mounts = read.mounts
        return read.index
      },
      html: async id => {
        const { rows } = await db.query<{ html: string }>('select html from pages where key = $1', [
          id,
        ])
        return rows[0]?.html ?? null
      },
      file: async path => {
        for (let i = path.length - 1; i >= 1; i--) {
          const mount = mounts.get(path.slice(0, i).join('/'))
          if (mount) return this.#file(tenant, mount, posix.join(mount.folder, ...path.slice(i)))
        }
        return null
      },
    }
  }

  /** A file of a repo at the commit of its index, from GitHub, with a cache. */
  async #file(
    tenant: Tenant,
    mount: { repo: string; repoId: number; commit: string },
    path: string,
  ): Promise<Uint8Array | null> {
    const key = `${mount.repoId}@${mount.commit}/${path}`
    if (this.#files.has(key)) {
      const cached = this.#files.get(key) ?? null
      this.#files.delete(key)
      this.#files.set(key, cached)
      return cached
    }
    const bytes = await this.#contents(tenant, mount, path)
    if (bytes === undefined) return null
    if (!bytes || bytes.length <= MAX_CACHED_FILE) this.#keepFile(key, bytes)
    return bytes
  }

  /** Asks GitHub for a file: null when there is none, and undefined when GitHub did not answer. */
  async #contents(
    tenant: Tenant,
    mount: { repo: string; commit: string },
    path: string,
  ): Promise<Uint8Array | null | undefined> {
    const { app, store, onError } = this.#o
    if (!app) return undefined
    // The install can change: the tenant row has the install of today.
    const now = await store.byId(tenant.id)
    if (!now?.installationId) return undefined
    try {
      return await app.contents(now.installationId, mount.repo, path, mount.commit)
    } catch (error) {
      // The route answers 404, and the next request asks GitHub again.
      if (!(error instanceof GitHubError && error.status < 500)) onError(error)
      return undefined
    }
  }

  #keepFile(key: string, bytes: Uint8Array | null): void {
    this.#files.set(key, bytes)
    while (this.#files.size > (this.#o.cacheSize ?? 300)) {
      const oldest = this.#files.keys().next().value
      if (oldest === undefined) break
      this.#files.delete(oldest)
    }
  }
}
