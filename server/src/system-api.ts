// The routes of the operator, each with a bearer token: the jobs of Vercel Cron (ADR-0007), and
// the seed of the load test and of the smoke test on a deploy (load.ts, NFR-6).
import { fileURLToPath } from 'node:url'
import type { Hono } from 'hono'
import type { Db } from './db.ts'
import { fail, hasSecret } from './http.ts'
import { isObject } from './jsonapi.ts'
import { SEED_PREFIX, fixtureRepo, removeSeed, seed } from './load.ts'
import type { SeedOptions, SeededTenant } from './load.ts'

/** The fixture folder of the seed routes, when KB_LOAD_FIXTURES is not set. */
const LOAD_FIXTURES = fileURLToPath(new URL('../test/fixtures', import.meta.url))

/** `/api/cron/:job`: each job ends before the answer. */
export function cronRoutes(
  app: Hono,
  secret: string,
  jobs: ReadonlyMap<string, () => Promise<unknown>>,
): void {
  app.get('/api/cron/:job', async c => {
    if (!hasSecret(c, secret)) return fail(c, 401, 'Not authorized')
    const job = jobs.get(c.req.param('job'))
    if (!job) return fail(c, 404, 'Not found')
    await job()
    c.header('cache-control', 'no-store')
    return c.json({ status: 'done' })
  })
}

export interface LoadRoutesOptions {
  db: Db
  secret: string
  /** `KB_LOAD_FIXTURES`, or null for the fixtures of the tests. */
  fixtures: string | null
  /** Forgets the context of a tenant that the seed made again. */
  forget: (slug: string) => void
}

const isLogins = (value: unknown): value is string[] | undefined =>
  value === undefined || (Array.isArray(value) && value.every(l => typeof l === 'string'))

/** The options of a seed from the body of a request, or the text of what is wrong. */
function seedOf(
  body: Record<string, unknown>,
  prefix: string,
): Omit<SeedOptions, 'files'> | string {
  const { tenants, logins } = body
  const people = body['people'] ?? 10
  if (typeof tenants !== 'number' || typeof people !== 'number')
    return 'tenants and people are numbers.'
  if (!isLogins(logins)) return 'logins is a list of logins.'
  return { prefix, tenants, people, ...(logins && { logins }) }
}

/**
 * `/api/load/seed` and `/api/load/remove`. A deploy has no way to the database from outside, so
 * the seed runs here.
 */
export function loadRoutes(app: Hono, { db, secret, fixtures, forget }: LoadRoutesOptions): void {
  app.post('/api/load/:action', async c => {
    if (!hasSecret(c, secret)) return fail(c, 401, 'Not authorized')
    const action = c.req.param('action')
    if (action !== 'seed' && action !== 'remove') return fail(c, 404, 'Not found')
    const given: unknown = await c.req.json().catch(() => null)
    const body = isObject(given) ? given : {}
    const prefix = body['prefix']
    if (typeof prefix !== 'string' || !SEED_PREFIX.test(prefix))
      return fail(c, 400, 'The prefix is 1 to 20 lower-case letters and digits.')
    c.header('cache-control', 'no-store')
    if (action === 'remove') return c.json({ removed: await removeSeed(db, prefix) })
    const options = seedOf(body, prefix)
    if (typeof options === 'string') return fail(c, 400, options)
    const files = await fixtureRepo(fixtures ?? LOAD_FIXTURES)
    const { tenants, pages } = await seed(db, { ...options, files })
    for (const tenant of tenants) forget(tenant.slug)
    return c.json({ ...countsOf(tenants), pages })
  })
}

const countsOf = (tenants: SeededTenant[]) => ({
  tenants: tenants.map(t => t.slug),
  people: tenants.reduce((n, t) => n + t.people.length, 0),
})
