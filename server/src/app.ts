// The server: the API, the sign-in, the Dovetail routes and the built app, on one origin
// (CONTRACT.md, "HTTP routes").
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { createAdaptorServer } from '@hono/node-server'
import type { ServerType } from '@hono/node-server'
import { createDovetailServer, dovetailRoutes } from '@dovetail-ts/server'
import type { DovetailServer } from '@dovetail-ts/server'
import { fromBase64, toBase64 } from '@dovetail-ts/protocol'
import type { JsonObject } from '@dovetail-ts/protocol'
import type { FlagSet } from '@benchdog-ts/core'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { WebSocketServer } from 'ws'
import * as Y from 'yjs'
import { Access, canRead, canReadPages, isEditor } from './access.ts'
import type { Grant } from './access.ts'
import { Auth, Signer, isUuid } from './auth.ts'
import type { Config } from './config.ts'
import type { Db } from './db.ts'
import { noteDocument, notesDocument, threadsDocument } from './documents.ts'
import { flagsFor, loadFlagSet, mayInstall } from './flags.ts'
import { observeRoute } from './observe.ts'
import { SEED_PREFIX, fixtureRepo, removeSeed, seed } from './load.ts'
import { GitHub } from './github.ts'
import { IndexSource, PageError } from './index-source.ts'
import { JSON_API, apiError, isObject, userResource } from './jsonapi.ts'
import { LiveryResolver, LiveryStore, checkLivery, checkedRowOf, liveryResource } from './livery.ts'
import { LOGO_MAX, checkLogo } from './logo-check.ts'
import { loadPeople } from './people.ts'
import type { People } from './people.ts'
import { PublishError } from './publish.ts'
import type { Publisher } from './publish.ts'
import { Repos } from './repos.ts'
import { serveApp } from './static.ts'
import { SqlNotificationStore } from './stores.ts'
import { isRecord, recordOf } from './record.ts'
import { LinkError, TeamDatabases } from './team-databases.ts'
import type { RecordSetting } from './record.ts'
import { CONFIGURED_TENANT, TenantHub, splitRoom } from './tenant-hub.ts'
import type { TenantContext } from './tenant-hub.ts'
import { TenantStore } from './tenants.ts'
import { GitHubWebhook, PURGE_DAYS } from './webhook.ts'
import { GitHubApp, publishToken } from './github-app.ts'
import { orgTeamRoles } from './org-roles.ts'
import type { RoleSource } from './org-roles.ts'
import { Memberships } from './memberships.ts'
import { TenantIndexer } from './tenant-index.ts'
import { THREAD_STATES } from './types.ts'
import { PgBus, dovetailBus } from './bus.ts'
import type { Bus } from './bus.ts'
import type { KbUser, ThreadState } from './types.ts'

export interface KbOptions {
  config: Config
  db: Db
  /** The fetch of GitHub (OAuth and REST) and of a remote index. Tests give a fake. */
  fetch?: typeof fetch
  /** The base URL of the GitHub REST API. */
  githubApi?: string
  log?: (message: string) => void
  onError?: (error: unknown) => void
  /**
   * The bus between the instances (ADR-0007), open. The server sends the changes of the index
   * on it, and gets the changes of the other instances. Null: one process.
   */
  bus?: Bus | null
  /**
   * Keeps a function alive until the work ends, after its answer (`waitUntil` of Vercel). The
   * server gives it the reads of a webhook and the work of a publish. Default: none.
   */
  waitUntil?: (work: Promise<unknown>) => void
  /** Opens the pool of a team database (ADR-0008). Tests give PGlite. Default: Postgres. */
  connectTeamDatabase?: (url: string, max: number) => Db
  /**
   * The roles of the configured tenant. Default: the teams of the GitHub org (ADR-0010), with the
   * GitHub App; null with no app. A dev run and the tests give fixed roles.
   */
  roles?: RoleSource | null
  /**
   * False: a publish never uses a token of the GitHub App, only GITHUB_TOKEN. A dev run gives
   * false, so it cannot open a real pull request by mistake. Default: true.
   */
  appPublish?: boolean
}

/** The owner of a repo `owner/name`. */
const ownerOf = (repo: string): string => repo.split('/')[0] ?? repo

/** The most bytes of a JSON body of a tenant route. Each owner can send one. */
const MAX_JSON_BYTES = 1024 * 1024

/** The fixture folder of the seed routes, when KB_LOAD_FIXTURES is not set. */
const LOAD_FIXTURES = fileURLToPath(new URL('../test/fixtures', import.meta.url))

/** The shortest time between two loads of a configured index that did not load. */
const INDEX_RETRY_MS = 30_000

/** A message of the bus of Lumberyard. `from` is the instance that sent it. */
type BusNote =
  | { from: string; kind: 'index'; tenant: string }
  | { from: string; kind: 'reload' }
  // A setting of a tenant changed (its record setting): forget the cached tenant.
  | { from: string; kind: 'tenant'; slug: string }

export interface Listening {
  port: number
  url: string
}

export interface Kb {
  app: Hono
  dovetail: DovetailServer<KbUser>
  /** The tenants of the process (ADR-0001). */
  tenants: TenantHub
  /** The indexer of the installed tenants (WI-4), or null with no GitHub App. */
  indexer: TenantIndexer | null
  /** The repos, the index and the publish of the configured tenant (KB_TENANT). */
  repos: Repos
  index: IndexSource
  publisher: Publisher
  auth: Auth
  /** Loads the index, people.json and the flags again, and checks the anchors of changed pages. */
  reload(): Promise<void>
  /**
   * The HTTP server of the app, with the WebSocket of Dovetail, before it listens. The Vercel
   * Function exports it (ADR-0007).
   */
  httpServer(): ServerType
  /** Serves the app on a port (0 for a free port), with the WebSocket of Dovetail. */
  listen(port?: number, host?: string): Promise<Listening>
  /** The id of this instance on the bus. */
  instance: string
  /** Stops the timers, each connection, the HTTP server and the listener of the bus. The database and the bus stay open. */
  close(): Promise<void>
}

const PREFIXES = ['/api/', '/auth/', '/dovetail/']
/** The links of the app from before the tenants (`/`, `/p/…`, `/comments`, `/notes…`). */
const LEGACY = /^\/(?:p\/.+|comments|notes(?:\/.*)?)?$/
/** The route of the files of the local pages. */
const FILES = '/api/files/'

/** True when two secrets are the same, in a time that does not tell where they differ. */
const sameSecret = (given: string, wanted: string) => {
  const digest = (text: string) => createHash('sha256').update(text).digest()
  return timingSafeEqual(digest(given), digest(wanted))
}

/**
 * The body of a request, or null when it has more than `max` bytes. It stops at the limit while
 * it reads, so a body with no `content-length` cannot fill the memory.
 */
async function readLimited(request: Request, max: number): Promise<Uint8Array | null> {
  if (Number(request.headers.get('content-length') ?? 0) > max) return null
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of request.body ?? []) {
    size += chunk.length
    if (size > max) return null
    chunks.push(chunk)
  }
  return new Uint8Array(Buffer.concat(chunks))
}

/** The JSON:API answer of an error. */
const fail = (
  c: Context,
  status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 422 | 500 | 502 | 503,
  title: string,
  detail?: string,
) => c.json({ errors: [apiError(status, title, detail)] }, status, { 'content-type': JSON_API })

export async function createKb(options: KbOptions): Promise<Kb> {
  const { config, db } = options
  const log = options.log ?? (message => console.log(message))
  const onError = options.onError ?? (error => console.error(error))
  const bus = options.bus ?? null
  const instance = randomUUID()
  const background = (work: Promise<unknown>) => options.waitUntil?.(work)
  /** Sends a note to the other instances. An error goes to onError. */
  const tell = (note: BusNote) => {
    if (bus) background(bus.publish(note).catch(onError))
  }
  const index = new IndexSource({
    location: config.index,
    pagesRoot: config.pagesRoot,
    fetch: options.fetch,
  })
  // On Vercel each cold start loads the configured index from the site. A failed load does not
  // stop the start: the configured tenant answers 503 until its index loads (ADR-0007).
  let indexRetryAt = 0
  /** Loads the configured index when it is not loaded. It tries at most each 30 seconds. */
  async function ensureIndex(): Promise<boolean> {
    if (index.loaded) return true
    if (Date.now() < indexRetryAt) return false
    indexRetryAt = Date.now() + INDEX_RETRY_MS
    try {
      await index.load()
      return true
    } catch (error) {
      onError(error)
      return false
    }
  }
  await ensureIndex()
  let people: People = await loadPeople(config.people)
  let flagSet: FlagSet = await loadFlagSet(config.flags)

  // The users are global: one person can be in many tenants.
  const users = new Repos(db)
  const store = new TenantStore(db)
  await store.ensureConfigured(CONFIGURED_TENANT, config.tenant, config.tenant)
  const githubApp = config.githubApp
    ? new GitHubApp({ ...config.githubApp, fetch: options.fetch, api: options.githubApi })
    : null
  // ADR-0010: the roles of the configured tenant come from the teams of the GitHub org, with a
  // token of the install of the app there. With no app, nobody has a role there.
  const roles =
    options.roles !== undefined
      ? options.roles
      : githubApp
        ? orgTeamRoles({
            org: config.githubOrg,
            teamPrefix: config.teamPrefix,
            token: () => githubApp.orgToken(config.githubOrg),
            fetch: options.fetch,
            api: options.githubApi,
          })
        : null
  const access = new Access({ roles, publicComments: config.publicComments, onError })
  // A publish writes with GITHUB_TOKEN. Without it, with a token of the app for each repo.
  const publishGitHub: GitHub | null = config.githubToken
    ? new GitHub({ token: config.githubToken, fetch: options.fetch, api: options.githubApi })
    : githubApp && options.appPublish !== false
      ? new GitHub({
          token: publishToken(githubApp, [config.githubOrg, ownerOf(config.workbenchRepo)]),
          fetch: options.fetch,
          api: options.githubApi,
        })
      : null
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
      await reindex(tenant.id)
      tell({ from: instance, kind: 'index', tenant: tenant.id })
    },
  })
  const indexer = githubApp ? pages : null
  const databases = new TeamDatabases({
    db,
    key: config.databaseKey,
    connect: options.connectTeamDatabase,
    onError,
  })
  const hub = new TenantHub({
    databases,
    roleOf: (tenant, user) => memberships.role(tenant, user),
    indexFor: async tenant => {
      const source = new IndexSource({
        location: `${githubApp ? 'github' : 'db'}:${tenant.slug}`,
        store: pages.pagesOf(tenant),
      })
      await source.load()
      return source
    },
    db,
    store,
    configured: {
      slug: config.tenant,
      access,
      index,
      people: () => people,
      github: publishGitHub,
      workbenchRepo: config.workbenchRepo,
      workbenchDir: config.workbenchDir,
    },
    onError,
  })
  const home = await hub.configured()

  /** The tenants of a user, with the role in each, for `/api/me`. */
  async function tenantsOf(user: KbUser): Promise<
    {
      org: string
      name: string
      role: string | null
      kind: string
      publicComments: boolean
      record: RecordSetting
    }[]
  > {
    const configured = await access.grant(user)
    const homeTenant = (await store.byId(home.tenant.id)) ?? home.tenant
    const list = [
      {
        org: config.tenant,
        name: home.index.loaded ? home.index.index.name : config.tenant,
        role: configured.role as string | null,
        kind: 'configured',
        publicComments: configured.publicComments,
        record: recordOf(homeTenant, config),
      },
    ]
    for (const m of await store.memberships(user.id)) {
      if (m.tenant.kind === 'configured') continue
      list.push({
        org: m.tenant.slug,
        name: m.tenant.account,
        role: m.role,
        kind: 'installed',
        publicComments: false,
        record: recordOf(m.tenant, config),
      })
    }
    return list
  }
  const meta = async (user: KbUser) => ({
    editor: await access.isEditor(user),
    tenants: await tenantsOf(user),
    // The link that installs the Lumberyard GitHub App on a new account.
    install: githubApp?.installUrl ?? null,
  })

  const auth = new Auth({
    signer: new Signer(config.secret),
    repos: users,
    meta,
    publicUrl: config.publicUrl,
    github: config.github,
    devLogin: config.devLogin,
    apiTokens: config.apiTokens,
    onSignIn: (user, token) => memberships.signIn(user, token),
    onError,
    fetch: options.fetch,
  })

  const server = createDovetailServer<KbUser>({
    authenticate: token => auth.authenticate(token),
    authorize: (user, room, action) => hub.authorize(user, room, action),
    // The presence shows the name of the signed-in user, not a name that the client sends.
    authorizeAwareness: (user, _room, state): JsonObject | false => {
      if (!user) return false
      const given = state['user']
      if (!isObject(given)) return state
      return {
        ...state,
        user: {
          ...given,
          id: user.id,
          name: user.name,
          login: user.login,
          avatarUrl: user.avatarUrl,
        },
      }
    },
    handleWrite: write => hub.handleWrite(write),
    docs: hub.docs(),
    notifications: new SqlNotificationStore(db),
    // The rooms work over each instance: the feed, the doc updates and the awareness go on the
    // bus (ADR-0007). A client that connects again to another instance loads its rooms again.
    ...(bus ? { bus: dovetailBus(bus) } : {}),
    mergeUpdates: updates => Y.mergeUpdates(updates),
    // Only a note has a doc: `body` in `<org>/doc:<uuid>`. An update must be a Yjs update.
    validateUpdate: (update, context) => {
      const split = splitRoom(context.room)
      if (
        !split ||
        !split.inner.startsWith('doc:') ||
        !isUuid(split.inner.slice(4)) ||
        context.doc !== 'body'
      )
        return false
      try {
        Y.decodeUpdate(update)
        return true
      } catch {
        return false
      }
    },
    onError,
  })
  hub.attach(server)

  /** Loads the index of each loaded context of a tenant again, and checks its anchors. */
  async function reindex(tenantId: string): Promise<void> {
    for (const context of await hub.loaded()) {
      if (context.tenant.id !== tenantId) continue
      await context.index.load()
      await context.reanchor.run()
    }
  }

  /** Checks the open pull requests of the notes of each loaded context. */
  async function checkPulls(): Promise<void> {
    for (const context of await hub.loaded()) await context.publisher.checkPulls()
  }

  /** Deletes the data of a tenant that is uninstalled for PURGE_DAYS, the old deliveries, and the old large messages of the bus. */
  async function purge(): Promise<void> {
    const before = new Date(Date.now() - PURGE_DAYS * 86_400_000)
    await databases.purge(before)
    const gone = await store.purge(before)
    await store.purgeDeliveries(before)
    await PgBus.purge(db)
    if (gone.length > 0) log(`Deleted the data of ${gone.length} uninstalled tenant(s).`)
  }

  // The notes of the other instances: a tenant with a new index, a reload of the configured
  // index, or a tenant with a new setting.
  const unsubscribe = bus?.subscribe(message => {
    const note = message as Partial<BusNote>
    if (note.from === instance) return
    const work =
      note.kind === 'index' && typeof note.tenant === 'string'
        ? reindex(note.tenant)
        : note.kind === 'reload'
          ? reload()
          : note.kind === 'tenant' && typeof note.slug === 'string'
            ? Promise.resolve(hub.forget(note.slug))
            : null
    if (work) background(work.catch(onError))
  })

  async function reload(): Promise<void> {
    let changed: string[] = []
    try {
      changed = await index.load()
    } catch (error) {
      // The last index stays. The next reload tries again.
      onError(error)
    }
    people = await loadPeople(config.people)
    flagSet = await loadFlagSet(config.flags)
    if (changed.length > 0) log(`The index changed: ${changed.length} page(s).`)
    for (const context of await hub.loaded()) await context.reanchor.run()
  }

  // ---- routes ----

  const app = new Hono()
  app.onError((error, c) => {
    onError(error)
    return fail(c, 500, 'Internal error')
  })
  // The route of the request goes on its span (Benchdog Observe). With telemetry off, nothing.
  app.use('*', observeRoute())
  app.use('*', async (c, next) => {
    await next()
    c.header('x-content-type-options', 'nosniff')
    c.header('referrer-policy', 'same-origin')
  })
  app.use('/api/*', auth.sameOrigin())
  app.use('/auth/*', auth.sameOrigin())

  app.get('/api/me', async c => {
    const user = await auth.user(c)
    if (!user) return fail(c, 401, 'Sign in first')
    return c.json({ data: userResource(user), meta: await meta(user) }, 200, {
      'content-type': JSON_API,
    })
  })

  app.get('/api/token', async c => {
    const user = await auth.user(c)
    if (!user) return fail(c, 401, 'Sign in first')
    c.header('cache-control', 'no-store')
    return c.json(auth.token(user))
  })

  // The webhook of the Lumberyard GitHub App: the installs make and change the tenants. The
  // reads of the repos continue after the answer.
  const webhook = new GitHubWebhook({
    secret: config.githubAppWebhookSecret,
    store,
    hub,
    users,
    indexer: indexer && {
      refresh: (tenant, repoIds) => {
        const read = indexer.refresh(tenant, repoIds)
        background(read)
        return read
      },
    },
    mayInstall: account => mayInstall(flagSet, account),
    log,
    onError,
  })
  app.route('/api/github', webhook.routes())

  // The jobs of Vercel Cron (ADR-0007). Each job ends before the answer.
  const cronSecret = config.cronSecret
  if (cronSecret) {
    const readIndexes = async () => {
      await reload()
      tell({ from: instance, kind: 'reload' })
      if (!indexer) return
      await indexer.catchUp()
      await indexer.idle()
    }
    const jobs = new Map([
      ['pulls', checkPulls],
      ['index', readIndexes],
      ['purge', purge],
    ])
    app.get('/api/cron/:job', async c => {
      const given = c.req.header('authorization') ?? ''
      if (!sameSecret(given, `Bearer ${cronSecret}`)) return fail(c, 401, 'Not authorized')
      const job = jobs.get(c.req.param('job'))
      if (!job) return fail(c, 404, 'Not found')
      await job()
      c.header('cache-control', 'no-store')
      return c.json({ status: 'done' })
    })
  }

  // The seed of the load test and of the smoke test on a deploy (load.ts, NFR-6). Only with
  // KB_LOAD_SECRET. A deploy has no way to the database from outside, so the seed runs here.
  const loadSecret = config.loadSecret
  if (loadSecret) {
    app.post('/api/load/:action', async c => {
      const given = c.req.header('authorization') ?? ''
      if (!sameSecret(given, `Bearer ${loadSecret}`)) return fail(c, 401, 'Not authorized')
      const action = c.req.param('action')
      if (action !== 'seed' && action !== 'remove') return fail(c, 404, 'Not found')
      const body: unknown = await c.req.json().catch(() => null)
      const prefix = isObject(body) ? body['prefix'] : null
      if (!isObject(body) || typeof prefix !== 'string' || !SEED_PREFIX.test(prefix))
        return fail(c, 400, 'The prefix is 1 to 20 lower-case letters and digits.')
      c.header('cache-control', 'no-store')
      if (action === 'remove') return c.json({ removed: await removeSeed(db, prefix) })
      const tenants = body['tenants']
      const people = body['people'] ?? 10
      const logins = body['logins']
      if (typeof tenants !== 'number' || typeof people !== 'number')
        return fail(c, 400, 'tenants and people are numbers.')
      if (
        logins !== undefined &&
        !(Array.isArray(logins) && logins.every(l => typeof l === 'string'))
      )
        return fail(c, 400, 'logins is a list of logins.')
      const files = await fixtureRepo(config.loadFixtures ?? LOAD_FIXTURES)
      const made = await seed(db, {
        prefix,
        tenants,
        people,
        ...(logins && { logins: logins as string[] }),
        files,
      })
      for (const tenant of made.tenants) hub.forget(tenant.slug)
      return c.json({
        tenants: made.tenants.map(t => t.slug),
        people: made.tenants.reduce((n, t) => n + t.people.length, 0),
        pages: made.pages,
      })
    })
  }

  // The routes of one tenant, at /api/orgs/<org>/ and, for the configured tenant, at /api/.
  app.route(
    '/api/orgs/:org',
    tenantApi(async c => (await hub.get(c.req.param('org') ?? '')) ?? null),
  )
  app.route(
    '/api',
    tenantApi(async () => hub.get(config.tenant)),
  )

  app.all('/api/*', c => fail(c, 404, 'Not found'))
  app.route('/auth', auth.routes())
  app.route('/dovetail', dovetailRoutes(server))

  app.all('*', async c => {
    const path = new URL(c.req.url).pathname
    if (PREFIXES.some(prefix => path.startsWith(prefix))) return fail(c, 404, 'Not found')
    // Each route of the app starts with the org: a link of today goes to the configured tenant.
    if (c.req.method === 'GET' && LEGACY.test(path)) {
      const search = new URL(c.req.url).search
      return c.redirect(`/${config.tenant}${path === '/' ? '' : path}${search}`, 302)
    }
    return (await serveApp(config.appDist, c.req.raw)) ?? fail(c, 404, 'Not found')
  })

  // The livery is a setting of the tenant: it stays in the shared database, as its repos do.
  const liveryStore = new LiveryStore(db)
  const liveries = new LiveryResolver(db, liveryStore)

  /** The API of one tenant. `tenantOf` finds the tenant of the request, or null (404). */
  function tenantApi(tenantOf: (c: Context) => Promise<TenantContext | null>): Hono {
    const api = new Hono()
    const jsonLimit = bodyLimit({
      maxSize: MAX_JSON_BYTES,
      onError: c => fail(c, 413, 'Too large', 'A JSON body has 1 MB or less.'),
    })
    for (const path of ['/livery', '/storage', '/storage/database']) api.use(path, jsonLimit)

    /** The path of the request after `/<name>/` in the routes of the tenant. */
    const rest = (c: Context, name: string): string | null => {
      const path = new URL(c.req.url).pathname
      const at = path.indexOf(`/${name}/`, path.startsWith('/api/orgs/') ? '/api/orgs/'.length : 0)
      return at < 0 ? null : path.slice(at + name.length + 2)
    }
    /** The base of the routes of the tenant of the request: `/api/orgs/<org>` or `/api`. */
    const base = (c: Context): string => {
      const path = new URL(c.req.url).pathname
      return path.startsWith('/api/orgs/') ? `/api/orgs/${path.split('/')[3]}` : '/api'
    }

    /** The tenant and the user of a request, or the answer: 404 for no tenant (or a hidden one). */
    async function who(
      c: Context,
    ): Promise<{ t: TenantContext; user: KbUser | null; grant: Grant } | Response> {
      const t = await tenantOf(c)
      if (!t) return fail(c, 404, 'Not found')
      if (t.tenant.id === CONFIGURED_TENANT && !(await ensureIndex()))
        return fail(c, 503, 'The index is not loaded. Try again soon.')
      const user = await auth.user(c)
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
    async function reader(c: Context): Promise<{ t: TenantContext; user: KbUser } | Response> {
      const t = await tenantOf(c)
      if (!t) return fail(c, 404, 'Not found')
      const user = await auth.user(c)
      const grant = await t.grant(user)
      if (user) {
        if (!canRead(user, grant)) {
          if (!canReadPages(user, grant)) return fail(c, 404, 'Not found')
          return fail(c, 403, 'Forbidden', 'Only an editor can read the comments and the notes.')
        }
        return { t, user }
      }
      const agent = t.tenant.id === CONFIGURED_TENANT ? auth.agent(c) : null
      if (agent) return { t, user: agent }
      return canReadPages(null, grant) ? fail(c, 401, 'Sign in first') : fail(c, 404, 'Not found')
    }

    api.get('/index', async c => {
      const found = await who(c)
      if (found instanceof Response) return found
      c.header('cache-control', 'no-cache')
      return c.json(found.t.index.index)
    })

    api.get('/pages/*', async c => {
      const found = await who(c)
      if (found instanceof Response) return found
      let id: string
      try {
        id = decodeURIComponent(rest(c, 'pages') ?? '')
      } catch {
        return fail(c, 404, 'Not found')
      }
      try {
        const { html, sha256, base: pageBase } = await found.t.index.served(id, `${base(c)}/files/`)
        // The sha256 of the file, and a part of the sha256 of the base: a new base is a new page.
        const etag = `"${sha256}-${createHash('sha256').update(pageBase).digest('hex').slice(0, 8)}"`
        const headers = { etag, 'cache-control': 'no-cache' }
        if (c.req.header('if-none-match') === etag) return c.body(null, 304, headers)
        return c.body(html, 200, { ...headers, 'content-type': 'text/html; charset=utf-8' })
      } catch (error) {
        if (error instanceof PageError)
          return fail(
            c,
            error.status,
            error.status === 404 ? 'Not found' : 'Bad gateway',
            error.message,
          )
        throw error
      }
    })

    // The files of a local page, for the relative URLs of the page (its base is this route).
    api.get('/files/*', async c => {
      const found = await who(c)
      if (found instanceof Response) return found
      let path: string[]
      try {
        path = (rest(c, 'files') ?? '').split('/').map(decodeURIComponent)
      } catch {
        return fail(c, 404, 'Not found')
      }
      try {
        const { bytes, type } = await found.t.index.file(path)
        return c.body(bytes.slice(), 200, {
          'content-type': type,
          'cache-control': 'no-cache',
          // A page file opened alone runs in its own sandbox, with no access to the app.
          'content-security-policy': 'sandbox',
        })
      } catch (error) {
        if (error instanceof PageError) return fail(c, 404, 'Not found')
        throw error
      }
    })

    api.get('/threads', async c => {
      const found = await reader(c)
      if (found instanceof Response) return found
      const { repos } = found.t
      const page = c.req.query('page') || undefined
      const state = c.req.query('state') || undefined
      if (state !== undefined && !(THREAD_STATES as readonly string[]).includes(state))
        return fail(c, 400, 'Bad request', `state must be one of ${THREAD_STATES.join(', ')}.`)
      const threads = await repos.threads({ page, state: state as ThreadState | undefined })
      const comments = await repos.commentsOf(threads.map(t => t.id))
      // A thread with no comment is not shown (CONTRACT.md, "comment-thread").
      const shown = threads.filter(t => comments.some(cm => cm.threadId === t.id))
      return c.json(await threadsDocument(repos, shown, comments), 200, {
        'content-type': JSON_API,
      })
    })

    api.get('/documents', async c => {
      const found = await reader(c)
      if (found instanceof Response) return found
      const { repos } = found.t
      return c.json(await notesDocument(repos, await repos.documents()), 200, {
        'content-type': JSON_API,
      })
    })

    api.get('/documents/:id', async c => {
      const found = await reader(c)
      if (found instanceof Response) return found
      const { repos, publisher } = found.t
      const id = c.req.param('id')
      let note = isUuid(id) ? await repos.document(id) : null
      if (!note) return fail(c, 404, 'Not found')
      if (note.publish.state === 'open') {
        await publisher.checkPulls([id])
        note = (await repos.document(id)) ?? note
      }
      return c.json(await noteDocument(repos, note), 200, { 'content-type': JSON_API })
    })

    api.post('/documents/:id/publish', async c => {
      const t = await tenantOf(c)
      if (!t) return fail(c, 404, 'Not found')
      const user = await auth.user(c)
      if (!user) return fail(c, 401, 'Sign in first')
      if (!isEditor(user, await t.grant(user)))
        return fail(c, 403, 'Forbidden', 'Only an editor can publish.')
      const id = c.req.param('id')
      if (!isUuid(id)) return fail(c, 404, 'Not found')
      try {
        const note = await t.publisher.start(id, user)
        background(t.publisher.settled())
        return c.json(await noteDocument(t.repos, note), 202, { 'content-type': JSON_API })
      } catch (error) {
        if (error instanceof PublishError)
          return fail(c, error.status, 'Cannot publish', error.message)
        throw error
      }
    })

    api.get('/flags', async c => {
      const found = await who(c)
      if (found instanceof Response) return found
      c.header('cache-control', 'no-store')
      return c.json(flagsFor(flagSet, found.user, isEditor(found.user, found.grant)))
    })

    // The effective livery of the team (PRD Re-skin and Team Livery, FR-15): for each reader.
    const liveryAnswer = async (c: Context, tenant: TenantContext['tenant']) => {
      const livery = await liveries.effective(tenant)
      c.header('cache-control', 'no-cache')
      return c.json({ data: liveryResource(tenant.slug, livery, base(c)) }, 200, {
        'content-type': JSON_API,
      })
    }

    api.get('/livery', async c => {
      const found = await who(c)
      if (found instanceof Response) return found
      return liveryAnswer(c, found.t.tenant)
    })

    // Saves the team livery (FR-10, FR-12, FR-13). Owners only. The same body gives the same row.
    api.put('/livery', async c => {
      const found = await owner(c, 'the livery')
      if (found instanceof Response) return found
      const body: unknown = await c.req.json().catch(() => null)
      const data = isObject(body) ? body['data'] : null
      const checked = checkLivery(isObject(data) ? data['attributes'] : null)
      if (Array.isArray(checked))
        return c.json({ errors: checked }, 422, { 'content-type': JSON_API })
      const { tenant } = found.t
      await liveryStore.save(tenant.id, checked, found.user?.id ?? '')
      log(`The livery of ${tenant.slug} changed, by ${found.user?.login ?? 'nobody'}.`)
      return liveryAnswer(c, tenant)
    })

    // Deletes the team livery and its logo: the repo livery or the default comes back (FR-12).
    api.delete('/livery', async c => {
      const found = await owner(c, 'the livery')
      if (found instanceof Response) return found
      const { tenant } = found.t
      await liveryStore.delete(tenant.id)
      log(`The team livery of ${tenant.slug} is deleted, by ${found.user?.login ?? 'nobody'}.`)
      return liveryAnswer(c, tenant)
    })

    // Uploads or replaces the logo (FR-14, NFR-5). Owners only. The body is the file. The server
    // makes the name of the file: the SHA-256 of its bytes.
    api.put('/livery/logo', async c => {
      const found = await owner(c, 'the livery')
      if (found instanceof Response) return found
      const bytes = await readLimited(c.req.raw, LOGO_MAX)
      if (!bytes) return fail(c, 413, 'Too large', 'Use a file of 256 KB or less.')
      const checked = checkLogo(bytes, c.req.header('content-type') ?? '')
      if (!checked.ok) {
        const title = { 413: 'Too large', 415: 'Not a PNG or an SVG', 422: 'Not safe' }
        return fail(c, checked.status, title[checked.status], checked.detail)
      }
      const { tenant } = found.t
      const hash = createHash('sha256').update(bytes).digest('hex')
      // A new team row gets checked values only.
      const row = checkedRowOf(await liveries.effective(tenant), tenant)
      await liveryStore.saveLogo(
        tenant.id,
        { bytes, type: checked.type, hash },
        row,
        found.user?.id ?? '',
      )
      log(`The logo of ${tenant.slug} changed, by ${found.user?.login ?? 'nobody'}.`)
      return liveryAnswer(c, tenant)
    })

    api.delete('/livery/logo', async c => {
      const found = await owner(c, 'the livery')
      if (found instanceof Response) return found
      const { tenant } = found.t
      await liveryStore.deleteLogo(tenant.id)
      log(`The logo of ${tenant.slug} is deleted, by ${found.user?.login ?? 'nobody'}.`)
      return liveryAnswer(c, tenant)
    })

    // The logo, for each reader (NFR-5, NFR-6). The hash is in the URL, so the file at a URL never
    // changes. The CSP stops a script in a file that a browser opens alone.
    api.get('/livery/logo/:hash', async c => {
      const found = await who(c)
      if (found instanceof Response) return found
      const hash = c.req.param('hash')
      const logo = /^[0-9a-f]{64}$/.test(hash)
        ? await liveryStore.logo(found.t.tenant.id, hash)
        : null
      if (!logo) return fail(c, 404, 'Not found')
      return c.body(logo.bytes.slice(), 200, {
        'content-type': logo.type,
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'x-content-type-options': 'nosniff',
        // Private: the logo of a private team must not go into a shared cache.
        'cache-control': 'private, max-age=31536000, immutable',
      })
    })

    // The record setting of the tenant (ADR-0008, PRD Storage and Hosting Modes FR-2). Owners only.
    api.patch('/storage', async c => {
      const found = await who(c)
      if (found instanceof Response) return found
      if (found.grant.role !== 'owner')
        return fail(c, 403, 'Forbidden', 'Only an owner can change the storage.')
      if (config.record !== null)
        return fail(c, 409, 'Conflict', 'KB_RECORD sets the record setting of this deploy.')
      const body: unknown = await c.req.json().catch(() => null)
      const record = isObject(body) ? body['record'] : null
      if (!isRecord(record)) return fail(c, 422, 'Not valid', 'record is postgres or claude.')
      const tenant = found.t.tenant
      await store.setRecord(tenant.id, record)
      hub.forget(tenant.slug)
      tell({ from: instance, kind: 'tenant', slug: tenant.slug })
      log(`The record setting of ${tenant.slug} is ${record}, by ${found.user?.login ?? 'nobody'}.`)
      return c.json({ org: tenant.slug, record })
    })

    /** The tenant of an owner, or the answer: 404 for no tenant, 403 for another role. */
    async function owner(c: Context, what = 'the storage') {
      const found = await who(c)
      if (found instanceof Response) return found
      if (found.grant.role !== 'owner')
        return fail(c, 403, 'Forbidden', `Only an owner can change ${what}.`)
      return found
    }

    /** Tells each instance to make the context of the tenant again. */
    const changed = (slug: string) => {
      hub.forget(slug)
      tell({ from: instance, kind: 'tenant', slug })
    }

    // The storage of the tenant: its record setting and its team database (ADR-0008).
    api.get('/storage', async c => {
      const found = await owner(c)
      if (found instanceof Response) return found
      const tenant = found.t.tenant
      c.header('cache-control', 'no-store')
      return c.json({
        org: tenant.slug,
        record: recordOf(tenant, config),
        database: await databases.info(tenant.id),
      })
    })

    // Links a team database by URL, or moves back to the hosted database (FR-10, FR-11). The
    // move of the rows continues after the answer; GET /storage gives its state.
    api.put('/storage/database', async c => {
      const found = await owner(c)
      if (found instanceof Response) return found
      const tenant = found.t.tenant
      const body: unknown = await c.req.json().catch(() => null)
      const provider = isObject(body) ? body['provider'] : null
      const url = isObject(body) ? body['url'] : null
      if (provider === 'neon' || provider === 'supabase')
        return fail(c, 422, 'Not valid', 'The Neon and Supabase logins come later. Give a URL.')
      if (provider !== 'url' && provider !== 'hosted')
        return fail(c, 422, 'Not valid', 'provider is url or hosted.')
      if (!databases.enabled)
        return fail(c, 503, 'Not available', 'Set KB_DATABASE_KEY to link a team database.')
      const run = async (work: () => Promise<void>) => {
        changed(tenant.slug)
        try {
          await work()
        } finally {
          changed(tenant.slug)
        }
      }
      try {
        if (provider === 'hosted') {
          background(run(() => databases.unlink(tenant.id)).catch(onError))
        } else {
          if (typeof url !== 'string') return fail(c, 422, 'Not valid', 'url is a postgres URL.')
          if (tenant.kind === 'configured')
            return fail(c, 409, 'Cannot link', 'The configured tenant uses DATABASE_URL.')
          await databases.check(url)
          const moved = run(() => databases.link(tenant, url))
          background(moved.catch(onError))
        }
      } catch (error) {
        if (error instanceof LinkError) return fail(c, error.status, 'Cannot link', error.message)
        throw error
      }
      log(
        `The database of ${tenant.slug} moves to ${provider}, by ${found.user?.login ?? 'nobody'}.`,
      )
      return c.json(
        {
          org: tenant.slug,
          database: { provider, state: provider === 'hosted' ? 'unlinking' : 'copying' },
        },
        202,
      )
    })

    return api
  }

  // ---- the server and the timers ----

  const timers: NodeJS.Timeout[] = []
  const every = (seconds: number, run: () => Promise<unknown>) => {
    if (seconds <= 0) return
    const timer = setInterval(() => void run().catch(onError), seconds * 1000)
    timer.unref()
    timers.push(timer)
  }
  every(config.indexReloadSeconds, reload)
  every(config.prCheckSeconds, checkPulls)
  every(config.purgeSeconds, purge)
  every(60, () => databases.closeIdle())
  if (config.purgeSeconds > 0) await purge()
  // The index can have changed while the server was stopped.
  await home.reanchor.run()
  // A repo that the indexer did not read (a stop in the middle of a read) is read now.
  if (indexer) void indexer.catchUp()

  let http: ServerType | null = null
  const httpServer = (): ServerType => {
    if (http) return http
    wss = new WebSocketServer({ noServer: true, maxPayload: server.limits.maxMessageBytes })
    http = createAdaptorServer({ fetch: app.fetch, websocket: { server: wss as WebSocketServer } })
    return http
  }
  let wss: WebSocketServer | null = null

  return {
    app,
    dovetail: server,
    tenants: hub,
    indexer,
    repos: home.repos,
    index,
    publisher: home.publisher,
    auth,
    reload,
    httpServer,
    listen(port = config.port, host = config.host) {
      const open = httpServer()
      return new Promise<Listening>((done, failed) => {
        open.once('error', failed)
        open.listen(port, host, () => {
          const address = open.address() as AddressInfo
          const shown =
            host === '0.0.0.0' || host === '::'
              ? 'localhost'
              : host.includes(':')
                ? `[${host}]`
                : host
          done({ port: address.port, url: `http://${shown}:${address.port}` })
        })
      })
    },
    instance,
    async close() {
      unsubscribe?.()
      for (const timer of timers) clearInterval(timer)
      server.close()
      wss?.close()
      const open = http
      if (open) {
        await new Promise<void>(done => {
          open.close(() => done())
          if ('closeAllConnections' in open) open.closeAllConnections()
        })
      }
      for (const context of await hub.loaded()) await context.publisher.settled()
      await databases.close()
    },
  }
}
