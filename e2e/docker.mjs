// The test of the Docker image (PRD Storage and Hosting Modes: FR-3, NFR-3, NFR-4). It builds the
// image, starts it on Postgres with 1 CPU and 512 MB, and checks:
//
// - with no DATABASE_URL, the container stops with exit code 1 and names the setting;
// - the server runs the migrations, serves the app and the API, and runs as a user that is not root;
// - 20 page loads give no restart, and 95% of them take 200 ms or less;
// - a second start of the image on the same database (an upgrade) runs no migration again, and
//   keeps the data.
//
//   node e2e/docker.mjs              # builds lumberyard:e2e from the repo
//   IMAGE=ghcr.io/… node e2e/docker.mjs
//
// It needs Docker. It removes its containers and its network at the end.
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURES = join(ROOT, 'server', 'test', 'fixtures')
const IMAGE = process.env.IMAGE ?? 'lumberyard:e2e'
const RUN = randomBytes(4).toString('hex')
const NET = `ly-e2e-${RUN}`
const PG = `ly-e2e-pg-${RUN}`
const APP = `ly-e2e-app-${RUN}`
const PORT = 18000 + Math.floor(Math.random() * 1000)
const BASE = `http://127.0.0.1:${PORT}`
const SECRET = randomBytes(32).toString('base64url')
const DB_URL = `postgres://postgres:e2e@${PG}:5432/postgres`

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const sleep = ms => new Promise(done => setTimeout(done, ms))
const psql = sql => docker('exec', PG, 'psql', '-U', 'postgres', '-tAc', sql)

function fail(message) {
  console.error(`FAIL ${message}`)
  process.exitCode = 1
  throw new Error(message)
}

function check(ok, message) {
  if (!ok) fail(message)
  console.log(`ok   ${message}`)
}

/** The settings of a self-hosted deploy, with no Vercel and no Benchdog setting. */
const SETTINGS = [
  ['NODE_ENV', 'production'],
  ['KB_SECRET', SECRET],
  ['KB_INDEX', '/srv/fixtures/index.json'],
  ['KB_PUBLIC_URL', BASE],
  ['KB_EDITORS', 'ana'],
  ['KB_FLAGS', '{"flags":{}}'],
]
const envArgs = settings => settings.flatMap(([k, v]) => ['-e', `${k}=${v}`])

async function waitFor(url, ms = 60000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      const answer = await fetch(url)
      if (answer.ok) return answer
    } catch {
      // The server is not up yet.
    }
    await sleep(500)
  }
  fail(`${url} did not answer 200 in ${ms / 1000} s`)
}

function startApp() {
  docker(
    'run',
    '-d',
    '--name',
    APP,
    '--network',
    NET,
    '--cpus',
    '1',
    '--memory',
    '512m',
    '-p',
    `${PORT}:8787`,
    '-v',
    `${FIXTURES}:/srv/fixtures:ro`,
    ...envArgs([...SETTINGS, ['DATABASE_URL', DB_URL]]),
    IMAGE,
  )
}

async function main() {
  if (!process.env.IMAGE) {
    console.log(`build ${IMAGE}`)
    execFileSync('docker', ['build', '-t', IMAGE, ROOT], { stdio: 'inherit' })
  }
  docker('network', 'create', NET)
  docker(
    'run',
    '-d',
    '--name',
    PG,
    '--network',
    NET,
    '-e',
    'POSTGRES_PASSWORD=e2e',
    'postgres:17-alpine',
  )
  for (let i = 0; i < 60; i++) {
    if (spawnSync('docker', ['exec', PG, 'pg_isready', '-U', 'postgres']).status === 0) break
    await sleep(500)
  }

  // FR-3: no DATABASE_URL stops the start.
  const bare = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '--network',
      NET,
      '-v',
      `${FIXTURES}:/srv/fixtures:ro`,
      ...envArgs(SETTINGS),
      IMAGE,
    ],
    { encoding: 'utf8' },
  )
  check(
    bare.status === 1,
    `with no DATABASE_URL the container stops with exit code 1 (got ${bare.status})`,
  )
  check(/DATABASE_URL/.test(bare.stderr + bare.stdout), 'the message names DATABASE_URL')

  // FR-3: the server starts, runs the migrations and serves the app and the API.
  startApp()
  await waitFor(`${BASE}/api/index`)
  const migrations = Number(psql('select count(*) from kb_migrations'))
  check(migrations >= 5, `the server ran the migrations (${migrations})`)
  // ADR-0010: the health check of Railway (railway.json) gives the last migration.
  const health = await (await fetch(`${BASE}/api/health`)).json()
  check(
    health.status === 'ok' && health.migration === migrations,
    `GET /api/health gives the last migration (${JSON.stringify(health)})`,
  )
  const app = await fetch(`${BASE}/ember-workbench`)
  check(app.ok && (await app.text()).includes('<html'), 'the server serves the built app')
  check(docker('exec', APP, 'id', '-u') !== '0', 'the server runs as a user that is not root')

  // NFR-3: 20 page loads on 1 CPU and 512 MB.
  const times = []
  for (let i = 0; i < 20; i++) {
    const at = performance.now()
    const answer = await fetch(`${BASE}/api/index`)
    await answer.arrayBuffer()
    times.push(performance.now() - at)
  }
  times.sort((a, b) => a - b)
  const p95 = times[Math.ceil(times.length * 0.95) - 1]
  check(p95 <= 200, `95% of the page loads take 200 ms or less (p95 ${p95.toFixed(0)} ms)`)
  check(
    docker('inspect', '-f', '{{.RestartCount}} {{.State.OOMKilled}}', APP) === '0 false',
    'no restart and no out-of-memory stop',
  )

  // NFR-4: an upgrade (a new container of the image on the same database) keeps the data.
  psql(
    `insert into users (id, login, name) values ('e2e-keep', 'keep', 'Keep') on conflict do nothing`,
  )
  docker('rm', '-f', APP)
  startApp()
  await waitFor(`${BASE}/api/index`)
  check(
    Number(psql('select count(*) from kb_migrations')) === migrations,
    'the second start runs no migration again',
  )
  check(
    psql(`select login from users where id = 'e2e-keep'`) === 'keep',
    'the data stays after the second start',
  )
}

try {
  await main()
  console.log('PASS the Docker image')
} catch (error) {
  if (!process.exitCode) {
    console.error(error)
    process.exitCode = 1
  }
  spawnSync('docker', ['logs', '--tail', '40', APP], { stdio: 'inherit' })
} finally {
  for (const name of [APP, PG]) spawnSync('docker', ['rm', '-f', name])
  spawnSync('docker', ['network', 'rm', NET])
}
