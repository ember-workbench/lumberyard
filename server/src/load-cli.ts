// `pnpm load <command>`: the load test of NFR-6 and the test tenants of the smoke test on a deploy
// (WI-5). See "The load test" in ../README.md.
//
//   pnpm load seed [--origin <url>] [--prefix load] [--tenants 50] [--people 10] [--logins ana,bo]
//   pnpm load run --origin <url> [--prefix load] [--tenants 50] [--people 10]
//                 [--every 10] [--for 600] [--ramp 30] [--p95 200] [--out result.json]
//   pnpm load sessions --prefix smoke --logins ana,bo --out sessions.json
//   pnpm load remove [--origin <url>] [--prefix load]
//
// `seed` and `remove` need DATABASE_URL, or `--origin` and KB_LOAD_SECRET: then the server of the
// deploy seeds its own database. `run` and `sessions` need KB_SECRET: the secret of the deploy,
// which signs the session cookies.
import { writeFile } from 'node:fs/promises'
import { Agent, type AgentOptions } from 'node:https'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { openDb } from './db.ts'
import {
  SEED_USER,
  fixtureRepo,
  percentile,
  removeSeed,
  runLoad,
  seed,
  seedLogins,
  seedSlug,
  sessionCookie,
  summaryOf,
} from './load.ts'
import type { LoadResult } from './load.ts'

/** The page of each room of the load test and of the smoke test. */
export const LOAD_PAGE = 'millwork/prd/2026-11-20-codegen'
const FIXTURES = fileURLToPath(new URL('../test/fixtures', import.meta.url))

/**
 * Behind a proxy (HTTPS_PROXY), the WebSockets of the clients go through it too. The agent of
 * Node 22.21 and later reads the proxy of the environment (`proxyEnv`). For the `fetch` calls,
 * also set NODE_USE_ENV_PROXY=1.
 */
const proxied = (origin: string) =>
  origin.startsWith('https:') && Boolean(process.env['HTTPS_PROXY'] ?? process.env['https_proxy'])
const proxyAgent = () => new Agent({ proxyEnv: process.env } as AgentOptions)

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    prefix: { type: 'string', default: 'load' },
    tenants: { type: 'string', default: '50' },
    people: { type: 'string', default: '10' },
    logins: { type: 'string' },
    origin: { type: 'string' },
    every: { type: 'string', default: '10' },
    for: { type: 'string', default: '600' },
    ramp: { type: 'string', default: '30' },
    p95: { type: 'string', default: '200' },
    out: { type: 'string' },
  },
})

const prefix = values.prefix
const tenants = Number(values.tenants)
const logins = values.logins?.split(',').map(login => login.trim())

function need(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Set ${name}.`)
  return value
}

/** The id of each person of a seed, as `seed` makes them. */
const peopleOf = (slug: string): string[] =>
  (logins ?? seedLogins(slug, Number(values.people))).map(login => `${SEED_USER}${slug}.${login}`)

/** What a seed makes: for `seed`, or for the body of the seed route. */
const seedOptions = () => ({
  prefix,
  tenants,
  people: Number(values.people),
  ...(logins && { logins }),
})

/** `seed` and `remove` on a deploy: its seed routes, with the bearer token KB_LOAD_SECRET. */
async function onDeploy(origin: string, command: 'seed' | 'remove'): Promise<void> {
  const response = await fetch(`${origin.replace(/\/$/, '')}/api/load/${command}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${need('KB_LOAD_SECRET')}`,
    },
    body: JSON.stringify(command === 'remove' ? { prefix } : seedOptions()),
  })
  const answer = await response.text()
  if (!response.ok) throw new Error(`POST /api/load/${command}: ${response.status} ${answer}`)
  console.log(answer)
}

/** `seed` and `remove` on the database of DATABASE_URL. */
async function onDatabase(command: 'seed' | 'remove'): Promise<void> {
  const db = await openDb({ databaseUrl: need('DATABASE_URL'), dataDir: null })
  try {
    if (command === 'remove') {
      console.log(`Removed ${await removeSeed(db, prefix)} tenant(s) of the prefix ${prefix}.`)
      return
    }
    const made = await seed(db, { ...seedOptions(), files: await fixtureRepo(FIXTURES) })
    const people = made.tenants.reduce((n, t) => n + t.people.length, 0)
    console.log(
      `Seeded ${made.tenants.length} tenant(s) (${made.tenants[0]?.slug} to ${made.tenants.at(-1)?.slug}), ${people} people, ${made.pages.length} page(s) each.`,
    )
  } finally {
    await db.close()
  }
}

/** Writes the session cookies of the smoke test, by login. The file is a secret for one hour. */
async function writeSessions(): Promise<void> {
  const secret = need('KB_SECRET')
  if (!logins || !values.out) throw new Error('Give --logins and --out.')
  const slug = seedSlug(prefix, 1)
  const sessions = Object.fromEntries(
    logins.map(login => [login, sessionCookie(secret, `${SEED_USER}${slug}.${login}`)]),
  )
  await writeFile(values.out, JSON.stringify({ org: slug, sessions }, null, 2), { mode: 0o600 })
  console.log(`Wrote the sessions of ${logins.join(', ')} in ${slug} to ${values.out}.`)
}

/** Runs the clients on a deploy, and shows the result. True when the test passed. */
async function runClients(): Promise<boolean> {
  const secret = need('KB_SECRET')
  if (!values.origin) throw new Error('Give --origin.')
  const forMs = Number(values.for) * 1000
  const slugs = Array.from({ length: tenants }, (_, i) => seedSlug(prefix, i + 1))
  const cookieOf = (id: string) => sessionCookie(secret, id, forMs + 3600_000)
  const result = await runLoad({
    origin: values.origin,
    clients: slugs.flatMap(slug => peopleOf(slug).map(id => ({ slug, cookie: cookieOf(id) }))),
    page: LOAD_PAGE,
    everyMs: Number(values.every) * 1000,
    forMs,
    rampMs: Number(values.ramp) * 1000,
    ...(proxied(values.origin) ? { agent: proxyAgent() } : {}),
    log: line => console.log(line),
  })
  const summary = summaryOf(result)
  console.log(JSON.stringify(summary, null, 2))
  if (values.out) await writeFile(values.out, JSON.stringify({ ...summary, times: result.times }))
  const passed = hasPassed(result, Number(values.p95))
  console.log(passed ? 'The load test passed.' : 'The load test failed.')
  return passed
}

const hasPassed = (result: LoadResult, p95: number) =>
  result.joined === result.clients &&
  result.acked === result.writes &&
  result.errors.length === 0 &&
  percentile(result.times, 95) <= p95

async function main(command: string | undefined): Promise<number> {
  switch (command) {
    case 'seed':
    case 'remove':
      await (values.origin ? onDeploy(values.origin, command) : onDatabase(command))
      return 0
    case 'sessions':
      await writeSessions()
      return 0
    case 'run':
      return (await runClients()) ? 0 : 1
    default:
      console.error('Usage: pnpm load seed | run | sessions | remove. See src/load-cli.ts.')
      return 1
  }
}

try {
  process.exitCode = await main(positionals[0])
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
