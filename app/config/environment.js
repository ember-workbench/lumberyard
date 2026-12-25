'use strict'

/** The public Collector of Benchdog Observe (the OTLP/HTTP endpoint of RUM). */
const COLLECTOR = 'https://otel.ember-workbench.dev'
/** The only origin that sends to COLLECTOR: the Ember Workbench deploy of Lumberyard. */
const COLLECTOR_ORIGIN = 'https://lumberyard.ember-workbench.dev'

/** True for an http or https URL with no user, password, query or hash. */
function isPlain(url) {
  const web = url.protocol === 'https:' || url.protocol === 'http:'
  return web && !(url.username || url.password || url.search || url.hash)
}

/**
 * The RUM endpoint of a build. A production build of the app sends to the public Collector, and
 * `KB_RUM_ENDPOINT` changes it (empty: RUM is off). A test, a development run, the demo of the
 * site and the stories page have no endpoint: they send nothing.
 */
function rumEndpoint(environment) {
  if (environment !== 'production') return ''
  if (process.env.LUMBERYARD_DEMO || process.env.JIG_BUILD) return ''
  const given = process.env.KB_RUM_ENDPOINT
  if (given === undefined) return COLLECTOR
  const value = given.trim()
  if (value === '') return ''
  // The endpoint goes in the public bundle: no user, password, query or hash.
  if (!URL.canParse(value) || !isPlain(new URL(value)))
    throw new Error(
      'KB_RUM_ENDPOINT must be an http or https URL with no user, password, query or hash.',
    )
  return value.replace(/\/+$/, '')
}

module.exports = function (environment) {
  const ENV = {
    modulePrefix: 'kb',
    environment,
    rootURL: '/',
    locationType: 'history',
    EmberENV: {
      EXTEND_PROTOTYPES: false,
      FEATURES: {},
    },

    APP: {},

    // The app reads the flags from `GET /api/flags` (see app/services/flags.ts), not from the
    // Benchdog API. `live: false`: the server has no Benchdog stream.
    benchdog: { live: false },

    // Benchdog Observe in the browser (app/lib/observe.ts). No endpoint: RUM is off.
    observe: {
      endpoint: rumEndpoint(environment),
      // The default Collector: on the Ember Workbench deploy only. A Collector of your own
      // (KB_RUM_ENDPOINT): on each origin.
      origin: rumEndpoint(environment) === COLLECTOR ? COLLECTOR_ORIGIN : '',
      environment: 'production',
      release:
        process.env.KB_RELEASE ||
        process.env.RAILWAY_GIT_COMMIT_SHA ||
        process.env.GITHUB_SHA ||
        undefined,
    },

    kb: {
      // The dev sign-in form shows only in development: the server answers `POST /auth/dev` only
      // when `KB_DEV_LOGIN=1`.
      devLogin: environment === 'development',
    },
  }

  changeForBuild(ENV, environment)
  return ENV
}

/** The changes of the config for the demo of the site and for the tests. */
function changeForBuild(ENV, environment) {
  // The demo of the site (vite-demo.mjs) is static files at /lumberyard/demo/: the routes go in
  // the hash, so a reload of a deep link loads the demo, not the 404 page of the site.
  if (process.env.LUMBERYARD_DEMO) {
    ENV.rootURL = '/lumberyard/demo/'
    ENV.locationType = 'hash'
  }

  if (environment === 'test') {
    ENV.locationType = 'none'
    ENV.APP.LOG_ACTIVE_GENERATION = false
    ENV.APP.LOG_VIEW_LOOKUPS = false
    ENV.APP.rootElement = '#ember-testing'
    ENV.APP.autoboot = false
    ENV.kb.devLogin = true
  }
}
