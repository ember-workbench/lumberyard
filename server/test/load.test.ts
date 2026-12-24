// The test tenants and the clients of the load test (NFR-6): the seed makes tenants whose people
// sign in with a signed cookie, the clients write comments over the WebSocket, and the remove
// deletes it all.
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import type { Kb } from '../src/app.ts'
import type { Db } from '../src/db.ts'
import { tenantDb } from '../src/db.ts'
import { fixtureRepo, percentile, removeSeed, runLoad, seed, sessionCookie } from '../src/load.ts'
import { CONFIGURED_TENANT } from '../src/tenant-hub.ts'
import { APP_KEY } from './fake-github-app.ts'
import { testDb } from './helpers.ts'
import { SECRET, testKb } from './kb.ts'
import { FIXTURES } from './world.ts'

const PAGE = 'millwork/prd/2026-11-20-codegen'
// The deploy has the GitHub App, so it has the index of each installed tenant. The seeded tenants
// have no install, so no request goes to GitHub. A deploy with no GitHub App has the pages of the
// seed too.
const ENV = {
  GITHUB_APP_ID: '12345',
  GITHUB_APP_PRIVATE_KEY: APP_KEY.pem.replace(/\n/g, '\\n'),
  GITHUB_APP_SLUG: 'lumberyard',
}
const noGitHub = async (input: RequestInfo | URL) => {
  throw new Error(`no request to GitHub: ${String(input)}`)
}

let db: Db

before(async () => {
  db = await testDb()
})

after(async () => {
  await db.close()
})

describe('the seed of the load test', () => {
  it('refuses a count of tenants that is not a whole number from 1 to 99', async () => {
    const files = await fixtureRepo(FIXTURES)
    for (const tenants of [0, 100, 1.5, Number.NaN])
      await assert.rejects(seed(db, { prefix: 'load', tenants, files }), /Seed 1 to 99 tenants/)
  })

  it('makes tenants whose people read their own tenant only, and removes them', async t => {
    const { kb } = await testKb(db, ENV, { fetch: noGitHub })
    t.after(() => kb.close())
    const files = await fixtureRepo(FIXTURES)
    const made = await seed(db, { prefix: 'load', tenants: 2, people: 2, files })
    assert.deepEqual(
      made.tenants.map(t => t.slug),
      ['load-01', 'load-02'],
    )
    assert.ok(made.pages.includes(PAGE), made.pages.join(', '))
    const [one, two] = made.tenants
    assert.ok(one && two)
    const cookie = sessionCookie(SECRET, one.people[0]!.id)
    const me = await kb.app.request('http://kb.test/api/me', { headers: { cookie } })
    assert.equal(me.status, 200)
    const tenants = ((await me.json()) as { meta: { tenants: { org: string; role: string }[] } })
      .meta.tenants
    assert.deepEqual(
      tenants.filter(t => t.org.startsWith('load-')),
      [{ ...tenants.find(t => t.org === 'load-01'), org: 'load-01', role: 'editor' }],
    )
    const index = await kb.app.request('http://kb.test/api/orgs/load-01/index', {
      headers: { cookie },
    })
    assert.equal(index.status, 200)
    const pages = ((await index.json()) as { pages: { id: string }[] }).pages.map(p => p.id)
    assert.deepEqual(pages, made.pages)
    const other = await kb.app.request('http://kb.test/api/orgs/load-02/index', {
      headers: { cookie },
    })
    assert.equal(other.status, 404, 'a private tenant does not tell a stranger that it exists')

    assert.equal(await removeSeed(db, 'load'), 2)
    const { rows } = await db.query("select id from users where id like 'seed:%'")
    assert.deepEqual(rows, [])
    const { rows: kept } = await db.query('select id from tenants')
    assert.deepEqual(
      kept.map(r => r['id']),
      [CONFIGURED_TENANT],
    )
  })
})

describe('a deploy with no GitHub App', () => {
  it('serves the pages of a seeded tenant from the database', async t => {
    const { kb, errors } = await testKb(db, {}, { fetch: noGitHub })
    t.after(() => kb.close())
    assert.equal(kb.indexer, null)
    const made = await seed(db, {
      prefix: 'load',
      tenants: 1,
      people: 1,
      files: await fixtureRepo(FIXTURES),
    })
    const cookie = sessionCookie(SECRET, made.tenants[0]!.people[0]!.id)
    const index = await kb.app.request('http://kb.test/api/orgs/load-01/index', {
      headers: { cookie },
    })
    assert.equal(index.status, 200)
    const pages = ((await index.json()) as { pages: { id: string }[] }).pages.map(p => p.id)
    assert.deepEqual(pages, made.pages)
    assert.ok(pages.includes(PAGE), pages.join(', '))
    assert.deepEqual(errors, [])
    assert.equal(await removeSeed(db, 'load'), 1)
  })
})

describe('the load clients', () => {
  it('write comments on the WebSocket, and give the time of each write', async t => {
    const { kb, errors } = await testKb(db, ENV, { fetch: noGitHub })
    t.after(() => kb.close())
    const { url } = await kb.listen(0, '127.0.0.1')
    const made = await seed(db, {
      prefix: 'load',
      tenants: 2,
      people: 2,
      files: await fixtureRepo(FIXTURES),
    })
    const clients = made.tenants.flatMap(t =>
      t.people.map(p => ({ slug: t.slug, cookie: sessionCookie(SECRET, p.id) })),
    )
    const result = await runLoad({ origin: url, clients, page: PAGE, everyMs: 100, forMs: 450 })
    assert.deepEqual(result.errors, [])
    assert.equal(result.joined, 4)
    assert.ok(result.writes >= 8, `writes: ${result.writes}`)
    assert.equal(result.acked, result.writes)
    assert.equal(result.rejected, 0)
    assert.equal(result.times.length, result.acked)
    assert.ok(result.pings.length > 0)
    const { rows } = await tenantDb(db, made.tenants[0]!.id).query<{ count: string | number }>(
      'select count(*) as count from comments',
    )
    assert.ok(Number(rows[0]?.count) >= 4, 'the comments are in the tenant')
    assert.deepEqual(errors, [])
  })

  it('let a member write, and give an error for a person with no role', async t => {
    const { kb } = await testKb(db, ENV, { fetch: noGitHub })
    t.after(() => kb.close())
    const { url } = await kb.listen(0, '127.0.0.1')
    const made = await seed(db, {
      prefix: 'load',
      tenants: 1,
      people: 1,
      files: await fixtureRepo(FIXTURES),
    })
    const person = made.tenants[0]!.people[0]!
    // The person is a member now: a member can comment on a page, so the writes go through.
    await tenantDb(db, made.tenants[0]!.id).query(
      "update memberships set role = 'member' where user_id = $1",
      [person.id],
    )
    const ok = await runLoad({
      origin: url,
      clients: [{ slug: 'load-01', cookie: sessionCookie(SECRET, person.id) }],
      page: PAGE,
      everyMs: 100,
      forMs: 150,
    })
    assert.deepEqual(ok.errors, [])
    // With no role, the join fails.
    await tenantDb(db, made.tenants[0]!.id).query('delete from memberships')
    const refused = await runLoad({
      origin: url,
      clients: [{ slug: 'load-01', cookie: sessionCookie(SECRET, person.id) }],
      page: PAGE,
      everyMs: 100,
      forMs: 150,
    })
    assert.equal(refused.joined, 0)
    assert.equal(refused.errors.length, 1)
  })

  it('give the value at a percentile', () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1)
    assert.equal(percentile(values, 95), 95)
    assert.equal(percentile(values, 50), 50)
    assert.equal(percentile([7], 99), 7)
    assert.ok(Number.isNaN(percentile([], 95)))
  })
})

describe('the load routes', () => {
  const LOAD_SECRET = 'a-load-secret-with-more-than-32-characters'
  const post = (kb: Kb, path: string, body: unknown, token: string | null = LOAD_SECRET) =>
    kb.app.request(`http://kb.test/api/load/${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token === null ? {} : { authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify(body),
    })

  it('seed and remove the test tenants with the bearer token KB_LOAD_SECRET', async t => {
    const env = { ...ENV, KB_LOAD_SECRET: LOAD_SECRET, KB_LOAD_FIXTURES: FIXTURES }
    const { kb } = await testKb(db, env, { fetch: noGitHub })
    t.after(() => kb.close())
    const body = { prefix: 'smoke', tenants: 1, logins: ['ana', 'bo'] }
    assert.equal((await post(kb, 'seed', body, null)).status, 401)
    assert.equal((await post(kb, 'seed', body, 'wrong')).status, 401)
    const seeded = await post(kb, 'seed', body)
    assert.equal(seeded.status, 200)
    const answer = (await seeded.json()) as { tenants: string[]; people: number; pages: string[] }
    assert.deepEqual([answer.tenants, answer.people], [['smoke-01'], 2])
    assert.deepEqual(answer.pages.toSorted(), ['millwork/adr/0001-one-contract', PAGE])
    const cookie = sessionCookie(SECRET, 'seed:smoke-01.ana')
    const index = await kb.app.request('http://kb.test/api/orgs/smoke-01/index', {
      headers: { cookie },
    })
    assert.equal(index.status, 200)
    assert.equal((await post(kb, 'seed', { prefix: 'Bad Prefix', tenants: 1 })).status, 400)
    const removed = await post(kb, 'remove', { prefix: 'smoke' })
    assert.deepEqual(await removed.json(), { removed: 1 })
  })

  it('are not there with no KB_LOAD_SECRET', async t => {
    const { kb } = await testKb(db, ENV, { fetch: noGitHub })
    t.after(() => kb.close())
    assert.equal((await post(kb, 'seed', { prefix: 'load', tenants: 1 })).status, 404)
  })
})
