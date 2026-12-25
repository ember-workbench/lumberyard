// The RUM endpoint of the app config (app/config/environment.js). `pnpm test` runs it with
// `node --test scripts/*.test.mjs`. A production build sends to the public Collector. A test, a
// development run, the demo of the site, the stories page and a build with
// `KB_RUM_ENDPOINT=` (empty) send nothing.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { afterEach, it } from 'node:test'

const require = createRequire(import.meta.url)
const environment = require('../app/config/environment.js')

const NAMES = [
  'KB_RUM_ENDPOINT',
  'LUMBERYARD_DEMO',
  'JIG_BUILD',
  'KB_RELEASE',
  'RAILWAY_GIT_COMMIT_SHA',
  'GITHUB_SHA',
]
const saved = Object.fromEntries(NAMES.map(name => [name, process.env[name]]))

/** The `observe` config of a build, with these variables. */
function observe(env, vars = {}) {
  for (const name of NAMES) delete process.env[name]
  Object.assign(process.env, vars)
  return environment(env).observe
}

afterEach(() => {
  for (const name of NAMES) {
    if (saved[name] === undefined) delete process.env[name]
    else process.env[name] = saved[name]
  }
})

it('a production build sends to the public Collector, in the environment production', () => {
  const config = observe('production')
  assert.equal(config.endpoint, 'https://otel.ember-workbench.dev')
  assert.equal(config.environment, 'production')
  // The default Collector takes the records of the Ember Workbench deploy only: a team that
  // builds its own image sends nothing to it.
  assert.equal(config.origin, 'https://lumberyard.ember-workbench.dev')
})

it('a test and a development run have no endpoint', () => {
  assert.equal(observe('test').endpoint, '')
  assert.equal(observe('development').endpoint, '')
  assert.equal(observe('test', { KB_RUM_ENDPOINT: 'https://otel.example' }).endpoint, '')
})

it('the demo of the site and the stories page have no endpoint', () => {
  assert.equal(observe('production', { LUMBERYARD_DEMO: '1' }).endpoint, '')
  assert.equal(observe('production', { JIG_BUILD: '1' }).endpoint, '')
})

it('KB_RUM_ENDPOINT changes the endpoint, and an empty value turns RUM off', () => {
  assert.equal(
    observe('production', { KB_RUM_ENDPOINT: 'https://otel.example/' }).endpoint,
    'https://otel.example',
  )
  assert.equal(observe('production', { KB_RUM_ENDPOINT: '' }).endpoint, '')
  // A Collector of your own: each origin.
  assert.equal(observe('production', { KB_RUM_ENDPOINT: 'https://otel.example' }).origin, '')
})

it('the release is KB_RELEASE, else the git sha of the build, else none', () => {
  assert.equal(observe('production').release, undefined)
  assert.equal(observe('production', { RAILWAY_GIT_COMMIT_SHA: 'abc' }).release, 'abc')
  assert.equal(
    observe('production', { RAILWAY_GIT_COMMIT_SHA: 'abc', KB_RELEASE: '2.0' }).release,
    '2.0',
  )
})

it('the demo has the hash routes at its path, and a test has its own root element', () => {
  for (const name of NAMES) delete process.env[name]
  const { rootURL, locationType, kb } = environment('production')
  assert.deepEqual([rootURL, locationType, kb.devLogin], ['/', 'history', false])
  assert.equal(environment('development').kb.devLogin, true)
  const test = environment('test')
  assert.deepEqual([test.rootURL, test.locationType, test.kb.devLogin], ['/', 'none', true])
  assert.deepEqual(test.APP, {
    LOG_ACTIVE_GENERATION: false,
    LOG_VIEW_LOOKUPS: false,
    rootElement: '#ember-testing',
    autoboot: false,
  })
  process.env.LUMBERYARD_DEMO = '1'
  const demo = environment('production')
  assert.deepEqual([demo.rootURL, demo.locationType], ['/lumberyard/demo/', 'hash'])
  assert.deepEqual(demo.APP, {})
})

it('refuses a KB_RUM_ENDPOINT that is not a plain http or https URL: it goes in the public bundle', () => {
  for (const bad of [
    'otel.example',
    'ftp://otel.example',
    'https://user:pass@otel.example',
    'https://user@otel.example',
    'https://:pass@otel.example',
    'https://otel.example/?api_key=x',
    'https://otel.example/#x',
  ])
    assert.throws(() => observe('production', { KB_RUM_ENDPOINT: bad }), /KB_RUM_ENDPOINT/, bad)
})
