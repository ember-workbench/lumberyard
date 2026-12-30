// What Lumberyard takes from the app that shows it. Lumberyard alone gives its own
// (services/lumberyard-host.ts). A host app that mounts `@lumberyard-ts/engine` gives a service
// `lumberyard-host` of this shape. `packages/engine` publishes this file as its types: keep it
// free of imports.

/** Benchdog Observe in the browser. An empty endpoint: it is off. */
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

export interface LumberyardHost {
  /** The path before each path of the server (`/api/…`, `/dovetail/…`), or `''`. No end slash. */
  readonly api: string
  /** The URL path of the app, with an end slash: `/`, or the path of the engine in the host. */
  readonly root: string
  /** Where a person signs in. */
  readonly signInUrl: string
  /**
   * Signs the person out of the host, and of the Lumberyard server when that has a cookie of its
   * own. It must end with a page load: the live client of the person is in memory. With none,
   * Lumberyard signs out on its own server, and loads the app again.
   */
  signOut?(): Promise<void>
  /**
   * The slug of the team that a guest sees at `root`: the `KB_TENANT` of the server. A signed-in
   * person goes to the configured team, which the server names.
   */
  readonly team?: string
  /**
   * The name of the IndexedDB database of the writes that wait. The default is `lumberyard`. A
   * host can have other Dovetail clients in the same origin.
   */
  readonly database?: string
  /** Shows the dev sign-in form (`POST /auth/dev`). Only in development and tests. */
  readonly devLogin?: boolean
  /**
   * With none, Lumberyard sends no RUM: a host has its own. RUM watches the full page, so it also
   * sends the routes of the host after the first visit.
   */
  readonly observe?: ObserveConfig
}
