// GET /api/health: the health check of a host such as Railway (ADR-0010). It reads the database
// only. It does not wait for the configured index, so a site that is down does not stop a deploy.
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import type { Db } from '../src/db.ts'
import { MIGRATIONS } from '../src/migrations.ts'
import { testDb } from './helpers.ts'
import { testKb } from './kb.ts'

const ORIGIN = 'http://kb.test'
const INDEX_URL = 'https://site.test/knowledge-base/index.json'

let db: Db

before(async () => {
  db = await testDb()
})

after(async () => {
  await db.close()
})

describe('GET /api/health', () => {
  it('answers 200 with the last migration, and no cache', async t => {
    const { kb } = await testKb(db)
    t.after(() => kb.close())

    const answer = await kb.app.request(`${ORIGIN}/api/health`)

    assert.equal(answer.status, 200)
    assert.equal(answer.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await answer.json(), { status: 'ok', migration: MIGRATIONS.length })
  })

  it('answers 200 while the configured index does not load', async t => {
    const down = async () => new Response('down', { status: 503 })
    const { kb } = await testKb(db, { KB_INDEX: INDEX_URL }, { fetch: down })
    t.after(() => kb.close())
    assert.equal(kb.index.loaded, false)

    const index = await kb.app.request(`${ORIGIN}/api/index`)
    const answer = await kb.app.request(`${ORIGIN}/api/health`)

    assert.equal(index.status, 503, 'the index of the configured tenant is not there')
    assert.equal(answer.status, 200, 'the server is healthy all the same')
  })

  it('answers 503 with no detail when the database does not answer', async t => {
    const own = await testDb()
    const { kb, errors } = await testKb(own)
    t.after(() => kb.close())
    await own.close()

    const answer = await kb.app.request(`${ORIGIN}/api/health`)

    assert.equal(answer.status, 503)
    assert.equal(answer.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await answer.json(), { status: 'error' })
    assert.equal(errors.length, 1, 'the error goes to onError')
  })
})
