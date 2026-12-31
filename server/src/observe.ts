// Benchdog Observe on the server (`@benchdog-ts/otel`): the spans of the HTTP requests and of the
// Postgres queries in a request, the flag checks on the span of the request, the backend errors
// as issues, and the trace ids in the log lines. It sends OTLP/HTTP to `KB_OTLP_ENDPOINT`.
//
// - With no KB_OTLP_ENDPOINT, `startObserve` gives null: the server does not load the OTel SDK,
//   makes no exporter and sends nothing. Each function of this module then does nothing.
// - The Dovetail WebSocket: the HTTP instrumentation makes no span for the upgrade, and the
//   Postgres instrumentation makes a span only in a span of a request (`requireParentSpan`). Thus
//   the messages of a WebSocket make no spans (they are skipped, not sampled).
// - The spans have no query string, no header and no SQL parameter. The exporter also redacts
//   each attribute and each log record with OBSERVE_RULES.
//
// `startObserve` must run before the server modules load (main.ts, dev.ts): the instrumentation
// patches `http` and `pg` when they load.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { SpanStatusCode, trace } from '@opentelemetry/api'
import type { Attributes } from '@opentelemetry/api'
import type { ObserveRules } from '@benchdog-ts/core'
import type { MiddlewareHandler } from 'hono'
import { routePath } from 'hono/route'

type Env = Record<string, string | undefined>

/** `service.name` of the server. The app is `lumberyard-app`. */
export const SERVICE = 'lumberyard-server'

/** The repository of the code, for the code links of the dashboard. */
const REPOSITORY_URL = 'https://github.com/ember-workbench/lumberyard'

export interface ObserveSettings {
  /** `KB_OTLP_ENDPOINT`: the OTLP/HTTP base URL of the Collector. Null: telemetry is off. */
  endpoint: string | null
  /** `KB_OTLP_ENVIRONMENT`: the Benchdog environment of each record. Default `production`. */
  environment: string
  /** `KB_RELEASE`, else the git sha of the build (`RAILWAY_GIT_COMMIT_SHA`), else the version. */
  release: string
  /** The git sha of the build, for the code links. Null: not known. */
  commit: string | null
}

const PACKAGE_VERSION = (
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version?: string
  }
).version

const text = (value: string | undefined): string | null => {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

function endpointOf(value: string | undefined): string | null {
  const given = text(value)
  if (given === null) return null
  const url = URL.canParse(given) ? new URL(given) : null
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:'))
    throw new Error('KB_OTLP_ENDPOINT must be an http or https URL.')
  // The server logs the endpoint: a password in it must not go to the log.
  if (url.username || url.password || url.search || url.hash)
    throw new Error('KB_OTLP_ENDPOINT must not have a user, a password, a query or a hash.')
  return given.replace(/\/+$/, '')
}

/** The Observe settings of the environment. Throws when a value is wrong. */
export function observeSettings(env: Env): ObserveSettings {
  const endpoint = endpointOf(env['KB_OTLP_ENDPOINT'])
  const environment = text(env['KB_OTLP_ENVIRONMENT']) ?? 'production'
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(environment))
    throw new Error('KB_OTLP_ENVIRONMENT must be letters, digits, ., _ and - (at most 64).')
  const commit = text(env['RAILWAY_GIT_COMMIT_SHA']) ?? text(env['GITHUB_SHA'])
  const release = text(env['KB_RELEASE']) ?? commit ?? PACKAGE_VERSION ?? '0.0.0'
  return { endpoint, environment, release, commit }
}

/**
 * The redaction rules of the exporter (OBSERVE.md section 4). The spans have no header, no query
 * string and no SQL parameter: these rules are a second guard.
 */
export const OBSERVE_RULES: ObserveRules = {
  redact: [
    {
      id: 'secrets',
      keys: [
        'authorization',
        'cookie',
        'set-cookie',
        'token',
        'password',
        'secret',
        'url.query',
        'db.statement.parameters',
        'db.query.parameter',
        // The IP address and the user agent identify a reader.
        'http.client_ip',
        'net.peer.ip',
        'client.address',
        'network.peer.address',
        'http.user_agent',
        'user_agent.original',
        // The host, the options and the user of a database (a team can link its own).
        'db.connection_string',
        'db.user',
        'net.peer.name',
        'server.address',
      ],
      action: 'drop',
    },
    { id: 'keys', detect: ['jwt', 'api_key', 'email'], action: 'mask' },
    // The value of a secret in a query string or a form: `code=…`, `token=…`, and the signature
    // of a signed URL (`X-Amz-Signature=…`), in the message of an error.
    {
      id: 'query',
      pattern:
        '(?:code|state|token|access_token|refresh_token|secret|key|password|sig|signature|Signature|Credential|Security-Token)=[^&#\\s"]+',
      action: 'mask',
    },
    // The signed link in the path of a file of a page (file-links.ts).
    { id: 'file-link', pattern: '~[\\w-]+\\.[\\w-]+', action: 'mask' },
  ],
}

/** What `startObserve` gives when telemetry is on. */
export interface Observe {
  /** Exports the spans and the records that are not exported yet. */
  flush(): Promise<void>
  /** Flushes, and stops the export. */
  shutdown(): Promise<void>
  /** Adds the trace ids of the active span to each line of `console.log`, `info`, `warn` and `error`. */
  patchConsole(target: Console): void
  /** Removes the change of `patchConsole`. */
  unpatchConsole(target: Console): void
}

export interface StartOptions {
  /** False: no HTTP and Postgres instrumentation (a test in this process). Default true. */
  instrument?: boolean
  /** False: export each record at once (tests). Default true. */
  batch?: boolean
  /** Where the start line goes. Default `console.log`. */
  log?: (message: string) => void
}

type Otel = typeof import('@benchdog-ts/otel')
/** The Benchdog OTel module, when telemetry is on. */
let otel: Otel | null = null

/** Starts Benchdog Observe, or gives null with no endpoint (and then loads nothing). */
export async function startObserve(
  settings: ObserveSettings,
  options: StartOptions = {},
): Promise<Observe | null> {
  if (settings.endpoint === null) return null
  const loaded = await import('@benchdog-ts/otel')
  const started = loaded.startBenchdogOtel({
    service: SERVICE,
    environment: settings.environment,
    release: settings.release,
    endpoint: settings.endpoint,
    rules: OBSERVE_RULES,
    batch: options.batch ?? true,
    repositoryUrl: REPOSITORY_URL,
    ...(settings.commit ? { commit: settings.commit } : {}),
  })
  otel = loaded
  if (options.instrument ?? true) await instrument()
  ;(options.log ?? console.log)(`kb: telemetry on, to ${settings.endpoint}`)

  return {
    ...consolePatches(loaded),
    flush: () => started.flush(),
    async shutdown() {
      await started.shutdown()
      otel = null
    },
  }
}

/** The change of a console: the trace ids of the active span go on each line. */
function consolePatches(loaded: Otel): Pick<Observe, 'patchConsole' | 'unpatchConsole'> {
  const originals = new WeakMap<Console, Partial<Record<ConsoleLevel, Console[ConsoleLevel]>>>()
  return {
    patchConsole(target) {
      if (originals.has(target)) return
      const saved: Partial<Record<ConsoleLevel, Console[ConsoleLevel]>> = {}
      for (const level of LEVELS) {
        const original = target[level]
        saved[level] = original
        target[level] = (...args: unknown[]) => {
          const ids = loaded.traceFields()
          if (ids.trace_id) args.push(`trace_id=${ids.trace_id} span_id=${ids.span_id ?? ''}`)
          original.apply(target, args)
        }
      }
      originals.set(target, saved)
    },
    unpatchConsole(target) {
      const saved = originals.get(target)
      if (!saved) return
      for (const level of LEVELS) if (saved[level]) target[level] = saved[level]
      originals.delete(target)
    },
  }
}

type ConsoleLevel = 'log' | 'info' | 'warn' | 'error'
const LEVELS: ConsoleLevel[] = ['log', 'info', 'warn', 'error']

/** The paths of the hashed files of the app: no span for each of them. */
const ASSETS = /^\/(?:assets|fonts)\//

async function instrument(): Promise<void> {
  const { registerInstrumentations } = await import('@opentelemetry/instrumentation')
  const { HttpInstrumentation } = await import('@opentelemetry/instrumentation-http')
  const { PgInstrumentation } = await import('@opentelemetry/instrumentation-pg')
  registerInstrumentations({
    instrumentations: [
      new HttpInstrumentation({
        ignoreIncomingRequestHook: request => ASSETS.test(request.url ?? ''),
        // Only the path: a query string can hold an OAuth code or a token.
        requestHook: (span, request) => {
          if (!('url' in request) || typeof request.url !== 'string') return
          const path = request.url.split('?')[0] ?? ''
          span.setAttribute('http.target', path)
          const full = span as unknown as { attributes?: Attributes }
          const url = full.attributes?.['http.url']
          if (typeof url === 'string') span.setAttribute('http.url', url.split('?')[0] ?? '')
        },
        // The server calls GitHub and Postgres with fetch and pg: no client span of `http`.
        disableOutgoingRequestInstrumentation: true,
      }),
      new PgInstrumentation({
        // A query of a WebSocket message (no request span) makes no span.
        requireParentSpan: true,
        enhancedDatabaseReporting: false,
      }),
    ],
  })
  // `http` loads through `import` (ESM), which the require hook does not see: load it once with
  // `require`, so the instrumentation patches `http.Server` before the server starts. `pg` loads
  // through `require` (CommonJS), so the hook patches it.
  createRequire(import.meta.url)('node:http')
}

/**
 * Starts Benchdog Observe with the settings of `env` (main.ts and dev.ts). A wrong setting ends
 * the process with code 1, as a wrong setting of the server does.
 */
export async function observeFromEnv(env: Env): Promise<Observe | null> {
  try {
    return await startObserve(observeSettings(env))
  } catch (error) {
    console.error(`kb: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}

/** Puts the variation of a flag check on the active span: `feature_flag.<key>`. */
export function flagCheck(key: string, variation: string | null): void {
  otel?.flagChecked(key, variation)
}

/**
 * Sends a backend error as an issue: an exception on the active span (the request), or on a span
 * `kb.error` of its own when no span is active (a timer, the bus).
 */
export function reportError(error: unknown): void {
  if (!otel) return
  const exception = error instanceof Error ? error : new Error(String(error))
  const record = (span: import('@opentelemetry/api').Span) => {
    span.recordException(exception)
    span.setStatus({ code: SpanStatusCode.ERROR })
  }
  const active = trace.getActiveSpan()
  if (active?.isRecording()) return record(active)
  const span = trace.getTracer('lumberyard').startSpan('kb.error')
  record(span)
  span.end()
}

/**
 * A Hono middleware: the route of the request (`/api/orgs/:org/flags`) goes on the span of the
 * request, as `http.route` and in its name.
 */
export function observeRoute(): MiddlewareHandler {
  return async (c, next) => {
    await next()
    if (!otel) return
    const span = trace.getActiveSpan()
    if (!span?.isRecording()) return
    const route = routePath(c)
    span.setAttribute('http.route', route)
    span.updateName(`${c.req.method} ${route}`)
  }
}
