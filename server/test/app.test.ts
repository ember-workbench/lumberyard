// The parts of the server that the other route tests do not reach: the errors of a route, the
// notes of the bus, the timers, the address, and the checks of the storage and the seed routes.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import * as Y from 'yjs'
import { createKb, isDocUpdate, presenceOf } from '../src/app.ts'
import type { Kb } from '../src/app.ts'
import type { Bus } from '../src/bus.ts'
import type { Db } from '../src/db.ts'
import { fixedRoles } from '../src/org-roles.ts'
import type { KbUser } from '../src/types.ts'
import { testDb } from './helpers.ts'
import { SECRET, sessionOf, testKb } from './kb.ts'
import { ADR, ANA, CY, PRD, fixtureCopy } from './world.ts'

const ORIGIN = 'http://kb.test'

let db: Db

before(async () => {
  db = await testDb()
})

after(async () => {
  await db.close()
})

function call(kb: Kb, path: string, user: KbUser | null = null, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  if (user) headers.set('cookie', sessionOf(user))
  if (init.method && init.method !== 'GET') headers.set('origin', ORIGIN)
  return kb.app.request(`${ORIGIN}${path}`, { ...init, headers })
}

/** The status, the title and the detail of an error answer. */
async function errorOf(answer: Response | Promise<Response>): Promise<unknown[]> {
  const response = await answer
  const { errors } = (await response.json()) as { errors: { title: string; detail?: string }[] }
  return [response.status, errors[0]?.title, errors[0]?.detail]
}

const fails = (message: string) => () => Promise.reject(new Error(message))

/** Waits until `check` gives true, or fails after 4 seconds. */
async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (check()) return
    await new Promise(r => setTimeout(r, 10))
  }
  assert.fail('in time')
}

/** A bus in memory that keeps the notes that the server sends. */
function memoryBus() {
  const sent: unknown[] = []
  let listener: (message: unknown) => void = () => {}
  const bus: Bus = {
    publish: async message => void sent.push(message),
    subscribe: given => {
      listener = given
      return () => (listener = () => {})
    },
    close: async () => {},
  }
  return { bus, sent, give: (message: unknown) => listener(message) }
}

describe('an error of a route', () => {
  it('gives 500 with no detail, and goes to onError', async () => {
    const { kb, errors } = await testKb(db)
    kb.repos.documents = fails('secret detail')
    assert.deepEqual(await errorOf(call(kb, '/api/documents', ANA)), [
      500,
      'Internal error',
      undefined,
    ])
    kb.index.served = fails('served')
    assert.equal((await call(kb, `/api/pages/${PRD}`)).status, 500)
    kb.index.file = fails('file')
    assert.equal((await call(kb, `/api/files/${PRD}/x.svg`)).status, 500)
    kb.publisher.start = fails('start')
    const publish = `/api/documents/${randomUUID()}/publish`
    assert.equal((await call(kb, publish, ANA, { method: 'POST' })).status, 500)
    const messages = ['secret detail', 'served', 'file', 'start']
    assert.deepEqual(
      errors.map(e => (e as Error).message),
      messages,
    )
  })

  it('gives 502 for a page whose file is gone, and 404 for a path that is not encoded well', async () => {
    const dir = await fixtureCopy()
    const { kb } = await testKb(db, { KB_INDEX: join(dir, 'index.json') })
    await rm(join(dir, 'pages'), { recursive: true })
    const [status, title, detail] = await errorOf(call(kb, `/api/pages/${PRD}`))
    assert.deepEqual([status, title], [502, 'Bad gateway'])
    assert.match(String(detail), /No file for/)
    assert.equal((await call(kb, '/api/files/millwork/%zz')).status, 404)
    await rm(dir, { recursive: true })
  })

  it('gives 404 for each route of a team that is not there, and for a note that is not there', async () => {
    const { kb } = await testKb(db)
    const id = randomUUID()
    for (const path of ['index', 'pages/x', 'files/x', 'threads', 'documents', `documents/${id}`])
      assert.equal((await call(kb, `/api/orgs/gone/${path}`, ANA)).status, 404, path)
    for (const path of ['flags', 'livery', `livery/logo/${'0'.repeat(64)}`, 'storage'])
      assert.equal((await call(kb, `/api/orgs/gone/${path}`, ANA)).status, 404, path)
    const post = { method: 'POST' }
    assert.equal((await call(kb, `/api/orgs/gone/documents/${id}/publish`, ANA, post)).status, 404)
    assert.equal((await call(kb, '/api/documents/1/publish', ANA, post)).status, 404)
    assert.equal((await call(kb, '/api/documents/1', ANA)).status, 404)
    assert.equal((await call(kb, `/api/documents/${id}`, ANA)).status, 404)
  })
})

describe('the hooks of Dovetail', () => {
  it('put the name of the signed-in user in the presence', () => {
    assert.equal(presenceOf(null, {}), false)
    assert.deepEqual(presenceOf(ANA, { page: 'x' }), { page: 'x' })
    const { id, name, login, avatarUrl } = ANA
    assert.deepEqual(presenceOf(ANA, { user: { name: 'Bo', colour: 'red' }, page: 'x' }), {
      user: { id, name, login, avatarUrl, colour: 'red' },
      page: 'x',
    })
  })

  it('take a Yjs update for the body of a note or a file only', () => {
    const update = Y.encodeStateAsUpdate(new Y.Doc())
    for (const room of [`acme/doc:${randomUUID()}`, 'acme/file:plan-1']) {
      assert.equal(isDocUpdate(update, room, 'body'), true)
      assert.equal(isDocUpdate(update, room, 'other'), false)
      assert.equal(isDocUpdate(new Uint8Array([9, 9, 9]), room, 'body'), false)
    }
    for (const other of ['acme/kb', `acme/page:${PRD}`, 'nothing', 'acme/doc:1', 'acme/file:'])
      assert.equal(isDocUpdate(update, other, 'body'), false, other)
  })
})

describe('the storage routes', () => {
  const put = (kb: Kb, body: string) =>
    call(kb, '/api/orgs/acme-labs/storage/database', CY, { method: 'PUT', body })

  it('check the provider and the URL, and move back to the hosted database', async () => {
    const connectTeamDatabase = () => ({ ...db, query: fails('x') as never, close: async () => {} })
    const { kb, errors } = await testKb(db, { KB_DATABASE_KEY: SECRET }, { connectTeamDatabase })
    const acme = await kb.tenants.store.upsertInstalled({
      installationId: 601,
      accountId: 9101,
      account: 'Acme-Labs',
      accountType: 'Organization',
    })
    await kb.tenants.store.setMembership(acme.id, CY.id, 'owner')
    assert.deepEqual(await errorOf(put(kb, '{')), [422, 'Not valid', 'provider is url or hosted.'])
    assert.deepEqual(await errorOf(put(kb, '{"provider":"url"}')), [
      422,
      'Not valid',
      'url is a postgres URL.',
    ])
    const url = 'postgres://u:p@db.example.com/kb'
    assert.deepEqual(await errorOf(put(kb, JSON.stringify({ provider: 'url', url }))), [
      422,
      'Cannot link',
      'Lumberyard cannot connect to this database.',
    ])
    const back = await put(kb, '{"provider":"hosted"}')
    assert.equal(back.status, 202)
    assert.deepEqual(await back.json(), {
      org: 'acme-labs',
      database: { provider: 'hosted', state: 'unlinking' },
    })
    const patch = { method: 'PATCH', body: '{' }
    assert.equal((await call(kb, '/api/orgs/acme-labs/storage', CY, patch)).status, 422)
    assert.deepEqual(errors, [])
  })
})

describe('the seed routes', () => {
  it('check each field of the body', async () => {
    const secret = 'a-load-secret-with-more-than-32-characters'
    const { kb } = await testKb(db, { KB_LOAD_SECRET: secret })
    const post = (action: string, body: string) =>
      call(kb, `/api/load/${action}`, null, {
        method: 'POST',
        headers: { authorization: `Bearer ${secret}` },
        body,
      })
    assert.equal((await post('other', '{}')).status, 404)
    const prefix = 'The prefix is 1 to 20 lower-case letters and digits.'
    const bad = [
      ['{', prefix],
      ['{"prefix":1}', prefix],
      ['{"prefix":"a"}', 'tenants and people are numbers.'],
      ['{"prefix":"a","tenants":1,"people":"x"}', 'tenants and people are numbers.'],
      ['{"prefix":"a","tenants":1,"logins":"ana"}', 'logins is a list of logins.'],
      ['{"prefix":"a","tenants":1,"logins":[1]}', 'logins is a list of logins.'],
    ]
    for (const [body = '', title] of bad)
      assert.deepEqual(await errorOf(post('seed', body)), [400, title, undefined], body)
    const made = await post('seed', '{"prefix":"a","tenants":1}')
    assert.equal(((await made.json()) as { people: number }).people, 10, 'the default')
    await post('remove', '{"prefix":"a"}')
  })
})

describe('the notes of the bus', () => {
  it('load the index again, forget a tenant, and skip the notes of the instance', async () => {
    const dir = await fixtureCopy()
    const file = join(dir, 'index.json')
    const { bus, give } = memoryBus()
    const work: Promise<unknown>[] = []
    const logs: string[] = []
    const { config } = await testKb(db, { KB_INDEX: file })
    const errors: unknown[] = []
    const kb = await createKb({
      config,
      db,
      bus,
      log: line => void logs.push(line),
      onError: error => void errors.push(error),
      waitUntil: given => void work.push(given),
    })
    const index = JSON.parse(await readFile(file, 'utf8')) as { pages: { sha256: string }[] }
    for (const page of index.pages) page.sha256 = 'new'
    await writeFile(file, JSON.stringify(index))

    give({ from: kb.instance, kind: 'reload' })
    for (const other of [{ kind: 'other' }, { kind: 'index' }, { kind: 'tenant', slug: 1 }])
      give({ from: 'other', ...other })
    assert.equal(work.length, 0)
    give({ from: 'other', kind: 'reload' })
    await Promise.all(work)
    assert.equal(kb.index.page(ADR)?.sha256, 'new')
    assert.deepEqual(logs, ['The index changed: 2 page(s).'])

    const home = await kb.tenants.configured()
    give({ from: 'other', kind: 'index', tenant: 'gh-1' })
    give({ from: 'other', kind: 'tenant', slug: 'ember-workbench' })
    await Promise.all(work)
    assert.notEqual(await kb.tenants.configured(), home)
    assert.deepEqual(errors, [])
    await kb.close()
    await rm(dir, { recursive: true })
  })

  it('give an error of the bus to onError, and tell the other instances of a new setting', async () => {
    const { bus, sent } = memoryBus()
    const { kb, errors } = await testKb(
      db,
      {},
      { bus, roles: fixedRoles({ ana: 'owner' }), waitUntil: () => {} },
    )
    const patch = { method: 'PATCH', body: '{"record":"claude"}' }
    assert.equal((await call(kb, '/api/storage', ANA, patch)).status, 200)
    assert.deepEqual(sent, [{ from: kb.instance, kind: 'tenant', slug: 'ember-workbench' }])
    bus.publish = fails('the bus is down')
    await call(kb, '/api/storage', ANA, patch)
    await until(() => errors.length === 1)
    await kb.close()
  })
})

describe('a server that listens', () => {
  it('gives a URL that a browser on the machine can open, and can start one time', async () => {
    const urls: [string, RegExp][] = [
      ['0.0.0.0', /^http:\/\/localhost:\d+$/],
      ['127.0.0.1', /^http:\/\/127\.0\.0\.1:\d+$/],
      ['::1', /^http:\/\/\[::1\]:\d+$/],
    ]
    for (const [host, url] of urls) {
      const { kb } = await testKb(db)
      const listening = await kb.listen(0, host).catch(() => null)
      // A machine with no IPv6 has no ::1.
      if (host !== '::1' || listening) assert.match(listening?.url ?? '', url)
      assert.equal(kb.httpServer(), kb.httpServer())
      await kb.close()
    }
  })

  it('runs the timers, and gives an error of a timer to onError', async () => {
    const dir = await fixtureCopy()
    const env = { KB_INDEX: join(dir, 'index.json'), KB_INDEX_RELOAD_SECONDS: '1' }
    const { kb, errors } = await testKb(db, env)
    kb.repos.threads = fails('no database')
    await until(() => errors.length > 0)
    assert.equal((errors[0] as Error).message, 'no database')
    await kb.close()
    await rm(dir, { recursive: true })
  })
})
