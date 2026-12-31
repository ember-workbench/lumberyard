// Benchdog Observe in this process (with no HTTP instrumentation): the backend errors as issues,
// the trace ids in the log lines, the route of a Hono request, and the redaction of the error
// records. The other tests are in observe.test.ts.
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { trace } from '@opentelemetry/api'
import { Hono } from 'hono'
import { Signer } from '../src/auth.ts'
import { FileLinks } from '../src/file-links.ts'
import { observeRoute, observeSettings, reportError, startObserve } from '../src/observe.ts'
import type { Observe } from '../src/observe.ts'
import { fakeOtlp } from './fake-otlp.ts'
import type { FakeOtlp } from './fake-otlp.ts'

describe('Observe in the process', () => {
  let receiver: FakeOtlp
  let observe: Observe

  before(async () => {
    receiver = await fakeOtlp()
    const started = await startObserve(
      observeSettings({ KB_OTLP_ENDPOINT: receiver.url, KB_RELEASE: 'r1' }),
      { instrument: false, batch: false, log: () => {} },
    )
    assert.ok(started)
    observe = started
  })

  after(async () => {
    await observe.shutdown()
    await receiver.close()
  })

  it('gives null, and starts nothing, with no endpoint', async () => {
    assert.equal(await startObserve(observeSettings({}), { instrument: false }), null)
  })

  it('sends an error of a request as an issue, on the span of the request', async () => {
    const tracer = trace.getTracer('test')
    await tracer.startActiveSpan('GET /boom', async span => {
      reportError(new TypeError('the request failed'))
      span.end()
    })
    await observe.flush()
    await receiver.until('the issue', () =>
      receiver.logs().some(l => l.attributes['exception.message'] === 'the request failed'),
    )
    const issue = receiver
      .logs()
      .find(l => l.attributes['exception.message'] === 'the request failed')
    assert.equal(issue?.attributes['exception.type'], 'TypeError')
    assert.match(String(issue?.attributes['benchdog.fingerprint']), /^[0-9a-f]{64}$/)
    assert.equal(issue?.resource['service.name'], 'lumberyard-server')
    const span = receiver.spans().find(s => s.name === 'GET /boom')
    assert.ok(span?.events.some(e => e.name === 'exception'))
  })

  it('sends an error out of a request (a timer, the bus) as an issue in a span of its own', async () => {
    reportError(new RangeError('the purge failed'))
    await observe.flush()
    await receiver.until('the issue', () =>
      receiver.logs().some(l => l.attributes['exception.message'] === 'the purge failed'),
    )
    assert.ok(receiver.spans().some(s => s.name === 'kb.error'))
  })

  it('redacts a secret in the message of an error', async () => {
    const token = `ghp_${'a1B2c3D4e5'.repeat(4)}`
    const link = new FileLinks(new Signer('s'.repeat(32))).part('t1', 'millwork')
    reportError(
      new Error(
        `GitHub refused ${token} for https://kb.test/cb?code=c0de-SECRET&x=1, ` +
          'GET https://bucket.example/index.json?X-Amz-Signature=s1gn-SECRET: 403, ' +
          `GET https://kb.test/api/files/${link}/millwork/a.svg`,
      ),
    )
    await observe.flush()
    await receiver.until('the issue', () =>
      receiver
        .logs()
        .some(l => String(l.attributes['exception.message']).startsWith('GitHub refused')),
    )
    const sent = receiver.bodies.join('\n')
    assert.ok(!sent.includes(token), 'the receiver got the token')
    assert.ok(!sent.includes('c0de-SECRET'), 'the receiver got the code')
    assert.ok(!sent.includes('s1gn-SECRET'), 'the receiver got the signature of a URL')
    assert.ok(!sent.includes(link), 'the receiver got the link of a file')
  })

  it('adds the trace ids to a log line in a span, and nothing out of a span', () => {
    const lines: unknown[][] = []
    const original = console.log
    console.log = (...args: unknown[]) => void lines.push(args)
    try {
      observe.patchConsole(console)
      console.log('kb: out of a span')
      trace.getTracer('test').startActiveSpan('GET /log', span => {
        console.log('kb: in a span')
        span.end()
      })
    } finally {
      observe.unpatchConsole(console)
      console.log = original
    }
    assert.deepEqual(lines[0], ['kb: out of a span'])
    assert.equal(lines[1]?.[0], 'kb: in a span')
    assert.match(String(lines[1]?.[1]), /^trace_id=[0-9a-f]{32} span_id=[0-9a-f]{16}$/)
  })

  it('gives the route of a Hono request to its span', async () => {
    const app = new Hono()
    app.use('*', observeRoute())
    app.get('/api/orgs/:org/flags', c => c.json({}))
    const tracer = trace.getTracer('test')
    await tracer.startActiveSpan('GET', async span => {
      const response = await app.request('/api/orgs/acme/flags')
      assert.equal(response.status, 200)
      span.end()
    })
    await observe.flush()
    await receiver.until('the span of the route', () =>
      receiver.spans().some(s => s.attributes['http.route'] === '/api/orgs/:org/flags'),
    )
    const span = receiver.spans().find(s => s.attributes['http.route'] === '/api/orgs/:org/flags')
    assert.equal(span?.name, 'GET /api/orgs/:org/flags')
  })
})
