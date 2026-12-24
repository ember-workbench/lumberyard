// The settings of the server, from the environment. README.md has the table of the variables.
import { randomBytes } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseApiTokens } from './api-tokens.ts'
import { observeSettings } from './observe.ts'
import type { ObserveSettings } from './observe.ts'
import { isRecord } from './record.ts'
import type { RecordSetting } from './record.ts'
import type { ApiToken } from './api-tokens.ts'
import { RESERVED_SLUGS, SLUG } from './tenants.ts'

export interface Config {
  port: number
  host: string
  /** The origin of the app, for the OAuth callback and the origin check. Null: the Host header. */
  publicUrl: string | null
  secret: string
  /** `KB_TENANT`: the slug of the configured tenant (the URL segment of KB_INDEX). */
  tenant: string
  /** `KB_INDEX`: a path or a URL of `index.json`. */
  index: string
  /** The folder that each local page must be in. Null: the folder of `index.json`. */
  pagesRoot: string | null
  people: string | null
  /** `KB_GITHUB_ORG`: the GitHub org whose teams give the roles of the configured tenant. */
  githubOrg: string
  /** `KB_TEAM_PREFIX`: the start of the team slugs of Lumberyard in that org. */
  teamPrefix: string
  /** `KB_API_TOKENS`: the read-only tokens of the agents (their sha256). */
  apiTokens: ApiToken[]
  publicComments: boolean
  devLogin: boolean
  databaseUrl: string | null
  /**
   * `KB_DATABASE_LISTEN_URL`, else `DATABASE_URL_UNPOOLED` (Neon on Vercel): a direct connection
   * for the LISTEN of the bus. Null: `DATABASE_URL`.
   */
  databaseListenUrl: string | null
  /** `KB_BUS=1`: the instances share the changes of the rooms and of the index (ADR-0007). */
  bus: boolean
  /** `CRON_SECRET`: the bearer token of the cron routes. Null: no cron routes. */
  cronSecret: string | null
  /**
   * `KB_LOAD_SECRET`: the bearer token of the seed routes of the load test (`/api/load/*`). Null:
   * no seed routes. Remove it after the test.
   */
  loadSecret: string | null
  /** `KB_LOAD_FIXTURES`: the fixture folder of the seed. Null: `test/fixtures`. */
  loadFixtures: string | null
  dataDir: string | null
  github: { clientId: string | null; clientSecret: string | null }
  githubToken: string | null
  /** `GITHUB_APP_WEBHOOK_SECRET`: the secret of the webhook of the Lumberyard GitHub App. */
  githubAppWebhookSecret: string | null
  /** The Lumberyard GitHub App, for the roles and the install tokens. Null: not set up. */
  githubApp: { appId: string; privateKey: string; slug: string | null } | null
  workbenchRepo: string
  workbenchDir: string
  flags: string | null
  /**
   * `KB_RECORD`: the record setting of each tenant of an own deploy (ADR-0008). Null: each tenant
   * has its own setting, which an owner changes.
   */
  record: RecordSetting | null
  /**
   * `KB_DATABASE_KEY`: the key that seals the URL of each team database (ADR-0008). Null: an owner
   * cannot link a team database.
   */
  databaseKey: string | null
  /** The built app (`app/dist`). */
  appDist: string
  /** Seconds between two loads of the index. 0: only at the start and on SIGHUP. */
  indexReloadSeconds: number
  /** Seconds between two checks of the open pull requests. 0: no check. */
  prCheckSeconds: number
  /** Seconds between two purges of the uninstalled tenants. 0: no purge. */
  purgeSeconds: number
  /**
   * Benchdog Observe (`observe.ts`): `KB_OTLP_ENDPOINT`, `KB_OTLP_ENVIRONMENT` and `KB_RELEASE`.
   * No endpoint: telemetry is off.
   */
  observe: ObserveSettings
}

export type Env = Record<string, string | undefined>

const SERVER_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const DEFAULT_APP_DIST = resolve(SERVER_DIR, '../app/dist')
export const DEFAULT_WORKBENCH_REPO = 'joegaudet/joegaudet.github.io'
export const DEFAULT_GITHUB_ORG = 'Ember-Workbench'
export const DEFAULT_TEAM_PREFIX = 'lumberyard-'

const text = (value: string | undefined): string | null => {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

const flag = (value: string | undefined): boolean =>
  ['1', 'true', 'yes'].includes(value?.trim().toLowerCase() ?? '')

function whole(name: string, value: string | undefined, fallback: number, max: number): number {
  const given = text(value)
  if (given === null) return fallback
  const n = Number(given)
  if (!Number.isInteger(n) || n < 0 || n > max)
    throw new Error(`${name} must be a whole number from 0 to ${max}.`)
  return n
}

function tenantSlug(value: string | undefined): string {
  const given = text(value)?.toLowerCase() ?? 'ember-workbench'
  if (!SLUG.test(given)) throw new Error('KB_TENANT must be a GitHub login: letters, digits and -.')
  if (RESERVED_SLUGS.has(given))
    throw new Error(`KB_TENANT cannot be ${given}: the server or the app has this path.`)
  return given
}

function githubOrg(value: string | undefined): string {
  const given = text(value) ?? DEFAULT_GITHUB_ORG
  if (!SLUG.test(given.toLowerCase()))
    throw new Error('KB_GITHUB_ORG must be a GitHub org login: letters, digits and -.')
  return given
}

function teamPrefix(value: string | undefined): string {
  const given = text(value)?.toLowerCase() ?? DEFAULT_TEAM_PREFIX
  if (!/^[a-z0-9][a-z0-9_-]{0,59}$/.test(given))
    throw new Error('KB_TEAM_PREFIX must be the start of a team slug: letters, digits, - and _.')
  return given
}

function recordSetting(value: string | undefined): RecordSetting | null {
  const given = text(value)?.toLowerCase() ?? null
  if (given === null) return null
  if (!isRecord(given)) throw new Error('KB_RECORD must be postgres or claude.')
  return given
}

function origin(value: string | undefined): string | null {
  const given = text(value)
  if (given === null) return null
  if (!URL.canParse(given)) throw new Error('KB_PUBLIC_URL is not a URL.')
  const url = new URL(given)
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new Error('KB_PUBLIC_URL must be http or https.')
  return url.origin
}

/**
 * The config of the environment. Throws when a value is wrong. `warn` gets each warning: a
 * secret made at the start, for example.
 */
export function readConfig(env: Env, warn: (message: string) => void = () => {}): Config {
  const production = env['NODE_ENV'] === 'production'
  const devLogin = flag(env['KB_DEV_LOGIN'])
  if (devLogin && production)
    throw new Error('KB_DEV_LOGIN must not be set when NODE_ENV=production.')

  let secret = text(env['KB_SECRET'])
  if (secret === null) {
    if (production)
      throw new Error('Set KB_SECRET (at least 32 characters) when NODE_ENV=production.')
    secret = randomBytes(32).toString('base64url')
    warn('KB_SECRET is not set: the server made one. Each restart signs out each user.')
  }
  if (secret.length < 32) throw new Error('KB_SECRET must have at least 32 characters.')
  // A production server on PGlite in memory loses each comment at a restart (the Docker image).
  if (production && text(env['DATABASE_URL']) === null && text(env['KB_DATA_DIR']) === null)
    throw new Error('Set DATABASE_URL when NODE_ENV=production: the Postgres URL of the data.')

  const databaseKey = text(env['KB_DATABASE_KEY'])
  if (databaseKey !== null && databaseKey.length < 32)
    throw new Error('KB_DATABASE_KEY must have at least 32 characters.')

  const loadSecret = text(env['KB_LOAD_SECRET'])
  if (loadSecret !== null && loadSecret.length < 32)
    throw new Error('KB_LOAD_SECRET must have at least 32 characters.')

  const index = text(env['KB_INDEX'])
  if (index === null) throw new Error('Set KB_INDEX: the path or the URL of index.json.')

  const workbenchRepo = text(env['KB_WORKBENCH_REPO']) ?? DEFAULT_WORKBENCH_REPO
  if (!/^[\w.-]+\/[\w.-]+$/.test(workbenchRepo))
    throw new Error('KB_WORKBENCH_REPO must be owner/name.')
  const workbenchDir = (text(env['KB_WORKBENCH_DIR']) ?? '').replace(/^\/+|\/+$/g, '')
  if (workbenchDir.split('/').some(part => part === '..' || part === '.'))
    throw new Error('KB_WORKBENCH_DIR must be a folder of the repo, with no . or .. in it.')

  // ADR-0010: the roles come from the teams of the org. An old deploy must not keep a second list.
  if (env['KB_EDITORS'] !== undefined)
    throw new Error(
      'Remove KB_EDITORS. The roles of the configured tenant come from the teams of the GitHub ' +
        'org KB_GITHUB_ORG (ADR-0010): add each editor to the team <KB_TEAM_PREFIX>editors, ' +
        'for example lumberyard-editors.',
    )
  const org = githubOrg(env['KB_GITHUB_ORG'])
  const prefix = teamPrefix(env['KB_TEAM_PREFIX'])

  const github = {
    clientId: text(env['GITHUB_CLIENT_ID']),
    clientSecret: text(env['GITHUB_CLIENT_SECRET']),
  }
  if ((github.clientId === null) !== (github.clientSecret === null))
    throw new Error('Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET together.')
  if (github.clientId === null && !devLogin)
    warn('GITHUB_CLIENT_ID is not set: nobody can sign in.')
  const appId = text(env['GITHUB_APP_ID'])
  const privateKey = text(env['GITHUB_APP_PRIVATE_KEY'])
  if ((appId === null) !== (privateKey === null))
    throw new Error('Set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY together.')
  if (appId !== null && !/^\d+$/.test(appId)) throw new Error('GITHUB_APP_ID must be a number.')
  const githubApp =
    appId !== null && privateKey !== null
      ? { appId, privateKey, slug: text(env['GITHUB_APP_SLUG']) }
      : null
  if (githubApp === null)
    warn(
      'GITHUB_APP_ID is not set: the server cannot read the teams of KB_GITHUB_ORG, and the ' +
        'roles of the installed tenants come from the database only.',
    )
  const githubToken = text(env['GITHUB_TOKEN'])
  if (githubToken === null && githubApp === null)
    warn('GITHUB_TOKEN is not set: a publish answers 503.')

  return {
    port: whole('PORT', env['PORT'], 8787, 65535),
    host: text(env['HOST']) ?? '0.0.0.0',
    publicUrl: origin(env['KB_PUBLIC_URL']),
    secret,
    tenant: tenantSlug(env['KB_TENANT']),
    index,
    pagesRoot: text(env['KB_PAGES_ROOT']),
    people: text(env['KB_PEOPLE']),
    githubOrg: org,
    teamPrefix: prefix,
    apiTokens: parseApiTokens(env['KB_API_TOKENS']),
    publicComments: flag(env['KB_PUBLIC_COMMENTS']),
    devLogin,
    databaseUrl: text(env['DATABASE_URL']),
    databaseListenUrl: text(env['KB_DATABASE_LISTEN_URL']) ?? text(env['DATABASE_URL_UNPOOLED']),
    bus: flag(env['KB_BUS']),
    cronSecret: text(env['CRON_SECRET']),
    loadSecret,
    loadFixtures: text(env['KB_LOAD_FIXTURES']),
    dataDir: text(env['KB_DATA_DIR']),
    github,
    githubToken,
    githubAppWebhookSecret: text(env['GITHUB_APP_WEBHOOK_SECRET']),
    githubApp,
    workbenchRepo,
    workbenchDir,
    flags: text(env['KB_FLAGS']),
    record: recordSetting(env['KB_RECORD']),
    databaseKey,
    appDist: text(env['KB_APP_DIST']) ?? DEFAULT_APP_DIST,
    indexReloadSeconds: whole(
      'KB_INDEX_RELOAD_SECONDS',
      env['KB_INDEX_RELOAD_SECONDS'],
      300,
      86400,
    ),
    prCheckSeconds: whole('KB_PR_CHECK_SECONDS', env['KB_PR_CHECK_SECONDS'], 300, 86400),
    purgeSeconds: whole('KB_PURGE_SECONDS', env['KB_PURGE_SECONDS'], 86400, 7 * 86400),
    observe: observeSettings(env),
  }
}
