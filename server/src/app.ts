// The server: the API, the sign-in, the Dovetail routes and the built app, on one origin
// (CONTRACT.md, "HTTP routes"). The routes of a tenant are in tenant-api.ts, and the routes of
// the operator in system-api.ts.
import type { ServerType } from '@hono/node-server'
import { createDovetailServer, dovetailRoutes } from '@dovetail-ts/server'
import type { DovetailServer } from '@dovetail-ts/server'
import type { JsonObject } from '@dovetail-ts/protocol'
import { Hono } from 'hono'
import * as Y from 'yjs'
import { Auth, Signer, isUuid } from './auth.ts'
import { dovetailBus } from './bus.ts'
import type { Bus } from './bus.ts'
import type { Config } from './config.ts'
import type { Db } from './db.ts'
import { FileLinks } from './file-links.ts'
import { mayInstall } from './flags.ts'
import { HostKeysError, hostIdentity } from './host-token.ts'
import { ConfiguredIndex, Host, Settings } from './host.ts'
import { answer, fail } from './http.ts'
import type { IndexSource } from './index-source.ts'
import { Jobs, startTimers } from './jobs.ts'
import { isObject, userResource } from './jsonapi.ts'
import { Listener } from './listener.ts'
import type { Listening } from './listener.ts'
import { LiveryResolver, LiveryStore } from './livery.ts'
import { observeRoute } from './observe.ts'
import type { RoleSource } from './org-roles.ts'
import type { Publisher } from './publish.ts'
import { Repos } from './repos.ts'
import { serveApp } from './static.ts'
import { SqlNotificationStore } from './stores.ts'
import { cronRoutes, loadRoutes } from './system-api.ts'
import { metaOf, tenancyOf } from './tenancy.ts'
import type { Tenancy } from './tenancy.ts'
import { tenantApi } from './tenant-api.ts'
import type { TenantOf } from './tenant-request.ts'
import { splitRoom } from './tenant-hub.ts'
import type { TenantHub } from './tenant-hub.ts'
import type { TenantIndexer } from './tenant-index.ts'
import type { KbUser } from './types.ts'
import { GitHubWebhook } from './webhook.ts'

export type { Listening } from './listener.ts'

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
   * The roles of the configured tenant. Default: Benchdog with KB_ROLES_URL, else the teams of the
   * GitHub org (ADR-0010), with the GitHub App; null with no app. A dev run and the tests give fixed roles.
   */
  roles?: RoleSource | null
  /**
   * False: a publish never uses a token of the GitHub App, only GITHUB_TOKEN. A dev run gives
   * false, so it cannot open a real pull request by mistake. Default: true.
   */
  appPublish?: boolean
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

/** The first path segments of the server: a path under them that has no route answers 404. */
const PREFIXES = ['/api/', '/auth/', '/dovetail/']
/** The links of the app from before the tenants (`/`, `/p/…`, `/comments`, `/notes…`). */
const LEGACY = /^\/(?:p\/.+|comments|notes(?:\/.*)?)?$/

/** The presence shows the name of the signed-in user, not a name that the client sends. */
export function presenceOf(user: KbUser | null, state: JsonObject): JsonObject | false {
  if (!user) return false
  const given = state['user']
  if (!isObject(given)) return state
  const { id, name, login, avatarUrl } = user
  return { ...state, user: { ...given, id, name, login, avatarUrl } }
}

/** Only a note and a file have a doc: `body` in `<org>/doc:…` and `<org>/file:…`. It takes Yjs. */
export function isDocUpdate(update: Uint8Array, room: string, doc: string): boolean {
  const inner = splitRoom(room)?.inner ?? ''
  if (!/^(?:doc|file):/.test(inner) || doc !== 'body') return false
  try {
    Y.decodeUpdate(update)
    return true
  } catch {
    return false
  }
}

function dovetailOf(db: Db, auth: Auth, hub: TenantHub, { bus, onError }: Host) {
  return createDovetailServer<KbUser>({
    authenticate: token => auth.authenticate(token),
    authorize: (user, room, action) => hub.authorize(user, room, action),
    authorizeAwareness: (user, _room, state) => presenceOf(user, state),
    handleWrite: write => hub.handleWrite(write),
    docs: hub.docs(),
    notifications: new SqlNotificationStore(db),
    // The rooms work over each instance: the feed, the doc updates and the awareness go on the
    // bus (ADR-0007). A client that connects again to another instance loads its rooms again.
    ...(bus ? { bus: dovetailBus(bus) } : {}),
    mergeUpdates: updates => Y.mergeUpdates(updates),
    validateUpdate: (update, { room, doc }) => isDocUpdate(update, room, doc),
    onError,
  })
}

/** The parts of the server that the routes use. */
interface Parts {
  options: KbOptions
  host: Host
  index: ConfiguredIndex
  settings: Settings
  users: Repos
  tenancy: Tenancy
  auth: Auth
  dovetail: DovetailServer<KbUser>
  jobs: Jobs
  meta: ReturnType<typeof metaOf>
}

/** The routes of the server, in the order in which they match. */
function appOf(parts: Parts): Hono {
  const { auth, dovetail } = parts
  const { onError } = parts.host
  const app = new Hono()
  app.onError((error, c) => {
    onError(error)
    if (error instanceof HostKeysError)
      return fail(c, 503, 'The server cannot check the sign-in. Try again soon.')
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
  userRoutes(app, parts)
  app.route('/api/github', webhookOf(parts).routes())
  operatorRoutes(app, parts)
  tenantRoutes(app, parts)
  app.all('/api/*', c => fail(c, 404, 'Not found'))
  app.route('/auth', auth.routes())
  app.use('/dovetail/notifications/*', auth.hostToDovetail())
  app.route('/dovetail', dovetailRoutes(dovetail))
  pagesOfApp(app, parts.options.config)
  return app
}

function userRoutes(app: Hono, { auth, meta }: Parts): void {
  app.get('/api/me', async c => {
    const user = await auth.user(c)
    if (!user) return fail(c, 401, 'Sign in first')
    return answer(c, { data: userResource(user), meta: await meta(user) })
  })

  app.get('/api/token', async c => {
    const user = await auth.signedIn(c)
    if (!user) return fail(c, 401, 'Sign in first')
    c.header('cache-control', 'no-store')
    return c.json(auth.token(user))
  })
}

/**
 * The webhook of the Lumberyard GitHub App: the installs make and change the tenants. The reads
 * of the repos continue after the answer.
 */
function webhookOf({ options, host, settings, users, tenancy }: Parts): GitHubWebhook {
  const { store, hub, indexer } = tenancy
  return new GitHubWebhook({
    secret: options.config.githubAppWebhookSecret,
    store,
    hub,
    users,
    indexer: indexer && {
      refresh: (tenant, repoIds) => {
        const read = indexer.refresh(tenant, repoIds)
        host.background(read)
        return read
      },
    },
    mayInstall: account => mayInstall(settings.flagSet, account),
    log: host.log,
    onError: host.onError,
  })
}

/** The cron routes with CRON_SECRET, and the seed routes with KB_LOAD_SECRET. */
function operatorRoutes(app: Hono, { options, jobs, tenancy }: Parts): void {
  const { config, db } = options
  if (config.cronSecret)
    cronRoutes(
      app,
      config.cronSecret,
      new Map([
        ['pulls', jobs.checkPulls],
        ['index', jobs.readIndexes],
        ['purge', jobs.purge],
      ]),
    )
  if (config.loadSecret)
    loadRoutes(app, {
      db,
      secret: config.loadSecret,
      fixtures: config.loadFixtures,
      forget: slug => tenancy.hub.forget(slug),
    })
}

/** The routes of one tenant, at /api/orgs/<org>/ and, for the configured tenant, at /api/. */
function tenantRoutes(app: Hono, { options, host, index, settings, tenancy, auth }: Parts): void {
  const { config, db } = options
  const { hub, store, databases } = tenancy
  // The livery is a setting of the tenant: it stays in the shared database, as its repos do.
  const liveryStore = new LiveryStore(db)
  const liveries = new LiveryResolver(db, liveryStore)
  const fileLinks = new FileLinks(new Signer(config.secret))
  const api = (tenantOf: TenantOf) =>
    tenantApi(
      {
        auth,
        config,
        fileLinks,
        store,
        databases,
        liveryStore,
        liveries,
        flagSet: () => settings.flagSet,
        ensureIndex: index.ensure,
        changed: slug => {
          hub.forget(slug)
          host.tell({ kind: 'tenant', slug })
        },
        background: host.background,
        log: host.log,
        onError: host.onError,
      },
      tenantOf,
    )
  app.route(
    '/api/orgs/:org',
    api(async c => hub.get(c.req.param('org') ?? '')),
  )
  app.route(
    '/api',
    api(async () => hub.get(config.tenant)),
  )
}

/** The built app, and the links of the app from before the tenants. */
function pagesOfApp(app: Hono, config: Config): void {
  app.all('*', async c => {
    const { pathname, search } = new URL(c.req.url)
    if (PREFIXES.some(prefix => pathname.startsWith(prefix))) return fail(c, 404, 'Not found')
    // Each route of the app starts with the org: a link of today goes to the configured tenant.
    if (c.req.method === 'GET' && LEGACY.test(pathname))
      return c.redirect(`/${config.tenant}${pathname === '/' ? '' : pathname}${search}`, 302)
    return (await serveApp(config.appDist, c.req.raw)) ?? fail(c, 404, 'Not found')
  })
}

/** Makes each part of the server, in the order in which they need each other. */
async function partsOf(options: KbOptions, host: Host) {
  const { config, db } = options
  const index = new ConfiguredIndex(options, host.onError)
  await index.ensure()
  const settings = new Settings(config)
  await settings.load()
  const tenancy = await tenancyOf(options, host, index.source, settings)
  const home = await tenancy.hub.configured()
  const meta = metaOf(config, tenancy, home)
  // The users are global: one person can be in many tenants.
  const users = new Repos(db)
  const auth = new Auth({
    signer: new Signer(config.secret),
    repos: users,
    meta,
    publicUrl: config.publicUrl,
    github: config.github,
    devLogin: config.devLogin,
    apiTokens: config.apiTokens,
    host: config.hostIssuer === null ? null : hostIdentity(config.hostIssuer),
    onSignIn: (user, token) => tenancy.memberships.signIn(user, token),
    onError: host.onError,
    fetch: options.fetch,
  })
  const dovetail = dovetailOf(db, auth, tenancy.hub, host)
  tenancy.hub.attach(dovetail)
  const jobs = new Jobs({ db, host, index: index.source, settings, tenancy })
  return { options, host, index, settings, users, tenancy, auth, dovetail, jobs, meta, home }
}

export async function createKb(options: KbOptions): Promise<Kb> {
  const { config } = options
  const host = new Host(options)
  const parts = await partsOf(options, host)
  const { tenancy, home, jobs, auth, dovetail } = parts
  const { hub, indexer, databases } = tenancy
  const unsubscribe = host.bus?.subscribe(jobs.receive)
  const app = appOf(parts)
  const listener = new Listener(app, dovetail)
  const stopTimers = startTimers(config, jobs, databases, host)
  if (config.purgeSeconds > 0) await jobs.purge()
  // The index can have changed while the server was stopped.
  await home.reanchor.run()
  // A repo that the indexer did not read (a stop in the middle of a read) is read now.
  if (indexer) void indexer.catchUp()

  return {
    app,
    dovetail,
    tenants: hub,
    indexer,
    repos: home.repos,
    index: parts.index.source,
    publisher: home.publisher,
    auth,
    reload: jobs.reload,
    httpServer: () => listener.server(),
    listen: (port = config.port, address = config.host) => listener.listen(port, address),
    instance: host.instance,
    async close() {
      unsubscribe?.()
      stopTimers()
      dovetail.close()
      await listener.close()
      for (const context of await hub.loaded()) await context.publisher.settled()
      await databases.close()
    },
  }
}
