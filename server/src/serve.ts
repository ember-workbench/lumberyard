// The start of the server: `serve` for `npm start` (main.ts) and for a dev run (dev.ts) with fixed
// roles.
import { createKb } from './app.ts'
import { PgBus } from './bus.ts'
import { readConfig } from './config.ts'
import { openDb } from './db.ts'
import { reportError } from './observe.ts'
import type { Observe } from './observe.ts'
import type { RoleSource } from './org-roles.ts'

export interface ServeOptions {
  /** The roles of the configured tenant. Default: the teams of the GitHub org (ADR-0010). */
  roles?: RoleSource
  /** False: a publish uses GITHUB_TOKEN only, never a token of the GitHub App. */
  appPublish?: boolean
  /** Benchdog Observe, when KB_OTLP_ENDPOINT is set (main.ts starts it). Null: telemetry is off. */
  observe?: Observe | null
}

/** Starts the server, and stops it on SIGINT or SIGTERM. */
export async function serve(options: ServeOptions = {}): Promise<void> {
  const { observe = null, ...kbOptions } = options
  // The log lines in a request get its trace ids.
  observe?.patchConsole(console)
  const config = readConfig(process.env, message => console.warn(`kb: ${message}`))
  const db = await openDb(config)
  console.log(
    `kb: database ${config.databaseUrl ? 'Postgres' : config.dataDir ? `PGlite in ${config.dataDir}` : 'PGlite in memory'}`,
  )
  // KB_BUS=1: more than one process serves the rooms (ADR-0007).
  // Each backend error is an issue of Benchdog Observe (with telemetry on), and goes to the log.
  const onError = (error: unknown) => {
    reportError(error)
    console.error(error)
  }
  const bus = config.bus ? await PgBus.open({ db, onError }) : null
  const kb = await createKb({ config, db, bus, onError, ...kbOptions })
  const { url } = await kb.listen()
  console.log(
    `kb: index ${config.index} (${kb.index.loaded ? kb.index.index.pages.length : 'not loaded'} pages)`,
  )
  console.log(`kb: listening on ${url}`)

  process.on('SIGHUP', () => {
    kb.reload().then(
      () => console.log('kb: reloaded the index, people.json and the flags'),
      (error: unknown) => console.error('kb: the reload failed', error),
    )
  })
  let stopping = false
  const stop = () => {
    if (stopping) return
    stopping = true
    console.log('kb: stopping')
    kb.close()
      .then(() => bus?.close())
      .then(() => db.close())
      // The spans and the issues that are not sent yet.
      .then(() => observe?.shutdown())
      .then(
        () => process.exit(0),
        (error: unknown) => {
          console.error(error)
          process.exit(1)
        },
      )
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}

/** Starts the server; an error at the start ends the process with code 1. */
export function start(options: ServeOptions = {}): void {
  serve(options).catch((error: unknown) => {
    console.error(`kb: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
