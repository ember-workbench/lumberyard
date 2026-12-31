// The routes of one tenant (CONTRACT.md, "HTTP routes"), at /api/orgs/<org>/ and, for the
// configured tenant, at /api/: the index and the pages, the comments and the notes, the livery,
// the files, and the storage.
import { createHash } from 'node:crypto'
import type { FlagSet } from '@benchdog-ts/core'
import { createDriveHandler } from '@inlay-ts/storage/http'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { isEditor } from './access.ts'
import { isUuid } from './auth.ts'
import type { Auth } from './auth.ts'
import type { Config } from './config.ts'
import { noteDocument, notesDocument, threadsDocument } from './documents.ts'
import { isLink } from './file-links.ts'
import type { FileLinks } from './file-links.ts'
import { flagsFor } from './flags.ts'
import { answer, fail, readLimited } from './http.ts'
import { PageError, SCRIPT_HASH } from './index-source.ts'
import { isObject } from './jsonapi.ts'
import { checkLivery, checkedRowOf, liveryResource } from './livery.ts'
import type { LiveryResolver, LiveryStore } from './livery.ts'
import { LOGO_MAX, checkLogo } from './logo-check.ts'
import { PublishError } from './publish.ts'
import { isRecord, recordOf } from './record.ts'
import { LinkError } from './team-databases.ts'
import type { TeamDatabases } from './team-databases.ts'
import { TenantRequests, baseOf, restOf } from './tenant-request.ts'
import type { TenantOf } from './tenant-request.ts'
import type { Tenant, TenantStore } from './tenants.ts'
import { THREAD_STATES } from './types.ts'
import type { KbUser, ThreadState } from './types.ts'

/** The most bytes of a JSON body of a tenant route. Each owner can send one. */
const MAX_JSON_BYTES = 1024 * 1024

export interface TenantApiOptions {
  auth: Auth
  config: Config
  fileLinks: FileLinks
  store: TenantStore
  databases: TeamDatabases
  liveryStore: LiveryStore
  liveries: LiveryResolver
  /** The flag set of now: a reload changes it. */
  flagSet: () => FlagSet
  /** Loads the configured index when it is not loaded. False: it does not load now. */
  ensureIndex: () => Promise<boolean>
  /** Tells each instance to make the context of the tenant again. */
  changed: (slug: string) => void
  /** Keeps a function alive until the work ends, after its answer. */
  background: (work: Promise<unknown>) => void
  log: (message: string) => void
  onError: (error: unknown) => void
}

/** The routes of a part of the API: they go on `api`. */
type Routes = (api: Hono, requests: TenantRequests, options: TenantApiOptions) => void

const loginOf = (user: KbUser | null) => user?.login ?? 'nobody'

/** The JSON body of a request, or null when it is not JSON. */
const bodyOf = (c: Context): Promise<unknown> => c.req.json().catch(() => null)

/** The API of one tenant. `tenantOf` finds the tenant of the request, or null (404). */
export function tenantApi(options: TenantApiOptions, tenantOf: TenantOf): Hono {
  const api = new Hono()
  const jsonLimit = bodyLimit({
    maxSize: MAX_JSON_BYTES,
    onError: c => fail(c, 413, 'Too large', 'A JSON body has 1 MB or less.'),
  })
  for (const path of ['/livery', '/storage', '/storage/database']) api.use(path, jsonLimit)
  const { auth, ensureIndex } = options
  const requests = new TenantRequests({ auth, ensureIndex, tenantOf })
  for (const routes of [
    pageRoutes,
    noteRoutes,
    liveryRoutes,
    logoRoutes,
    driveRoutes,
    storageRoutes,
  ])
    routes(api, requests, options)
  return api
}

// ---- the index, the pages and the flags ----

/** The decoded value, or null when the text is not encoded well. */
function decoded<T>(decode: () => T): T | null {
  try {
    return decode()
  } catch {
    return null
  }
}

/** The answer of a PageError. Throws each other error. */
function pageFailure(c: Context, error: unknown): Response {
  if (!(error instanceof PageError)) throw error
  const title = error.status === 404 ? 'Not found' : 'Bad gateway'
  return fail(c, error.status, title, error.message)
}

/**
 * The scripts of a page run in an origin of their own, in the frame of the app and also when a
 * person opens the page alone: they have no cookie, and no access to the app. Never add
 * `allow-same-origin`. A link that a person opens in a new tab is a normal page.
 */
const PAGE_POLICY =
  'sandbox allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox'

const pageRoutes: Routes = (api, requests, { config, fileLinks, flagSet }) => {
  api.get('/index', async c => {
    const found = await requests.who(c)
    if (found instanceof Response) return found
    c.header('cache-control', 'no-cache')
    return c.json(found.t.index.index)
  })

  api.get('/pages/*', async c => {
    const found = await requests.who(c)
    if (found instanceof Response) return found
    const rest = restOf(c, 'pages') ?? ''
    const id = decoded(() => decodeURIComponent(rest))
    if (id === null) return fail(c, 404, 'Not found')
    try {
      // The files route, relative to the URL of the page: one step up for each part of the id. It
      // also works behind a proxy that has a prefix.
      const up = '../'.repeat(rest.split('/').length)
      const link = fileLinks.part(found.t.tenant.id, id.split('/')[0] ?? '')
      const { html, sha256, base } = await found.t.index.served(id, `${up}files/${link}/`)
      // The sha256 of the file, and a part of the sha256 of what we add: a new base is a new page.
      const added = createHash('sha256')
        .update(PAGE_POLICY + SCRIPT_HASH)
        .update(base)
        .digest('hex')
      const etag = `"${sha256}-${added.slice(0, 8)}"`
      const headers = {
        etag,
        'cache-control': 'no-cache',
        'content-security-policy': PAGE_POLICY,
      }
      if (c.req.header('if-none-match') === etag) return c.body(null, 304, headers)
      return c.body(html, 200, {
        ...headers,
        'content-type': 'text/html; charset=utf-8',
      })
    } catch (error) {
      return pageFailure(c, error)
    }
  })

  // The files of a local page, for the relative URLs of the page. Its base is this route, with a
  // signed link in the path: a page has no cookie. Without the link, the reader needs the right.
  api.get('/files/*', async c => {
    const parts = decoded(() => (restOf(c, 'files') ?? '').split('/').map(decodeURIComponent))
    if (parts === null) return fail(c, 404, 'Not found')
    const [link = '', ...linked] = parts
    const hasLink = isLink(link)
    const path = hasLink ? linked : parts
    const found = await (hasLink ? requests.indexed(c) : requests.who(c))
    if (found instanceof Response) return found
    const t = 't' in found ? found.t : found
    if (hasLink && !fileLinks.opens(link, t.tenant.id, path[0] ?? ''))
      return fail(c, 404, 'Not found')
    try {
      const { bytes, type } = await t.index.file(path)
      return c.body(bytes.slice(), 200, {
        'content-type': type,
        'cache-control': 'no-cache',
        // A page file opened alone runs in its own sandbox, with no access to the app.
        'content-security-policy': 'sandbox',
        // A font or a module of a page needs it: the origin of the page is not this one.
        ...(hasLink ? { 'access-control-allow-origin': '*' } : {}),
      })
    } catch (error) {
      if (error instanceof PageError) return fail(c, 404, 'Not found')
      throw error
    }
  })

  api.get('/flags', async c => {
    const found = await requests.who(c)
    if (found instanceof Response) return found
    c.header('cache-control', 'no-store')
    return c.json({
      ...flagsFor(flagSet(), found.user, isEditor(found.user, found.grant)),
      // A setting of the server, and not of a flag set: without the drive there is no route.
      'lumberyard.files': config.drive,
    })
  })
}

// ---- the comments and the notes ----

const isThreadState = (value: string): value is ThreadState =>
  (THREAD_STATES as readonly string[]).includes(value)

const noteRoutes: Routes = (api, requests, { auth, background }) => {
  api.get('/threads', async c => {
    const found = await requests.reader(c)
    if (found instanceof Response) return found
    const { repos } = found.t
    const page = c.req.query('page') || undefined
    const state = c.req.query('state') || undefined
    if (state !== undefined && !isThreadState(state))
      return fail(c, 400, 'Bad request', `state must be one of ${THREAD_STATES.join(', ')}.`)
    const threads = await repos.threads({ page, state })
    const comments = await repos.commentsOf(threads.map(t => t.id))
    // A thread with no comment is not shown (CONTRACT.md, "comment-thread").
    const commented = new Set(comments.map(comment => comment.threadId))
    const shown = threads.filter(t => commented.has(t.id))
    return answer(c, await threadsDocument(repos, shown, comments))
  })

  api.get('/documents', async c => {
    const found = await requests.reader(c)
    if (found instanceof Response) return found
    const { repos } = found.t
    return answer(c, await notesDocument(repos, await repos.documents()))
  })

  api.get('/documents/:id', async c => {
    const found = await requests.reader(c)
    if (found instanceof Response) return found
    const { repos, publisher } = found.t
    const id = c.req.param('id')
    let note = isUuid(id) ? await repos.document(id) : null
    if (!note) return fail(c, 404, 'Not found')
    if (note.publish.state === 'open') {
      await publisher.checkPulls([id])
      note = (await repos.document(id)) ?? note
    }
    return answer(c, await noteDocument(repos, note))
  })

  api.post('/documents/:id/publish', async c => {
    const t = await requests.tenant(c)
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
      return answer(c, await noteDocument(t.repos, note), 202)
    } catch (error) {
      if (error instanceof PublishError)
        return fail(c, error.status, 'Cannot publish', error.message)
      throw error
    }
  })
}

// ---- the livery ----

/** The effective livery of the team (PRD Re-skin and Team Livery, FR-15): for each reader. */
async function liveryAnswer(c: Context, tenant: Tenant, liveries: LiveryResolver) {
  const livery = await liveries.effective(tenant)
  c.header('cache-control', 'no-cache')
  return answer(c, { data: liveryResource(tenant.slug, livery, baseOf(c)) })
}

const liveryRoutes: Routes = (api, requests, { liveryStore, liveries, log }) => {
  api.get('/livery', async c => {
    const found = await requests.who(c)
    if (found instanceof Response) return found
    return liveryAnswer(c, found.t.tenant, liveries)
  })

  // Saves the team livery (FR-10, FR-12, FR-13). Owners only. The same body gives the same row.
  api.put('/livery', async c => {
    const found = await requests.owner(c, 'the livery')
    if (found instanceof Response) return found
    const body = await bodyOf(c)
    const data = isObject(body) ? body['data'] : null
    const checked = checkLivery(isObject(data) ? data['attributes'] : null)
    if (Array.isArray(checked)) return answer(c, { errors: checked }, 422)
    const { tenant } = found.t
    await liveryStore.save(tenant.id, checked, found.user?.id ?? '')
    log(`The livery of ${tenant.slug} changed, by ${loginOf(found.user)}.`)
    return liveryAnswer(c, tenant, liveries)
  })

  // Deletes the team livery and its logo: the repo livery or the default comes back (FR-12).
  api.delete('/livery', async c => {
    const found = await requests.owner(c, 'the livery')
    if (found instanceof Response) return found
    const { tenant } = found.t
    await liveryStore.delete(tenant.id)
    log(`The team livery of ${tenant.slug} is deleted, by ${loginOf(found.user)}.`)
    return liveryAnswer(c, tenant, liveries)
  })
}

const LOGO_TITLES = { 413: 'Too large', 415: 'Not a PNG or an SVG', 422: 'Not safe' } as const

const logoRoutes: Routes = (api, requests, { liveryStore, liveries, log }) => {
  // Uploads or replaces the logo (FR-14, NFR-5). Owners only. The body is the file. The server
  // makes the name of the file: the SHA-256 of its bytes.
  api.put('/livery/logo', async c => {
    const found = await requests.owner(c, 'the livery')
    if (found instanceof Response) return found
    const bytes = await readLimited(c.req.raw, LOGO_MAX)
    if (!bytes) return fail(c, 413, 'Too large', 'Use a file of 256 KB or less.')
    const checked = checkLogo(bytes, c.req.header('content-type') ?? '')
    if (!checked.ok) return fail(c, checked.status, LOGO_TITLES[checked.status], checked.detail)
    const { tenant } = found.t
    const hash = createHash('sha256').update(bytes).digest('hex')
    // A new team row gets checked values only.
    const row = checkedRowOf(await liveries.effective(tenant), tenant)
    const logo = { bytes, type: checked.type, hash }
    await liveryStore.saveLogo(tenant.id, logo, row, found.user?.id ?? '')
    log(`The logo of ${tenant.slug} changed, by ${loginOf(found.user)}.`)
    return liveryAnswer(c, tenant, liveries)
  })

  api.delete('/livery/logo', async c => {
    const found = await requests.owner(c, 'the livery')
    if (found instanceof Response) return found
    const { tenant } = found.t
    await liveryStore.deleteLogo(tenant.id)
    log(`The logo of ${tenant.slug} is deleted, by ${loginOf(found.user)}.`)
    return liveryAnswer(c, tenant, liveries)
  })

  // The logo, for each reader (NFR-5, NFR-6). The hash is in the URL, so the file at a URL never
  // changes. The CSP stops a script in a file that a browser opens alone.
  api.get('/livery/logo/:hash', async c => {
    const found = await requests.who(c)
    if (found instanceof Response) return found
    const hash = c.req.param('hash')
    const isHash = /^[0-9a-f]{64}$/.test(hash)
    const logo = isHash ? await liveryStore.logo(found.t.tenant.id, hash) : null
    if (!logo) return fail(c, 404, 'Not found')
    return c.body(logo.bytes.slice(), 200, {
      'content-type': logo.type,
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'x-content-type-options': 'nosniff',
      // Private: the logo of a private team must not go into a shared cache.
      'cache-control': 'private, max-age=31536000, immutable',
    })
  })
}

// ---- the files (ADR-0011) ----

const driveRoutes: Routes = (api, requests, { config, onError }) => {
  if (!config.drive) return
  api.all('/drive/*', c =>
    createDriveHandler({
      basePath: `${baseOf(c)}/drive`,
      drive: async (_request, access) => {
        const found = await requests.insider(c, access)
        if (found instanceof Response) return found
        return found.t.drive?.files ?? fail(c, 404, 'Not found')
      },
      onError,
    })(c.req.raw),
  )
}

// ---- the storage (ADR-0008, PRD Storage and Hosting Modes) ----

/** The problem of the provider of a link, or null: only `url` and `hosted` are there now. */
function providerProblem(provider: unknown): string | null {
  if (provider === 'neon' || provider === 'supabase')
    return 'The Neon and Supabase logins come later. Give a URL.'
  return provider === 'url' || provider === 'hosted' ? null : 'provider is url or hosted.'
}

const storageRoutes: Routes = (api, requests, options) => {
  const { config, store, databases, changed, log } = options

  // The record setting of the tenant (FR-2). Owners only.
  api.patch('/storage', async c => {
    const found = await requests.owner(c, 'the storage')
    if (found instanceof Response) return found
    if (config.record !== null)
      return fail(c, 409, 'Conflict', 'KB_RECORD sets the record setting of this deploy.')
    const body = await bodyOf(c)
    const record = isObject(body) ? body['record'] : null
    if (!isRecord(record)) return fail(c, 422, 'Not valid', 'record is postgres or claude.')
    const { tenant } = found.t
    await store.setRecord(tenant.id, record)
    changed(tenant.slug)
    log(`The record setting of ${tenant.slug} is ${record}, by ${loginOf(found.user)}.`)
    return c.json({ org: tenant.slug, record })
  })

  // The storage of the tenant: its record setting and its team database.
  api.get('/storage', async c => {
    const found = await requests.owner(c, 'the storage')
    if (found instanceof Response) return found
    const { tenant } = found.t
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
    const found = await requests.owner(c, 'the storage')
    if (found instanceof Response) return found
    const { tenant } = found.t
    const body = await bodyOf(c)
    const { provider, url } = isObject(body) ? body : {}
    const problem = providerProblem(provider)
    if (problem) return fail(c, 422, 'Not valid', problem)
    if (!databases.enabled)
      return fail(c, 503, 'Not available', 'Set KB_DATABASE_KEY to link a team database.')
    const refused = await (provider === 'hosted'
      ? unlink(c, options, tenant)
      : link(c, options, tenant, url))
    if (refused) return refused
    log(`The database of ${tenant.slug} moves to ${provider}, by ${loginOf(found.user)}.`)
    const state = provider === 'hosted' ? 'unlinking' : 'copying'
    return c.json({ org: tenant.slug, database: { provider, state } }, 202)
  })
}

/**
 * Moves the rows of a tenant after the answer. Each instance reads its database again: at the
 * start, at the end, and each time the work saves a new state of the move.
 */
function move(
  { changed, background, onError }: TenantApiOptions,
  slug: string,
  work: (onState: () => void) => Promise<void>,
): void {
  const onState = () => changed(slug)
  const run = async () => {
    onState()
    try {
      await work(onState)
    } finally {
      onState()
    }
  }
  background(run().catch(onError))
}

/** The answer when a check refuses the move of a database, or null. */
async function refusalOf(c: Context, check: () => Promise<void>): Promise<Response | null> {
  try {
    await check()
    return null
  } catch (error) {
    if (error instanceof LinkError) return fail(c, error.status, 'Cannot link', error.message)
    throw error
  }
}

/** Checks the team database and starts the move back. Gives an answer when the server refuses it. */
async function unlink(
  c: Context,
  options: TenantApiOptions,
  tenant: Tenant,
): Promise<Response | null> {
  const { databases } = options
  const refused = await refusalOf(c, () => databases.checkLeave(tenant.id, null))
  if (!refused) move(options, tenant.slug, onState => databases.unlink(tenant.id, onState))
  return refused
}

/** Checks the database of a URL and the old one, and starts the link. Gives an answer when the server refuses it. */
async function link(
  c: Context,
  options: TenantApiOptions,
  tenant: Tenant,
  url: unknown,
): Promise<Response | null> {
  if (typeof url !== 'string') return fail(c, 422, 'Not valid', 'url is a postgres URL.')
  if (tenant.kind === 'configured')
    return fail(c, 409, 'Cannot link', 'The configured tenant uses DATABASE_URL.')
  const { databases } = options
  const refused = await refusalOf(c, async () => {
    await databases.check(url)
    await databases.checkLeave(tenant.id, url)
  })
  if (!refused) move(options, tenant.slug, onState => databases.link(tenant, url, { onState }))
  return refused
}
