// Benchdog Observe on the server: the settings, and a real server (`node src/dev.ts`) in a child
// process that sends its spans to a fake OTLP receiver.
//
// - No KB_OTLP_ENDPOINT: no exporter and no request to a receiver, and the server works.
// - KB_OTLP_ENDPOINT: the spans reach the receiver with the service, the environment and the
//   release, the route of the request and the flag checks.
// - The messages of a Dovetail WebSocket do not each make a span.
// - No span and no log line has a token, a cookie, a secret or the text of a comment.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ALWAYS_ONLINE, Connection } from '@dovetail-ts/core'
import type { Resource } from '@dovetail-ts/protocol'
import { WebSocketTransport } from '@dovetail-ts/transport-ws'
import { readConfig } from '../src/config.ts'
import { observeSettings } from '../src/observe.ts'
import { fakeOtlp } from './fake-otlp.ts'
import type { FakeOtlp, ReceivedSpan } from './fake-otlp.ts'
import { PRD, PRD_HASH } from './world.ts'

const SERVER_DIR = fileURLToPath(new URL('..', import.meta.url))
const PACKAGE_VERSION = (
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string
  }
).version

describe('the Observe settings', () => {
  it('with no KB_OTLP_ENDPOINT, telemetry is off', () => {
    assert.equal(observeSettings({}).endpoint, null)
    assert.equal(observeSettings({ KB_OTLP_ENDPOINT: '  ' }).endpoint, null)
  })

  it('reads the endpoint, and the environment is production by default', () => {
    const settings = observeSettings({
      KB_OTLP_ENDPOINT: 'http://collector.railway.internal:4318/',
    })
    assert.equal(settings.endpoint, 'http://collector.railway.internal:4318')
    assert.equal(settings.environment, 'production')
    assert.equal(observeSettings({ KB_OTLP_ENVIRONMENT: 'staging' }).environment, 'staging')
  })

  it('refuses an endpoint that is not an http or https URL, or that has a user or a password', () => {
    assert.throws(() => observeSettings({ KB_OTLP_ENDPOINT: 'collector:4318' }), /KB_OTLP_ENDPOINT/)
    assert.throws(
      () => observeSettings({ KB_OTLP_ENDPOINT: 'ftp://collector' }),
      /KB_OTLP_ENDPOINT/,
    )
    assert.throws(
      () => observeSettings({ KB_OTLP_ENDPOINT: 'https://user:pass@otel.example' }),
      /KB_OTLP_ENDPOINT/,
    )
    assert.throws(() => observeSettings({ KB_OTLP_ENVIRONMENT: 'a b' }), /KB_OTLP_ENVIRONMENT/)
    // A query string or a hash can hold a key, and the server logs the endpoint.
    assert.throws(
      () => observeSettings({ KB_OTLP_ENDPOINT: 'https://otel.example/?api_key=x' }),
      /KB_OTLP_ENDPOINT/,
    )
    assert.throws(
      () => observeSettings({ KB_OTLP_ENDPOINT: 'https://otel.example/#x' }),
      /KB_OTLP_ENDPOINT/,
    )
  })

  it('the release is KB_RELEASE, else the git sha of the build, else the package version', () => {
    assert.equal(observeSettings({}).release, PACKAGE_VERSION)
    assert.equal(observeSettings({ RAILWAY_GIT_COMMIT_SHA: 'abc123' }).release, 'abc123')
    assert.equal(
      observeSettings({ RAILWAY_GIT_COMMIT_SHA: 'abc123', KB_RELEASE: '1.2.3' }).release,
      '1.2.3',
    )
  })

  it('is part of the config of the server', () => {
    const config = readConfig({
      KB_INDEX: 'index.json',
      KB_OTLP_ENDPOINT: 'http://collector.railway.internal:4318',
    })
    assert.equal(config.observe.endpoint, 'http://collector.railway.internal:4318')
    assert.equal(readConfig({ KB_INDEX: 'index.json' }).observe.endpoint, null)
  })
})

/** A dev server (`node src/dev.ts`) in a child process, with its output. */
interface Child {
  base: string
  output: () => string
  stop(): Promise<void>
}

async function startServer(env: Record<string, string>): Promise<Child> {
  // Only the PATH and HOME of the test run: no KB_* or OTEL_* value of the shell.
  const clean: Record<string, string> = {
    PATH: process.env['PATH'] ?? '',
    HOME: process.env['HOME'] ?? '',
    PORT: '0',
    KB_INDEX_RELOAD_SECONDS: '0',
    KB_PR_CHECK_SECONDS: '0',
    KB_PURGE_SECONDS: '0',
    KB_SECRET: 'a-secret-of-the-observe-test-with-32-chars-or-more',
    // Export each batch at once, so the test does not wait 5 seconds.
    OTEL_BSP_SCHEDULE_DELAY: '50',
    OTEL_BLRP_SCHEDULE_DELAY: '50',
    ...env,
  }
  const child: ChildProcess = spawn(process.execPath, ['src/dev.ts'], {
    cwd: SERVER_DIR,
    env: clean,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')))
  child.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')))
  const base = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`the server did not start:\n${output}`)),
      30_000,
    )
    const look = () => {
      const found = /kb: listening on (http:\/\/[^\s]+)/.exec(output)
      if (found?.[1]) {
        clearTimeout(timer)
        resolve(found[1])
      }
    }
    child.stdout?.on('data', look)
    child.once('exit', code => {
      clearTimeout(timer)
      reject(new Error(`the server stopped with ${code}:\n${output}`))
    })
  })
  return {
    base,
    output: () => output,
    stop: () =>
      new Promise<void>(done => {
        if (child.exitCode !== null) return done()
        child.once('exit', () => done())
        child.kill('SIGTERM')
      }),
  }
}

/** Signs in with the dev sign-in. Gives the session cookie. */
async function signIn(base: string, login: string): Promise<{ cookie: string; id: string }> {
  const response = await fetch(`${base}/auth/dev`, {
    method: 'POST',
    headers: { origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({ login }),
  })
  assert.equal(response.status, 200)
  const id = ((await response.json()) as { data: { id: string } }).data.id
  return { cookie: response.headers.getSetCookie()[0]?.split(';')[0] ?? '', id }
}

describe('a server with no KB_OTLP_ENDPOINT', () => {
  let receiver: FakeOtlp
  let server: Child

  before(async () => {
    receiver = await fakeOtlp()
    // The OTel variables point at the receiver: the server must not use them on its own.
    server = await startServer({
      OTEL_EXPORTER_OTLP_ENDPOINT: receiver.url,
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: `${receiver.url}/v1/traces`,
    })
  })

  after(async () => {
    await server.stop()
    await receiver.close()
  })

  it('works as before, and sends nothing', async () => {
    const { cookie } = await signIn(server.base, 'ana')
    const me = await fetch(`${server.base}/api/me`, { headers: { cookie } })
    assert.equal(me.status, 200)
    const flags = await fetch(`${server.base}/api/flags`, { headers: { cookie } })
    assert.equal(flags.status, 200)
    await new Promise(done => setTimeout(done, 500))
    assert.deepEqual(receiver.bodies, [])
    assert.doesNotMatch(server.output(), /telemetry on/)
  })
})

describe('a server with KB_OTLP_ENDPOINT', () => {
  let receiver: FakeOtlp
  let server: Child
  const RELEASE = 'test-release-1'

  before(async () => {
    receiver = await fakeOtlp()
    server = await startServer({ KB_OTLP_ENDPOINT: receiver.url, KB_RELEASE: RELEASE })
  })

  after(async () => {
    await server.stop()
    await receiver.close()
  })

  /** The server spans of requests to `path`. */
  const spansOf = (path: string): ReceivedSpan[] =>
    receiver
      .spans()
      .filter(s => String(s.attributes['http.target'] ?? s.attributes['url.path']).startsWith(path))

  it('sends a span of each request, with the service, the environment and the release', async () => {
    const { cookie } = await signIn(server.base, 'ana')
    const me = await fetch(`${server.base}/api/me`, { headers: { cookie } })
    assert.equal(me.status, 200)
    await receiver.until('span of /api/me', () => spansOf('/api/me').length > 0)
    const [span] = spansOf('/api/me')
    assert.equal(span?.resource['service.name'], 'lumberyard-server')
    assert.equal(span?.resource['deployment.environment.name'], 'production')
    assert.equal(span?.resource['service.version'], RELEASE)
    assert.equal(span?.attributes['http.route'], '/api/me')
    assert.equal(span?.name, 'GET /api/me')
    assert.match(server.output(), /kb: telemetry on, to http:\/\/127\.0\.0\.1:\d+/)
  })

  it('puts each flag check of a request on its span', async () => {
    const { cookie } = await signIn(server.base, 'ana')
    const flags = await fetch(`${server.base}/api/orgs/ember-workbench/flags`, {
      headers: { cookie },
    })
    assert.equal(flags.status, 200)
    await receiver.until(
      'span of the flags',
      () => spansOf('/api/orgs/ember-workbench/flags').length > 0,
    )
    const [span] = spansOf('/api/orgs/ember-workbench/flags')
    assert.equal(span?.attributes['http.route'], '/api/orgs/:org/flags')
    assert.ok('feature_flag.kb.comments' in (span?.attributes ?? {}), JSON.stringify(span))
    assert.ok('feature_flag.kb.editing' in (span?.attributes ?? {}), JSON.stringify(span))
  })

  it('does not make a span for each message of a Dovetail WebSocket', async () => {
    const { cookie } = await signIn(server.base, 'bo')
    // The spans so far, after a marker request.
    await fetch(`${server.base}/api/marker-one`, { headers: { cookie } })
    await receiver.until('the first marker', () =>
      receiver.spans().some(s => String(s.attributes['http.target']).includes('marker-one')),
    )
    const start = receiver.spans().length

    const connection = new Connection({
      transport: () =>
        new WebSocketTransport({ url: `${server.base.replace('http', 'ws')}/dovetail/ws` }),
      getToken: async () => {
        const response = await fetch(`${server.base}/api/token`, { headers: { cookie } })
        return ((await response.json()) as { token: string }).token
      },
      network: ALWAYS_ONLINE,
      joinUserRoom: false,
      heartbeatInterval: 0,
    })
    connection.connect()
    const room = `ember-workbench/page:${PRD}`
    await connection.join(room)
    const MESSAGES = 12
    for (let i = 0; i < MESSAGES; i++) {
      const result = await connection.write(randomUUID(), room, {
        op: 'upsert',
        document: {
          data: {
            type: 'comment-thread',
            id: randomUUID(),
            attributes: {
              page: PRD,
              anchor: {
                section: 'summary',
                exact: 'This PRD makes one contract the source of the three.',
                prefix: '',
                suffix: '',
                pageHash: PRD_HASH,
              },
              state: 'open',
            },
          },
        },
      })
      assert.equal(result.status, 'ack', JSON.stringify(result))
    }
    connection.close()

    await fetch(`${server.base}/api/marker-two`, { headers: { cookie } })
    await receiver.until('the second marker', () =>
      receiver.spans().some(s => String(s.attributes['http.target']).includes('marker-two')),
    )
    const added = receiver.spans().slice(start)
    // The second marker and the token requests only: not one span for each of the 12 messages.
    assert.ok(added.length < 5, added.map(s => s.name).join(', '))
    for (const span of added) assert.match(span.name, /^GET \/api\/(token|\*)$/)
  })

  it('sends no token, cookie, secret or text of a comment, and logs none', async () => {
    const SECRETS = {
      cookie: 'cookie-value-SECRET-1a2b',
      bearer: 'bearer-value-SECRET-3c4d',
      code: 'oauth-code-SECRET-5e6f',
      state: 'oauth-state-SECRET-7a8b',
      body: 'The text of a comment, SECRET-9c0d',
      ip: '203.0.113.77',
      agent: 'agent-of-a-reader-SECRET-e1f2',
    }
    const { cookie } = await signIn(server.base, 'ana')
    await fetch(`${server.base}/api/me`, {
      headers: {
        cookie: `kb_session=${SECRETS.cookie}`,
        authorization: `Bearer ${SECRETS.bearer}`,
        // The IP address and the user agent of a reader identify the reader.
        'x-forwarded-for': SECRETS.ip,
        'user-agent': SECRETS.agent,
      },
    })
    await fetch(`${server.base}/auth/github/callback?code=${SECRETS.code}&state=${SECRETS.state}`, {
      redirect: 'manual',
    })
    const token = await fetch(`${server.base}/api/token`, { headers: { cookie } })
    const { token: dovetailToken } = (await token.json()) as { token: string }

    const connection = new Connection({
      transport: () =>
        new WebSocketTransport({ url: `${server.base.replace('http', 'ws')}/dovetail/ws` }),
      getToken: async () => dovetailToken,
      network: ALWAYS_ONLINE,
      joinUserRoom: false,
      heartbeatInterval: 0,
    })
    connection.connect()
    const room = `ember-workbench/page:${PRD}`
    await connection.join(room)
    const thread = randomUUID()
    const resources: Resource[] = [
      {
        type: 'comment-thread',
        id: thread,
        attributes: {
          page: PRD,
          anchor: {
            section: 'summary',
            exact: 'This PRD makes one contract the source of the three.',
            prefix: '',
            suffix: '',
            pageHash: PRD_HASH,
          },
          state: 'open',
        },
      },
      {
        type: 'comment',
        id: randomUUID(),
        attributes: { body: SECRETS.body },
        relationships: { thread: { data: { type: 'comment-thread', id: thread } } },
      },
    ]
    for (const op of resources) {
      const result = await connection.write(randomUUID(), room, {
        op: 'upsert',
        document: { data: op },
      })
      assert.equal(result.status, 'ack', JSON.stringify(result))
    }
    connection.close()

    await fetch(`${server.base}/api/marker-three`, { headers: { cookie } })
    await receiver.until('the third marker', () =>
      receiver.spans().some(s => String(s.attributes['http.target']).includes('marker-three')),
    )
    // The callback span is there, with no query values.
    assert.ok(spansOf('/auth/github/callback').length > 0)
    const sent = receiver.bodies.join('\n')
    const logged = server.output()
    const cookieValue = cookie.split('=')[1] ?? ''
    for (const [name, secret] of Object.entries({
      ...SECRETS,
      session: cookieValue,
      dovetailToken,
    })) {
      assert.ok(secret.length > 8, name)
      assert.ok(!sent.includes(secret), `the receiver got the ${name}`)
      assert.ok(!logged.includes(secret), `the server logged the ${name}`)
    }
  })
})
