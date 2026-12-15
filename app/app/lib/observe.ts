// Benchdog Observe in the browser (`@benchdog-ts/rum`): page views, errors, web vitals, and the
// fetch spans and interaction spans of the app. It sends OTLP/HTTP JSON to the Collector of the
// app config (`observe.endpoint`). With no endpoint (a test, a development run, the demo), RUM
// does not start and sends nothing.
//
// Consent: the pages are public, and a reader is often not signed in. The app shows no consent
// banner, so the consent is the cookieless mode for each reader, signed in or not (OBSERVE.md
// section 3.2): page views, web vitals and errors go out with no id, and spans and events do not
// go out. The SDK keeps no id (no cookie, no localStorage, no sessionStorage). There is no session
// replay.
import { createConsent } from '@benchdog-ts/client'
import type { Consent } from '@benchdog-ts/client'
import { createRum } from '@benchdog-ts/rum'
import type { Rum, RumOptions } from '@benchdog-ts/rum'

/** `service.name` of the app. The server is `lumberyard-server`. */
export const RUM_SERVICE = 'lumberyard-app'

/** The `observe` part of the app config (config/environment.js). */
export interface ObserveConfig {
  /** The OTLP/HTTP base URL of the Collector. Empty: RUM is off. */
  endpoint: string
  /** The only page origin that sends. Empty or missing: each origin. */
  origin?: string
  /** The Benchdog environment of each record. */
  environment: string
  /** `service.version`: the git sha of the build, when the build has it. */
  release?: string
}

/**
 * The redaction rules of RUM (OBSERVE.md section 4). An error message can hold the text of a page
 * or a note (ProseMirror puts 50 characters of the content in some messages), so the message is
 * masked, and so is the first line of the stack (`TypeError: <message>`). The type and the frames
 * stay. The other rules mask tokens, keys and email addresses in each value.
 */
export const RUM_RULES: NonNullable<RumOptions['rules']> = {
  redact: [
    { id: 'message', keys: ['message'], action: 'mask' },
    { id: 'stack-message', pattern: '[A-Za-z]*(?:Error|Exception): [^\\n]*', action: 'mask' },
    { id: 'keys', detect: ['jwt', 'api_key', 'email'], action: 'mask' },
    {
      id: 'query',
      pattern: '(?:code|state|token|access_token|secret|key|password|sig|signature)=[^&#\\s"]+',
      action: 'mask',
    },
  ],
}

/**
 * The consent of each reader: the cookieless mode, always. It reads and keeps no choice (no
 * storage), sends nothing to a consent log, and does not call Google Consent Mode.
 */
export function cookielessConsent(): Consent {
  return createConsent({
    mode: 'opt-in',
    storage: null,
    session: null,
    gtag: null,
    gpc: true,
    fetch: () => Promise.reject(new Error('Lumberyard has no consent log.')),
  })
}

/**
 * Starts RUM, or gives null with no endpoint, or on a page origin that is not `config.origin`. `options` is for the tests (a transport). The
 * requests to the page origin (the server) get `traceparent`. Other origins do not.
 */
export function startRum(config: ObserveConfig, options: Partial<RumOptions> = {}): Rum | null {
  if (!config.endpoint) return null
  // A build of the image on another host does not send to the Collector of Ember Workbench.
  if (config.origin && globalThis.location?.origin !== config.origin) return null
  return createRum({
    endpoint: config.endpoint,
    service: RUM_SERVICE,
    environment: config.environment,
    ...(config.release ? { release: config.release } : {}),
    consent: cookielessConsent(),
    rules: RUM_RULES,
    ...options,
  })
}
