// The storage modes (PRD Storage and Hosting Modes, FR-1 and FR-2): the record setting of a
// tenant, KB_RECORD of an own deploy, and the storage route of an owner.
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { after, before, beforeEach, describe, it } from 'node:test'
import type { Kb } from '../src/app.ts'
import { readConfig } from '../src/config.ts'
import type { Config } from '../src/config.ts'
import type { Db } from '../src/db.ts'
import { fixedRoles } from '../src/org-roles.ts'
import { allowSync, recordOf } from '../src/record.ts'
import type { Tenant } from '../src/tenants.ts'
import type { KbUser } from '../src/types.ts'
import { testDb } from './helpers.ts'
import { SECRET, sessionOf, testKb } from './kb.ts'
import { ANA, CY } from './world.ts'

const ORIGIN = 'http://kb.test'
const ACME = {
  installationId: 601,
  accountId: 9101,
  account: 'Acme-Labs',
  accountType: 'Organization' as const,
}

let db: Db

before(async () => {
  db = await testDb()
})

after(async () => {
  await db.close()
})

describe('the AI keys (NFR-2)', () => {
  it('reads no Anthropic, OpenAI or other AI key: Claude runs in the plan of the team', async () => {
    const src = new URL('../src/', import.meta.url)
    const files = (await readdir(src, { recursive: true })).filter(name => name.endsWith('.ts'))
    const names: string[] = []
    for (const file of files) {
      const source = await readFile(new URL(file, src), 'utf8')
      for (const [name] of source.matchAll(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g))
        names.push(`${file}: ${name}`)
    }
    assert.ok(names.includes('config.ts: DATABASE_URL'), 'the test reads the names of the settings')
    assert.deepEqual(
      names.filter(name => /ANTHROPIC|OPENAI|AI_KEY|CLAUDE_API/.test(name)),
      [],
    )
  })
})

describe('KB_RECORD', () => {
  const base = { KB_SECRET: SECRET, KB_INDEX: 'index.json' }

  it('is null when it is not set: each tenant has its own setting', () => {
    assert.equal(readConfig(base).record, null)
  })

  it('takes postgres or claude', () => {
    assert.equal(readConfig({ ...base, KB_RECORD: 'postgres' }).record, 'postgres')
    assert.equal(readConfig({ ...base, KB_RECORD: ' Claude ' }).record, 'claude')
  })

  it('stops the start for another value', () => {
    assert.throws(() => readConfig({ ...base, KB_RECORD: 'paper' }), {
      message: 'KB_RECORD must be postgres or claude.',
    })
  })
})

describe('the record setting', () => {
  let kb: Kb
  let config: Config
  let acme: Tenant

  function call(path: string, user: KbUser | null, init: RequestInit = {}) {
    const headers = new Headers(init.headers)
    if (user) headers.set('cookie', sessionOf(user))
    if (init.method && init.method !== 'GET') {
      headers.set('origin', ORIGIN)
      headers.set('content-type', 'application/json')
    }
    return kb.app.request(`${ORIGIN}${path}`, { ...init, headers })
  }

  const patch = (user: KbUser | null, body: unknown) =>
    call('/api/orgs/acme-labs/storage', user, { method: 'PATCH', body: JSON.stringify(body) })

  async function start(env = {}) {
    ;({ kb, config } = await testKb(db, env))
    acme = await kb.tenants.store.upsertInstalled(ACME)
    await kb.tenants.store.setRepos(acme.id, [
      { repo: 'Acme-Labs/widgets', repoId: 1, private: true },
    ])
  }

  beforeEach(() => start())

  it('is claude for a new tenant, so each tenant of today stays in M-2', async () => {
    assert.equal(acme.record, 'claude')
    assert.equal(recordOf(acme, config), 'claude')
    assert.equal(allowSync(acme, config), true)
  })

  it('lets an owner change it, and then the sync stops', async () => {
    await kb.tenants.store.setMembership(acme.id, CY.id, 'owner')
    const answer = await patch(CY, { record: 'postgres' })
    assert.equal(answer.status, 200)
    assert.deepEqual(await answer.json(), { org: 'acme-labs', record: 'postgres' })
    const now = await kb.tenants.store.byId(acme.id)
    assert.ok(now)
    assert.equal(now.record, 'postgres')
    assert.equal(allowSync(now, config), false)
    assert.equal((await patch(CY, { record: 'claude' })).status, 200)
    assert.equal((await kb.tenants.store.byId(acme.id))?.record, 'claude')
  })

  it('refuses an editor and a member with 403, and hides the tenant from a stranger', async () => {
    for (const role of ['editor', 'member'] as const) {
      await kb.tenants.store.setMembership(acme.id, CY.id, role)
      kb.tenants.forget('acme-labs')
      assert.equal((await patch(CY, { record: 'postgres' })).status, 403, role)
    }
    assert.equal((await patch(ANA, { record: 'postgres' })).status, 404)
    assert.equal((await patch(null, { record: 'postgres' })).status, 404)
    assert.equal((await kb.tenants.store.byId(acme.id))?.record, 'claude')
  })

  it('answers 409 to a link of a database to the configured tenant, which has DATABASE_URL', async () => {
    const env = { KB_DATABASE_KEY: SECRET }
    const connectTeamDatabase = () => ({ ...db, close: async () => {} })
    ;({ kb } = await testKb(db, env, { roles: fixedRoles({ ana: 'owner' }), connectTeamDatabase }))
    const answer = await call('/api/storage/database', ANA, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'url', url: 'postgres://u:p@db.example.com/kb' }),
    })
    assert.equal(answer.status, 409)
  })

  it('refuses a body over 1 MB with 413, before it reads the end', async () => {
    await kb.tenants.store.setMembership(acme.id, CY.id, 'owner')
    const routes = [
      ['PATCH', 'storage'],
      ['PUT', 'storage/database'],
      ['PUT', 'livery'],
    ]
    for (const [method = '', path] of routes) {
      let read = 0
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (++read > 40) controller.close()
          else controller.enqueue(new Uint8Array(1024 * 1024))
        },
      })
      const init = { method, body, duplex: 'half' }
      const answer = await call(`/api/orgs/acme-labs/${path}`, CY, init)
      assert.equal(answer.status, 413, path)
      assert.ok(read < 5, `${path}: ${read} MB`)
    }
  })

  it('refuses a value that is not postgres or claude', async () => {
    await kb.tenants.store.setMembership(acme.id, CY.id, 'owner')
    assert.equal((await patch(CY, { record: 'paper' })).status, 422)
    assert.equal((await patch(CY, {})).status, 422)
  })

  it('follows KB_RECORD on an own deploy, and the route answers 409', async () => {
    await start({ KB_RECORD: 'postgres' })
    assert.equal(recordOf(acme, config), 'postgres', 'KB_RECORD wins over the column')
    assert.equal(allowSync(acme, config), false)
    await kb.tenants.store.setMembership(acme.id, CY.id, 'owner')
    assert.equal((await patch(CY, { record: 'claude' })).status, 409)
  })

  it('gives the record setting of each tenant in /api/me', async () => {
    await kb.tenants.store.setMembership(acme.id, CY.id, 'owner')
    await patch(CY, { record: 'postgres' })
    const me = (await (await call('/api/me', CY)).json()) as {
      meta: { tenants: { org: string; record: string }[] }
    }
    const records = Object.fromEntries(me.meta.tenants.map(t => [t.org, t.record]))
    assert.deepEqual(records, { 'ember-workbench': 'claude', 'acme-labs': 'postgres' })
  })
})
