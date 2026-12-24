// A whole server on a test database: the fixture index, the dev sign-in, and a small built app.
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createKb } from '../src/app.ts'
import type { Kb, KbOptions } from '../src/app.ts'
import { Signer } from '../src/auth.ts'
import { readConfig } from '../src/config.ts'
import type { Config, Env } from '../src/config.ts'
import type { Db } from '../src/db.ts'
import { fixedRoles } from '../src/org-roles.ts'
import type { KbUser } from '../src/types.ts'
import { FIXTURES, world } from './world.ts'

export const SECRET = 'a-test-secret-with-more-than-32-characters'
export const WEBHOOK_SECRET = 'a-webhook-secret'
export const APP_HTML = '<!doctype html><title>Lumberyard</title><div id="app"></div>\n'
export const APP_JS = 'console.log("kb")\n'

/** A folder like `app/dist`: index.html and one hashed asset. */
export async function appDist(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'kb-dist-'))
  await mkdir(join(dir, 'assets'))
  await writeFile(join(dir, 'index.html'), APP_HTML)
  await writeFile(join(dir, 'assets', 'app-1a2b3c.js'), APP_JS)
  return dir
}

export interface TestKb {
  kb: Kb
  config: Config
  errors: unknown[]
}

/**
 * A server on `db` with empty tables and the users Ana, Bo and Cy. Ana and Bo are editors of the
 * configured tenant (a fixed role source). Give `roles: undefined` for the roles of the GitHub org.
 */
export async function testKb(
  db: Db,
  env: Env = {},
  options: Partial<KbOptions> = {},
): Promise<TestKb> {
  await world(db)
  const config = readConfig({
    KB_SECRET: SECRET,
    KB_INDEX: join(FIXTURES, 'index.json'),
    KB_PEOPLE: join(FIXTURES, 'people.json'),
    KB_DEV_LOGIN: '1',
    KB_APP_DIST: await appDist(),
    KB_PUBLIC_URL: 'http://kb.test',
    KB_INDEX_RELOAD_SECONDS: '0',
    KB_PR_CHECK_SECONDS: '0',
    KB_PURGE_SECONDS: '0',
    GITHUB_APP_WEBHOOK_SECRET: WEBHOOK_SECRET,
    ...env,
  })
  const errors: unknown[] = []
  const kb = await createKb({
    config,
    db,
    log: () => {},
    onError: error => void errors.push(error),
    ...options,
    roles: 'roles' in options ? options.roles : fixedRoles({ ana: 'editor', bo: 'editor' }),
  })
  return { kb, config, errors }
}

/** The session cookie of a user, as the sign-in sets it. */
export const sessionOf = (user: KbUser) =>
  `kb_session=${new Signer(SECRET).sign('session', { u: user.id, e: Date.now() + 3_600_000 })}`
