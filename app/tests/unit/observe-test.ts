// Benchdog Observe in the browser (`@benchdog-ts/rum`): no RUM with no endpoint, the cookieless
// consent for each reader, and `traceparent` on the requests to the server (the same origin).
import { module, test } from 'qunit'
import { setupTest } from 'ember-qunit'
import { RUM_SERVICE, cookielessConsent, startRum } from 'kb/lib/observe'
import type ObserveService from 'kb/services/observe'

type Sent = { path: string; body: string }

/** The keys of the Benchdog ids in a storage. */
const benchdogKeys = (storage: Storage) =>
  Object.keys(storage).filter(key => key.startsWith('benchdog:'))

module('Unit | observe', function (hooks) {
  setupTest(hooks)

  let realFetch: typeof fetch
  let stub: typeof fetch
  let requests: { url: string; headers: Headers }[]

  hooks.beforeEach(function () {
    realFetch = window.fetch
    requests = []
    // The fetch under the RUM core: it keeps each request and its headers.
    stub = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input)
      requests.push({ url, headers: new Headers(init?.headers) })
      return Promise.resolve(new Response('{}', { status: 200 }))
    }
    window.fetch = stub
  })

  hooks.afterEach(function () {
    window.fetch = realFetch
  })

  test('with no endpoint, RUM does not start and sends nothing', function (assert) {
    const sent: Sent[] = []
    const rum = startRum(
      { endpoint: '', environment: 'production' },
      { transport: (path, body) => void sent.push({ path, body }) },
    )
    assert.strictEqual(rum, null)
    assert.strictEqual(window.fetch, stub, 'fetch is not wrapped')
    assert.deepEqual(sent, [])
  })

  test('with an origin in the config, RUM starts on that origin only', function (assert) {
    const sent: Sent[] = []
    const rum = startRum(
      { endpoint: 'https://otel.example', environment: 'production', origin: 'https://kb.example' },
      { transport: (path, body) => void sent.push({ path, body }) },
    )
    assert.strictEqual(rum, null)
    assert.strictEqual(window.fetch, stub, 'fetch is not wrapped')
    const here = startRum(
      { endpoint: 'https://otel.example', environment: 'production', origin: location.origin },
      { transport: (path, body) => void sent.push({ path, body }), flushIntervalMs: 0 },
    )
    assert.ok(here)
    here?.stop()
  })

  test('the service of the app starts no RUM in the tests (no endpoint)', function (assert) {
    const observe = this.owner.lookup('service:observe') as ObserveService
    observe.start()
    assert.strictEqual(observe.rum, null)
  })

  test('the cookieless consent: page views, vitals and errors with no id, no span, nothing stored', async function (assert) {
    localStorage.removeItem('benchdog:consent')
    const consent = cookielessConsent()
    assert.false(consent.hasChoice())
    assert.strictEqual(consent.decision('page_view'), 'anonymous')
    assert.strictEqual(consent.decision('error'), 'anonymous')
    assert.strictEqual(consent.decision('span'), 'drop')
    assert.strictEqual(consent.decision('replay'), 'drop')
    assert.deepEqual(consent.identity(), { actor: null, anonymousId: null, session: null })
    // A stored choice (a banner of another app on this origin) does not change it.
    localStorage.setItem(
      'benchdog:consent',
      JSON.stringify({ choice: { analytics: true, replay: true }, version: '1' }),
    )
    assert.strictEqual(cookielessConsent().decision('span'), 'drop')
    localStorage.removeItem('benchdog:consent')
    assert.deepEqual(benchdogKeys(localStorage), [])
    assert.deepEqual(benchdogKeys(sessionStorage), [])
  })

  test('with an endpoint: the records name the service, with no user or session id', async function (assert) {
    const sent: Sent[] = []
    const rum = startRum(
      { endpoint: 'https://otel.example', environment: 'production', release: 'r9' },
      { transport: (path, body) => void sent.push({ path, body }), flushIntervalMs: 0 },
    )
    assert.ok(rum)
    try {
      rum!.route('org.page', 'index')()
      rum!.error(new Error('the page failed'))
      await rum!.settled()
      rum!.flush()
      const logs = sent.filter(s => s.path === '/v1/logs').map(s => s.body)
      assert.ok(logs.length > 0, 'the page view and the error go out')
      const all = logs.join('\n')
      assert.true(all.includes(`"stringValue":"${RUM_SERVICE}"`), 'service.name')
      assert.true(all.includes('"stringValue":"production"'), 'the environment')
      assert.true(all.includes('"stringValue":"r9"'), 'the release')
      // The error goes out, with its message masked (RUM_RULES).
      assert.true(all.includes('"stringValue":"error"'), 'the error')
      assert.false(all.includes('the page failed'), 'the message is masked')
      for (const key of ['session.id', 'benchdog.anonymous_id', 'user.id'])
        assert.false(all.includes(`"${key}"`), `no ${key}`)
      // Spans need analytics consent: the cookieless mode sends none.
      assert.deepEqual(
        sent.filter(s => s.path === '/v1/traces'),
        [],
      )
      assert.deepEqual(benchdogKeys(localStorage), [])
      assert.deepEqual(benchdogKeys(sessionStorage), [])
    } finally {
      rum!.stop()
    }
  })

  test('an error report has no text of the page: the message is masked', async function (assert) {
    const sent: Sent[] = []
    const rum = startRum(
      { endpoint: 'https://otel.example', environment: 'production' },
      { transport: (path, body) => void sent.push({ path, body }), flushIntervalMs: 0 },
    )
    try {
      // ProseMirror puts 50 characters of the content of a note in this message.
      rum!.error(new RangeError('Invalid content for node paragraph: the SECRET text of a note'))
      rum!.error(new Error('GET /api/x?token=t0k-SECRET failed'))
      await rum!.settled()
      rum!.flush()
      const all = sent.map(s => s.body).join('\n')
      assert.true(all.includes('RangeError'), 'the type of the error')
      assert.false(all.includes('SECRET'), all)
    } finally {
      rum!.stop()
    }
  })

  test('a request to the server gets traceparent, a request to another origin does not', async function (assert) {
    const rum = startRum(
      { endpoint: 'https://otel.example', environment: 'production' },
      { transport: () => {}, flushIntervalMs: 0 },
    )
    try {
      await window.fetch('/api/me')
      await window.fetch('https://api.github.com/user')
      const [own, other] = requests
      const traceparent = own?.headers.get('traceparent') ?? ''
      assert.true(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/.test(traceparent), traceparent)
      assert.strictEqual(other?.headers.get('traceparent'), null)
    } finally {
      rum!.stop()
    }
  })
})
