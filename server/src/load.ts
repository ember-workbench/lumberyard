// The test tenants and the clients of the load test (PRD NFR-6), and of the smoke test on a
// deploy (WI-5).
//
// The seed makes tenants with no install, and people with no GitHub id. So their roles come from
// the table only, and no request goes to GitHub. Each tenant has the repo `millwork` with the
// pages of a fixture, read by the same code as a real repo. Each slug starts with the prefix, and
// `removeSeed` deletes the tenants with their data and their people.
//
// A load client signs in with a session cookie that the seed signs with `KB_SECRET`. It speaks
// the Dovetail protocol on the WebSocket: it joins the room of a page, writes a thread, then
// writes one comment each `everyMs`. The time of a write is the time from the `write` to its
// `ack`.
import { randomUUID } from 'node:crypto'
import type { Agent } from 'node:http'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { SESSION_COOKIE, Signer } from './auth.ts'
import { tenantDb } from './db.ts'
import type { Db } from './db.ts'
import { configOf, repoIndex } from './repo-index.ts'
import { rootOf, saveRepo } from './tenant-index.ts'

/** The id of each seeded person starts with this. */
export const SEED_USER = 'seed:'
/** The name of the repo of each seeded tenant. */
export const SEED_REPO = 'millwork'

/** A prefix of a seed: 1 to 20 lower-case letters and digits, with a letter first. */
export const SEED_PREFIX = /^[a-z][a-z0-9]{0,19}$/
const LOGIN = /^[a-z0-9][a-z0-9-]{0,38}$/

export interface SeedOptions {
  /** The start of each slug: `<prefix>-01`, `<prefix>-02`… Lower-case letters and digits. */
  prefix: string
  tenants: number
  /** The logins of the people of each tenant. Default `<slug>-1` to `<slug>-<people>`. */
  logins?: string[]
  /** The count of people of each tenant, when there is no `logins`. Default 10. */
  people?: number
  /** The files of the repo, by path, as in a tarball of a Skillsaw repo. */
  files: ReadonlyMap<string, Uint8Array>
}

export interface SeededPerson {
  id: string
  login: string
}

export interface SeededTenant {
  id: string
  slug: string
  /** The people of the tenant. Each one is an editor. */
  people: SeededPerson[]
}

export interface Seed {
  tenants: SeededTenant[]
  /** The ids of the pages of each tenant. */
  pages: string[]
}

function checkPrefix(prefix: string): void {
  if (!SEED_PREFIX.test(prefix))
    throw new Error('The prefix is 1 to 20 lower-case letters and digits, with a letter first.')
}

/**
 * The files of a repo from the fixture of the tests (`test/fixtures`): `docs/tree.json`, and each
 * page of `pages/millwork/<kind>/<name>/index.html` at `docs/<kind>/<name>/index.html`.
 */
export async function fixtureRepo(fixtures: string): Promise<Map<string, Uint8Array>> {
  const root = join(fixtures, 'pages', SEED_REPO)
  const files = new Map<string, Uint8Array>()
  const tree = { title: 'Millwork', groups: [], place: {} }
  files.set('docs/tree.json', new TextEncoder().encode(JSON.stringify(tree)))
  for (const kind of await readdir(root, { withFileTypes: true })) {
    if (!kind.isDirectory()) continue
    for (const page of await readdir(join(root, kind.name), { withFileTypes: true })) {
      if (!page.isDirectory()) continue
      const html = await readFile(join(root, kind.name, page.name, 'index.html')).catch(() => null)
      if (html) files.set(`docs/${kind.name}/${page.name}/index.html`, html)
    }
  }
  return files
}

/** The slug of tenant `n` (from 1) of a seed. */
export const seedSlug = (prefix: string, n: number) => `${prefix}-${String(n).padStart(2, '0')}`

/** Makes the tenants of a seed, with their people and their pages. Removes an old seed first. */
export async function seed(db: Db, options: SeedOptions): Promise<Seed> {
  checkPrefix(options.prefix)
  if (!Number.isInteger(options.tenants) || options.tenants < 1 || options.tenants > 99)
    throw new Error('Seed 1 to 99 tenants.')
  await removeSeed(db, options.prefix)
  const config = configOf(null)
  const tenants: SeededTenant[] = []
  let pages: string[] = []
  for (let n = 1; n <= options.tenants; n++) {
    const slug = seedSlug(options.prefix, n)
    const id = `${SEED_USER}${slug}`
    await db.query(
      `insert into tenants (id, slug, account, account_type, kind, public_read, state)
       values ($1, $2, $2, 'Organization', 'installed', false, 'active')`,
      [id, slug],
    )
    const logins =
      options.logins ?? Array.from({ length: options.people ?? 10 }, (_, i) => `${slug}-${i + 1}`)
    const people: SeededPerson[] = []
    for (const login of logins) {
      if (!LOGIN.test(login)) throw new Error(`The login ${login} is not a GitHub login.`)
      const person = { id: `${SEED_USER}${slug}.${login}`, login }
      await db.query('insert into users (id, login, name) values ($1, $2, $2)', [person.id, login])
      people.push(person)
    }
    const scoped = tenantDb(db, id)
    for (const person of people)
      await scoped.query("insert into memberships (user_id, role) values ($1, 'editor')", [
        person.id,
      ])
    const repoId = n
    await scoped.query(
      'insert into tenant_repos (repo, repo_id, private, project) values ($1, $2, true, $3)',
      [`${slug}/${SEED_REPO}`, repoId, SEED_REPO],
    )
    const index = repoIndex(
      { repo: `${slug}/${SEED_REPO}`, project: SEED_REPO },
      config,
      options.files,
    )
    if (index.project.problem) throw new Error(`The files of the seed: ${index.project.problem}`)
    await saveRepo(scoped, repoId, 'seed', index, rootOf(config), new Date().toISOString())
    pages = index.pages.map(page => page.id)
    tenants.push({ id, slug, people })
  }
  return { tenants, pages }
}

/** Deletes the tenants of a seed with their data, and their people. Gives the count of tenants. */
export async function removeSeed(db: Db, prefix: string): Promise<number> {
  checkPrefix(prefix)
  const like = `${SEED_USER}${prefix}-%`
  const { rows } = await db.query(
    `delete from tenants where id like $1 and kind = 'installed' and installation_id is null
     returning id`,
    [like],
  )
  await db.query('delete from notifications where user_id like $1', [like])
  await db.query('delete from users where id like $1', [like])
  return rows.length
}

/** The `Cookie` header of a session of a person, signed with `KB_SECRET`. */
export function sessionCookie(secret: string, userId: string, ttlMs = 3600_000): string {
  const value = new Signer(secret).sign('session', { u: userId, e: Date.now() + ttlMs })
  return `${SESSION_COOKIE}=${value}`
}

// ---- the load clients ----

export interface LoadClient {
  /** The slug of the tenant of the client. */
  slug: string
  /** The `Cookie` header of its session. */
  cookie: string
}

export interface LoadOptions {
  /** The origin of the server, for example `https://lumberyard.ember-workbench.dev`. */
  origin: string
  clients: LoadClient[]
  /** The page of each room. */
  page: string
  /** The time between two comments of one client. */
  everyMs: number
  /** The time of the test, after the clients join. */
  forMs: number
  /** The clients start in this time, one after the other. Default 0. */
  rampMs?: number
  /** The longest wait for an answer of the server. Default 10 seconds. */
  timeoutMs?: number
  /** The agent of the WebSockets, for example one that goes through a proxy. */
  agent?: Agent
  log?: (line: string) => void
}

export interface LoadResult {
  clients: number
  /** The clients that joined their room. */
  joined: number
  writes: number
  acked: number
  rejected: number
  /** The time of each acked write of a comment, in ms. */
  times: number[]
  /** The time of each ping to its pong, in ms: the time of the network. */
  pings: number[]
  errors: string[]
}

/** The value at a percentile (0 to 100) of a list of numbers, or NaN. */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  const at = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[at] as number
}

const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))

interface Answer {
  type: string
  ref?: string
  status?: number
  code?: string
  message?: string
}

/** One client: a WebSocket with a map from the id of a request to its answer. */
class Connection {
  readonly #ws: WebSocket
  readonly #waiting = new Map<string, (answer: Answer) => void>()
  readonly #timeoutMs: number
  #welcome: ((answer: Answer) => void) | null = null
  closed = false

  constructor(url: string, origin: string, timeoutMs: number, agent?: Agent) {
    this.#timeoutMs = timeoutMs
    this.#ws = new WebSocket(url, { headers: { origin }, ...(agent ? { agent } : {}) })
    this.#ws.on('message', data => {
      const answer = JSON.parse(String(data)) as Answer
      if (answer.type === 'welcome') this.#welcome?.(answer)
      else if (answer.ref !== undefined) this.#waiting.get(answer.ref)?.(answer)
      else if (answer.type === 'error') this.#welcome?.(answer)
    })
    this.#ws.on('close', () => {
      this.closed = true
      for (const done of this.#waiting.values()) done({ type: 'closed' })
      this.#welcome?.({ type: 'closed' })
    })
    this.#ws.on('error', () => {})
  }

  async open(): Promise<void> {
    if (this.#ws.readyState === WebSocket.OPEN) return
    await new Promise<void>((done, failed) => {
      this.#ws.once('open', () => done())
      this.#ws.once('error', failed)
    })
  }

  /** Sends `hello` and waits for `welcome`. */
  async hello(token: string): Promise<Answer> {
    const answer = this.#wait(done => (this.#welcome = done))
    this.#ws.send(JSON.stringify({ type: 'hello', versions: [1], token }))
    return answer
  }

  /** Sends a request with an id, and waits for its answer. Gives the answer and the time. */
  async request(message: Record<string, unknown> & { id: string }): Promise<[Answer, number]> {
    const start = performance.now()
    const answer = this.#wait(done => this.#waiting.set(message.id, done))
    this.#ws.send(JSON.stringify(message))
    const got = await answer
    this.#waiting.delete(message.id)
    return [got, performance.now() - start]
  }

  close(): void {
    this.#ws.close()
  }

  #wait(start: (done: (answer: Answer) => void) => void): Promise<Answer> {
    return new Promise(done => {
      const timer = setTimeout(() => done({ type: 'timeout' }), this.#timeoutMs)
      start(answer => {
        clearTimeout(timer)
        done(answer)
      })
    })
  }
}

/**
 * Runs the clients: each one joins the room of the page in its tenant, writes a thread, then
 * writes a comment each `everyMs` for `forMs`. Gives the times of the writes.
 */
export async function runLoad(options: LoadOptions): Promise<LoadResult> {
  const log = options.log ?? (() => {})
  const timeoutMs = options.timeoutMs ?? 10_000
  const origin = options.origin.replace(/\/$/, '')
  const wsUrl = `${origin.replace(/^http/, 'ws')}/dovetail/ws`
  const result: LoadResult = {
    clients: options.clients.length,
    joined: 0,
    writes: 0,
    acked: 0,
    rejected: 0,
    times: [],
    pings: [],
    errors: [],
  }
  const fail = (text: string) => {
    if (result.errors.length < 100) result.errors.push(text)
  }
  const hashes = new Map<string, string>()

  async function pageHash(client: LoadClient): Promise<string> {
    const known = hashes.get(client.slug)
    if (known) return known
    const response = await fetch(`${origin}/api/orgs/${client.slug}/index`, {
      headers: { cookie: client.cookie },
    })
    if (!response.ok) throw new Error(`the index of ${client.slug}: HTTP ${response.status}`)
    const index = (await response.json()) as { pages: { id: string; sha256: string }[] }
    const page = index.pages.find(p => p.id === options.page)
    if (!page) throw new Error(`the index of ${client.slug} has no page ${options.page}`)
    hashes.set(client.slug, page.sha256)
    return page.sha256
  }

  async function one(client: LoadClient, n: number): Promise<void> {
    await sleep(((options.rampMs ?? 0) * n) / Math.max(1, options.clients.length))
    const sha256 = await pageHash(client)
    const response = await fetch(`${origin}/api/token`, { headers: { cookie: client.cookie } })
    if (!response.ok) throw new Error(`the token: HTTP ${response.status}`)
    const { token } = (await response.json()) as { token: string }
    const connection = new Connection(wsUrl, origin, timeoutMs, options.agent)
    try {
      await connection.open()
      const welcome = await connection.hello(token)
      if (welcome.type !== 'welcome')
        throw new Error(`hello: ${welcome.type} ${welcome.message ?? ''}`)
      const room = `${client.slug}/page:${options.page}`
      const [join] = await connection.request({ type: 'join', id: randomUUID(), room })
      if (join.type !== 'ack') throw new Error(`join: ${join.type} ${join.message ?? ''}`)
      result.joined++
      const thread = randomUUID()
      const [made] = await connection.request({
        type: 'write',
        id: randomUUID(),
        room,
        op: {
          op: 'upsert',
          document: {
            data: {
              type: 'comment-thread',
              id: thread,
              attributes: {
                page: options.page,
                anchor: {
                  section: null,
                  exact: 'load test',
                  prefix: '',
                  suffix: '',
                  pageHash: sha256,
                },
                state: 'open',
              },
            },
          },
        },
      })
      if (made.type !== 'ack') throw new Error(`the thread: ${made.type} ${made.status ?? ''}`)
      const end = Date.now() + options.forMs
      let count = 0
      while (Date.now() < end && !connection.closed) {
        const next = Date.now() + options.everyMs
        count++
        result.writes++
        const [answer, ms] = await connection.request({
          type: 'write',
          id: randomUUID(),
          room,
          op: {
            op: 'upsert',
            document: {
              data: {
                type: 'comment',
                id: randomUUID(),
                attributes: { body: `Comment ${count} of a load client.` },
                relationships: { thread: { data: { type: 'comment-thread', id: thread } } },
              },
            },
          },
        })
        if (answer.type === 'ack') {
          result.acked++
          result.times.push(ms)
        } else if (answer.type === 'reject') {
          result.rejected++
          fail(`${client.slug}: reject ${answer.status ?? ''}`)
        } else fail(`${client.slug}: ${answer.type} ${answer.message ?? ''}`)
        const [pong, pingMs] = await connection.request({ type: 'ping', id: randomUUID() })
        if (pong.type === 'pong') result.pings.push(pingMs)
        await sleep(Math.max(0, next - Date.now()))
      }
      if (connection.closed) fail(`${client.slug}: the server closed the connection`)
    } finally {
      connection.close()
    }
  }

  log(
    `${options.clients.length} clients, a comment each ${options.everyMs} ms, for ${options.forMs} ms`,
  )
  await Promise.all(
    options.clients.map((client, n) =>
      one(client, n).catch((error: unknown) => fail(`${client.slug}: ${String(error)}`)),
    ),
  )
  return result
}
