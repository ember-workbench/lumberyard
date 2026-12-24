// The webhook of the Lumberyard GitHub App (PRD WI-2): the signature, the installs, the repos,
// the resends and the purge of an uninstalled tenant.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, describe, it } from 'node:test'
import type { Kb } from '../src/app.ts'
import { createKb } from '../src/app.ts'
import type { Config } from '../src/config.ts'
import type { Db } from '../src/db.ts'
import type { KbUser } from '../src/types.ts'
import { PURGE_DAYS, signatureOf, verifySignature } from '../src/webhook.ts'
import { testDb } from './helpers.ts'
import { WEBHOOK_SECRET, sessionOf, testKb } from './kb.ts'
import { ANA, PRD_HASH, anchorOf } from './world.ts'

const ORIGIN = 'http://kb.test'
const ACCOUNT = { id: 9001, login: 'Acme-Labs', type: 'Organization' }
const INSTALLATION = { id: 501, account: ACCOUNT }
const DANA: KbUser = {
  id: 'gh:777',
  login: 'dana',
  name: 'dana',
  avatarUrl: 'https://avatars.example/dana',
}
const SENDER = { id: 777, login: 'dana', avatar_url: DANA.avatarUrl }
const WIDGETS = { id: 11, name: 'widgets', full_name: 'Acme-Labs/widgets', private: false }
const GEARS = { id: 12, name: 'gears', full_name: 'Acme-Labs/gears', private: true }

let db: Db
let kb: Kb
let config: Config

before(async () => {
  db = await testDb()
})

after(async () => {
  await db.close()
})

beforeEach(async () => {
  ;({ kb, config } = await testKb(db))
})

interface Delivery {
  id?: string
  secret?: string
  signature?: string | null
}

/** A delivery of GitHub, signed with the secret of the test server. */
async function deliver(event: string, payload: unknown, options: Delivery = {}) {
  const body = JSON.stringify(payload)
  const headers = new Headers({
    'content-type': 'application/json',
    'x-github-event': event,
    'x-github-delivery': options.id ?? randomUUID(),
  })
  const signature =
    options.signature === undefined
      ? signatureOf(options.secret ?? WEBHOOK_SECRET, body)
      : options.signature
  if (signature !== null) headers.set('x-hub-signature-256', signature)
  const response = await kb.app.request(`${ORIGIN}/api/github/webhook`, {
    method: 'POST',
    headers,
    body,
  })
  const answer = (await response.json()) as { status?: string; errors?: { detail?: string }[] }
  return { code: response.status, ...answer }
}

const created = (repositories = [WIDGETS], installation: object = INSTALLATION) => ({
  action: 'created',
  installation,
  repositories,
  sender: SENDER,
})

const get = (path: string, user: KbUser | null = null) =>
  kb.app.request(`${ORIGIN}${path}`, { headers: user ? { cookie: sessionOf(user) } : {} })

const statusOf = async (path: string, user: KbUser | null = null) => (await get(path, user)).status

describe('the signature of a delivery', () => {
  it('is the HMAC SHA-256 of the body, checked in constant time', () => {
    const header = signatureOf('s', '{"a":1}')
    assert.match(header, /^sha256=[0-9a-f]{64}$/)
    assert.equal(verifySignature('s', '{"a":1}', header), true)
    assert.equal(verifySignature('s', '{"a":2}', header), false)
    assert.equal(verifySignature('t', '{"a":1}', header), false)
    assert.equal(verifySignature('s', '{"a":1}', undefined), false)
    assert.equal(verifySignature('s', '{"a":1}', 'sha256=00'), false)
  })

  it('refuses a bad or a missing signature, and keeps nothing', async () => {
    assert.equal((await deliver('installation', created(), { secret: 'another' })).code, 401)
    assert.equal((await deliver('installation', created(), { signature: null })).code, 401)
    assert.deepEqual(
      (await kb.tenants.store.list()).map(t => t.slug),
      ['ember-workbench'],
    )
  })

  it('refuses a body that is larger than a delivery of GitHub, before it reads the end', async () => {
    let read = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        read++
        if (read > 40) controller.close()
        else controller.enqueue(new Uint8Array(1024 * 1024))
      },
    })
    const init = { method: 'POST', body, duplex: 'half' }
    const response = await kb.app.request(`${ORIGIN}/api/github/webhook`, init)
    assert.equal(response.status, 413)
    assert.ok(read < 30, `${read} MB`)
  })

  it('answers 503 when the server has no webhook secret', async () => {
    ;({ kb } = await testKb(db, { GITHUB_APP_WEBHOOK_SECRET: '' }))
    assert.equal((await deliver('ping', { zen: 'x' })).code, 503)
  })
})

describe('the installs', () => {
  it('makes a tenant on an install, with its repos, and the person who installs it owns it', async () => {
    assert.deepEqual(await deliver('installation', created([WIDGETS, GEARS])), {
      code: 200,
      status: 'installed',
    })
    const store = kb.tenants.store
    const acme = await store.bySlug('acme-labs')
    assert.ok(acme)
    assert.deepEqual(
      [acme.id, acme.account, acme.accountType, acme.installationId, acme.state, acme.kind],
      ['gh-9001', 'Acme-Labs', 'Organization', 501, 'active', 'installed'],
    )
    assert.deepEqual(await store.repos(acme.id), [
      { repo: 'Acme-Labs/gears', repoId: 12, private: true, project: 'gears' },
      { repo: 'Acme-Labs/widgets', repoId: 11, private: false, project: 'widgets' },
    ])
    assert.equal((await store.membership(acme.id, DANA.id))?.role, 'owner')
    assert.deepEqual(await kb.repos.user(DANA.id), DANA)
    assert.equal(await statusOf('/api/orgs/acme-labs/index', DANA), 200)
    assert.equal(
      await statusOf('/api/orgs/acme-labs/index'),
      404,
      'a private repo keeps the pages private',
    )
  })

  it('counts each delivery once', async () => {
    const first = randomUUID()
    await deliver('installation', created(), { id: first })
    await deliver('installation', { action: 'deleted', installation: INSTALLATION, sender: SENDER })
    assert.deepEqual(await deliver('installation', created(), { id: first }), {
      code: 200,
      status: 'resent',
    })
    assert.equal((await kb.tenants.store.bySlug('acme-labs'))?.state, 'uninstalled')
  })

  it('closes a suspended tenant, and opens it again', async () => {
    await deliver('installation', created())
    assert.equal(await statusOf('/api/orgs/acme-labs/index', DANA), 200)
    const suspend = await deliver('installation', { action: 'suspend', installation: INSTALLATION })
    assert.equal(suspend.status, 'suspended')
    assert.equal(await statusOf('/api/orgs/acme-labs/index', DANA), 404)
    await deliver('installation', { action: 'unsuspend', installation: INSTALLATION })
    assert.equal(await statusOf('/api/orgs/acme-labs/index', DANA), 200)
  })

  it(`keeps the data of an uninstalled tenant for ${PURGE_DAYS} days, for a new install`, async () => {
    await deliver('installation', created())
    const context = await kb.tenants.get('acme-labs')
    assert.ok(context)
    const id = randomUUID()
    await context.repos.insertThread({
      id,
      page: 'p',
      anchor: anchorOf('x'),
      state: 'open',
      anchorLost: false,
      checkedHash: PRD_HASH,
      authorId: ANA.id,
      resolvedById: null,
      createdAt: new Date().toISOString(),
      resolvedAt: null,
    })
    const gone = await deliver('installation', { action: 'deleted', installation: INSTALLATION })
    assert.equal(gone.status, 'uninstalled')
    assert.equal(await statusOf('/api/orgs/acme-labs/index', DANA), 404)
    const acme = await kb.tenants.store.bySlug('acme-labs')
    assert.ok(acme?.uninstalledAt)

    await deliver('installation', created([WIDGETS], { id: 502, account: ACCOUNT }))
    const back = await kb.tenants.get('acme-labs')
    assert.ok(back)
    assert.equal(back.tenant.installationId, 502)
    assert.equal((await back.repos.thread(id))?.id, id, 'the new install has the data again')
  })

  it(`deletes the data of a tenant that is uninstalled for ${PURGE_DAYS} days`, async () => {
    await deliver('installation', created())
    await deliver('installation', { action: 'deleted', installation: INSTALLATION })
    const store = kb.tenants.store
    const cutoff = new Date(Date.now() - PURGE_DAYS * 86_400_000)
    assert.deepEqual(await store.purge(cutoff), [], 'not yet')
    await db.query(
      `update tenants set uninstalled_at = now() - interval '31 days' where id = 'gh-9001'`,
    )
    await db.query(`update webhook_deliveries set received_at = now() - interval '31 days'`)
    // A new server purges at its start, then each KB_PURGE_SECONDS.
    const next = await createKb({ config: { ...config, purgeSeconds: 86400 }, db, log: () => {} })
    try {
      assert.equal(await store.byId('gh-9001'), null)
      assert.equal(await store.repos('gh-9001').then(r => r.length), 0)
      const { rows } = await db.query<{ n: number }>(
        'select count(*)::int as n from webhook_deliveries',
      )
      assert.equal(rows[0]?.n, 0)
    } finally {
      await next.close()
    }
  })

  it('answers 422 for a payload with no installation, and a resend of the delivery runs', async () => {
    const id = randomUUID()
    const bad = await deliver('installation', { action: 'created', sender: SENDER }, { id })
    assert.equal(bad.code, 422)
    assert.equal((await deliver('installation', created(), { id })).status, 'installed')
  })

  it('answers 422 for a payload with a wrong field', async () => {
    const withAccount = (account: unknown) => created([WIDGETS], { id: 501, account })
    const withRepos = (repositories: unknown) => ({ ...created(), repositories })
    const payloads: [string, unknown, string][] = [
      ['installation', withAccount(null), 'The installation has no account.'],
      ['installation', withAccount({ ...ACCOUNT, id: 'x' }), 'The account has no id or login.'],
      [
        'installation',
        withAccount({ ...ACCOUNT, login: 'a b' }),
        'The account has no id or login.',
      ],
      [
        'installation',
        withAccount({ ...ACCOUNT, type: 'Bot' }),
        'The account is not an organization or a user.',
      ],
      ['installation', withRepos({}), 'The repositories are not a list.'],
      ['installation', withRepos([1]), 'A repository is not an object.'],
      ['installation', withRepos([{ id: 1 }]), 'A repository has no id or full_name.'],
      ['push', { ref: 'refs/heads/main' }, 'The payload has no installation.'],
    ]
    for (const [event, payload, detail] of payloads) {
      const answer = await deliver(event, payload)
      assert.deepEqual([answer.code, answer.errors?.[0]?.detail], [422, detail])
    }
    const bare = await deliver('installation', { ...created(), repositories: null, sender: null })
    assert.equal(bare.status, 'installed')
    const push = await deliver('push', { installation: { id: 501 } })
    assert.equal(push.errors?.[0]?.detail, 'The payload has no repository.')
    assert.equal(await kb.tenants.store.membership('gh-9001', DANA.id), null, 'no sender')
  })

  it('answers 400 for a delivery with no event or no JSON object', async () => {
    const post = (event: string, id: string, body: string) =>
      kb.app.request(`${ORIGIN}/api/github/webhook`, {
        method: 'POST',
        headers: {
          'x-github-event': event,
          'x-github-delivery': id,
          'x-hub-signature-256': signatureOf(WEBHOOK_SECRET, body),
        },
        body,
      })
    assert.equal((await post('', 'd-1', '{}')).status, 400)
    assert.equal((await post('ping', '', '{}')).status, 400)
    assert.equal((await post('ping', 'd-1', '{')).status, 400)
    assert.equal((await post('ping', 'd-1', '[]')).status, 400)
    assert.equal((await post('ping', 'd-1', '{}')).status, 200, 'the server did not keep d-1')
  })

  it('answers 500 when the database fails, and a resend of the delivery runs', async () => {
    const { store } = kb.tenants
    const { setRepos } = store
    store.setRepos = () => Promise.reject(new Error('no database'))
    const id = randomUUID()
    assert.equal((await deliver('installation', created(), { id })).code, 500)
    store.setRepos = setRepos
    assert.equal((await deliver('installation', created(), { id })).status, 'installed')
  })

  it('ignores the actions and the installs that change nothing', async () => {
    const repository = { ...WIDGETS, default_branch: 'main' }
    const other = { installation: { id: 999 }, repository, ref: 'refs/heads/main' }
    await deliver('installation', created())
    const deliveries: [string, object][] = [
      ['installation', { action: 'new_permissions_accepted', installation: INSTALLATION }],
      ['installation_target', { action: 'other', installation: INSTALLATION }],
      ['installation_target', { action: 'renamed', ...other, account: ACCOUNT }],
      ['repository', { action: 'privatized', ...other }],
      ['repository', { action: 'archived', ...other, installation: { id: 501 } }],
      ['push', other],
      ['push', { ...other, installation: { id: 501 }, ref: 'refs/heads/next' }],
      ['push', { ...other, installation: { id: 501 }, repository: { ...repository, id: 99 } }],
    ]
    for (const [event, payload] of deliveries)
      assert.equal((await deliver(event, payload)).status, 'ignored', JSON.stringify(payload))
    assert.equal((await kb.tenants.store.repos('gh-9001'))[0]?.private, false)
    await deliver('installation', { action: 'deleted', installation: INSTALLATION })
    const late = await deliver('installation', { action: 'suspend', installation: INSTALLATION })
    assert.equal(late.status, 'ignored', 'an uninstalled tenant stays uninstalled')
  })

  it('answers pong to a ping, and ignores the other events', async () => {
    assert.equal((await deliver('ping', { zen: 'Keep it logically awesome.' })).status, 'pong')
    assert.equal((await deliver('star', { action: 'created' })).status, 'ignored')
    assert.equal(
      (
        await deliver('installation', {
          action: 'deleted',
          installation: { id: 999, account: ACCOUNT },
        })
      ).status,
      'ignored',
      'an install that the server does not know',
    )
  })
})

describe('the repos of an install', () => {
  it('adds and removes repos, and the pages are public only when each repo is public', async () => {
    await deliver('installation', created([WIDGETS]))
    assert.equal(await statusOf('/api/orgs/acme-labs/index'), 200)
    const added = await deliver('installation_repositories', {
      action: 'added',
      installation: INSTALLATION,
      repositories_added: [GEARS],
      repositories_removed: [],
    })
    assert.equal(added.status, 'repos')
    assert.equal(await statusOf('/api/orgs/acme-labs/index'), 404)
    await deliver('installation_repositories', {
      action: 'removed',
      installation: INSTALLATION,
      repositories_added: [],
      repositories_removed: [{ id: 12, name: 'gears', full_name: 'Acme-Labs/gears' }],
    })
    assert.equal(await statusOf('/api/orgs/acme-labs/index'), 200)
  })

  it('follows a repo that changes its visibility, its name or its owner', async () => {
    await deliver('installation', created([WIDGETS, { ...GEARS, private: false }]))
    const store = kb.tenants.store
    const repo = (change: object) => ({
      installation: { id: 501 },
      repository: { ...WIDGETS, ...change },
    })
    await deliver('repository', { action: 'privatized', ...repo({ private: true }) })
    assert.equal(await statusOf('/api/orgs/acme-labs/index'), 404)
    await deliver('repository', { action: 'publicized', ...repo({ private: false }) })
    assert.equal(await statusOf('/api/orgs/acme-labs/index'), 200)
    await deliver('repository', {
      action: 'renamed',
      ...repo({ full_name: 'Acme-Labs/sprockets' }),
    })
    assert.deepEqual(
      (await store.repos('gh-9001')).map(r => [r.repo, r.project]),
      [
        ['Acme-Labs/gears', 'gears'],
        ['Acme-Labs/sprockets', 'sprockets'],
      ],
    )
    await deliver('repository', {
      action: 'transferred',
      ...repo({ full_name: 'Other/sprockets' }),
    })
    assert.deepEqual(
      (await store.repos('gh-9001')).map(r => r.repo),
      ['Acme-Labs/gears'],
    )
  })

  it('removes a repo that is deleted on GitHub', async () => {
    await deliver('installation', created([WIDGETS, GEARS]))
    const gone = { action: 'deleted', installation: { id: 501 }, repository: GEARS }
    assert.equal((await deliver('repository', gone)).status, 'repo')
    const left = await kb.tenants.store.repos('gh-9001')
    assert.deepEqual(
      left.map(r => r.repoId),
      [WIDGETS.id],
    )
  })

  it('makes the tenant when the repos come before the install', async () => {
    const result = await deliver('installation_repositories', {
      action: 'added',
      installation: INSTALLATION,
      repositories_added: [WIDGETS],
      repositories_removed: [],
    })
    assert.equal(result.status, 'repos')
    assert.equal((await kb.tenants.store.bySlug('acme-labs'))?.state, 'active')
  })
})

describe('the account of an install', () => {
  it('gives the tenant the new login of a renamed account', async () => {
    await deliver('installation', created())
    assert.equal(await statusOf('/api/orgs/acme-labs/index', DANA), 200)
    const renamed = await deliver('installation_target', {
      action: 'renamed',
      account: { ...ACCOUNT, login: 'Acme-Works' },
      changes: { login: { from: 'Acme-Labs' } },
      installation: { id: 501 },
      target_type: 'Organization',
    })
    assert.equal(renamed.status, 'renamed')
    assert.equal((await kb.tenants.store.bySlug('acme-works'))?.id, 'gh-9001')
    assert.equal(await statusOf('/api/orgs/acme-labs/index', DANA), 404)
    assert.equal(await statusOf('/api/orgs/acme-works/index', DANA), 200)
  })

  it('keeps a renamed account suspended', async () => {
    await deliver('installation', created())
    await deliver('installation', { action: 'suspend', installation: INSTALLATION })
    await deliver('installation_target', {
      action: 'renamed',
      account: { ...ACCOUNT, login: 'Acme-Works' },
      installation: { id: 501 },
    })
    assert.equal((await kb.tenants.store.bySlug('acme-works'))?.state, 'suspended')
  })

  it('gives a login that is a path of the server the slug <login>-team', async () => {
    const api = { ...ACCOUNT, id: 9100, login: 'API' }
    await deliver('installation', created([], { id: 700, account: api }))
    const tenant = await kb.tenants.store.byInstallation(700)
    assert.equal(tenant?.slug, 'api-team')
    assert.equal(await statusOf('/api/orgs/api-team/index', DANA), 200)
  })

  it('gives an install on the account of the configured tenant to that tenant', async () => {
    const account = { id: 4242, login: 'Ember-Workbench', type: 'Organization' }
    const install = { id: 600, account }
    await deliver('installation', created([WIDGETS], install))
    const store = kb.tenants.store
    assert.deepEqual(
      (await store.list()).map(t => [t.id, t.kind, t.installationId]),
      [['ember-workbench', 'configured', 600]],
    )
    assert.equal(await statusOf('/api/index'), 200)
    const gone = await deliver('installation', { action: 'deleted', installation: install })
    assert.equal(gone.status, 'uninstalled')
    const configured = await store.byId('ember-workbench')
    assert.deepEqual([configured?.state, configured?.installationId], ['active', null])
    assert.equal(await statusOf('/api/index'), 200, 'the configured tenant stays')
  })
})

describe('the flag lumberyard.installs (the rollout of WI-5)', () => {
  /** A new server on the same tables, whose flag set has `lumberyard.installs` with `gates`. */
  async function withFlag(gates: object, enabled = true) {
    const flag = { key: 'lumberyard.installs', enabled, gates }
    await kb.close()
    kb = await createKb({
      config: { ...config, flags: JSON.stringify({ flags: { 'lumberyard.installs': flag } }) },
      db,
      log: () => {},
    })
  }

  it('makes the tenant of a listed account only', async () => {
    await withFlag({ actors: ['other-org'] })
    assert.equal((await deliver('installation', created())).status, 'refused')
    assert.equal(await kb.tenants.store.byInstallation(INSTALLATION.id), null)
    assert.equal(await statusOf('/api/orgs/acme-labs/index', DANA), 404)
    // A later event of the refused install changes nothing.
    const added = await deliver('installation_repositories', {
      action: 'added',
      installation: INSTALLATION,
      repositories_added: [GEARS],
    })
    assert.equal(added.status, 'refused')
    assert.equal(await kb.tenants.store.byInstallation(INSTALLATION.id), null)

    await withFlag({ actors: ['other-org', 'acme-labs'] })
    assert.equal((await deliver('installation', created())).status, 'installed')
    assert.equal((await kb.tenants.store.byInstallation(INSTALLATION.id))?.slug, 'acme-labs')
  })

  it('keeps the existing tenants when the flag is off: an uninstalled one comes back', async () => {
    assert.equal((await deliver('installation', created())).status, 'installed')
    await deliver('installation', { action: 'deleted', installation: INSTALLATION })
    await withFlag({ boolean: true }, false)
    const again = { id: 502, account: ACCOUNT }
    assert.equal((await deliver('installation', created([WIDGETS], again))).status, 'installed')
    assert.equal((await kb.tenants.store.bySlug('acme-labs'))?.state, 'active')
    const other = { id: 503, account: { id: 9300, login: 'Gizmo-Co', type: 'Organization' } }
    assert.equal((await deliver('installation', created([], other))).status, 'refused')
  })

  it('lets each account install when the flag set has no such flag', async () => {
    ;({ kb } = await testKb(db, { KB_FLAGS: JSON.stringify({ flags: {} }) }))
    assert.equal((await deliver('installation', created())).status, 'installed')
  })
})
