// The cron routes (ADR-0007): Vercel Cron calls them with the bearer token `CRON_SECRET`, and each
// one does its work before it answers.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import type { Kb } from '../src/app.ts'
import type { Db } from '../src/db.ts'
import { NOT_READ } from '../src/tenant-index.ts'
import { signatureOf } from '../src/webhook.ts'
import { APP_KEY, FakeAppGitHub } from './fake-github-app.ts'
import { testDb } from './helpers.ts'
import { WEBHOOK_SECRET, sessionOf, testKb } from './kb.ts'
import { pageHtml } from './skillsaw-pages.ts'
import { ANA } from './world.ts'

const ORIGIN = 'http://kb.test'
const CRON_SECRET = 'a-cron-secret-of-the-test'
const ENV = {
  CRON_SECRET,
  GITHUB_APP_ID: '12345',
  GITHUB_APP_PRIVATE_KEY: APP_KEY.pem.replace(/\n/g, '\\n'),
  GITHUB_APP_SLUG: 'lumberyard',
}
const ACME = { id: 501, account: { id: 9001, login: 'Acme-Labs', type: 'Organization' } }
const BILLING = { id: 21, name: 'billing-api', full_name: 'Acme-Labs/billing-api', private: true }

let db: Db

before(async () => {
  db = await testDb()
})

after(async () => {
  await db.close()
})

const cron =
  (kb: Kb) =>
  async (path: string, token: string | null = CRON_SECRET): Promise<Response> =>
    kb.app.request(`${ORIGIN}/api/cron/${path}`, {
      headers: token === null ? {} : { authorization: `Bearer ${token}` },
    })

describe('the cron routes', () => {
  it('answer 401 with no token or a wrong one, and 404 for an unknown job', async () => {
    const { kb } = await testKb(db, ENV)
    for (const path of ['pulls', 'index', 'purge']) {
      assert.equal((await cron(kb)(path, null)).status, 401, path)
      assert.equal((await cron(kb)(path, 'wrong')).status, 401, path)
      assert.equal((await cron(kb)(path)).status, 200, path)
    }
    assert.equal((await cron(kb)('other')).status, 404)
    assert.equal((await cron(kb)('constructor')).status, 404)
    await kb.close()
  })

  it('are not there with no CRON_SECRET', async () => {
    const { kb } = await testKb(db, {})
    assert.equal((await cron(kb)('purge')).status, 404)
    await kb.close()
  })

  it('reads at the index job each repo that a failed read left', async () => {
    const gh = new FakeAppGitHub()
    gh.defaultPermission = 'none'
    const sha = gh.push('Acme-Labs/billing-api', {
      'docs/tree.json': JSON.stringify({ title: 'Billing API', groups: [], place: {} }),
      'docs/prd/2026-10-05-invoices/index.html': pageHtml({ title: 'Invoices' }),
    })
    gh.failing.add(`/repos/Acme-Labs/billing-api/tarball/${sha}`)
    const { kb, errors } = await testKb(db, ENV, { fetch: gh.fetch })
    const body = JSON.stringify({
      action: 'created',
      installation: ACME,
      repositories: [BILLING],
      sender: { id: Number(ANA.id.slice(3)), login: ANA.login },
    })
    await kb.app.request(`${ORIGIN}/api/github/webhook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'installation',
        'x-github-delivery': randomUUID(),
        'x-hub-signature-256': signatureOf(WEBHOOK_SECRET, body),
      },
      body,
    })
    await kb.indexer?.idle()
    assert.equal(errors.length, 1)
    const index = async () =>
      (await (
        await kb.app.request(`${ORIGIN}/api/orgs/acme-labs/index`, {
          headers: { cookie: sessionOf(ANA) },
        })
      ).json()) as { projects: { problem: string }[]; pages: unknown[] }
    assert.equal((await index()).projects[0]?.problem, NOT_READ)
    gh.failing.clear()
    const response = await cron(kb)('index')
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { status: 'done' })
    assert.equal((await index()).pages.length, 1, 'the job waits for the read')
    await kb.close()
  })

  it('deletes at the purge job the large messages of the bus that are older than one hour', async () => {
    const { kb } = await testKb(db, ENV)
    await db.query(
      "insert into bus_messages (body, created_at) values ('{}', now() - interval '2 hours')",
    )
    assert.equal((await cron(kb)('purge')).status, 200)
    const { rows } = await db.query('select id from bus_messages')
    assert.equal(rows.length, 0)
    await kb.close()
  })
})
