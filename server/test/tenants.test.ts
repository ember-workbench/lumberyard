// Many tenants (ADR-0001, PRD FR-1): row-level security, the routes of a tenant, and its rooms.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, describe, it } from 'node:test'
import type { NotifyPayload } from '@dovetail-ts/server'
import type { DovetailServer } from '@dovetail-ts/server'
import type { JsonObject } from '@dovetail-ts/protocol'
import { Access } from '../src/access.ts'
import { fixedRoles } from '../src/org-roles.ts'
import type { Kb } from '../src/app.ts'
import { APP_ROLE, tenantDb } from '../src/db.ts'
import type { Db } from '../src/db.ts'
import { Repos } from '../src/repos.ts'
import { CONFIGURED_TENANT, TenantHub, splitRoom } from '../src/tenant-hub.ts'
import { TenantStore } from '../src/tenants.ts'
import type { Tenant } from '../src/tenants.ts'
import type { KbUser, Thread } from '../src/types.ts'
import { testDb } from './helpers.ts'
import { sessionOf, testKb } from './kb.ts'
import {
  ANA,
  BO,
  CY,
  PRD,
  PRD_HASH,
  anchorOf,
  commentOp,
  newThread,
  okData,
  rejected,
  threadOp,
  world,
} from './world.ts'
import type { World } from './world.ts'

const ORIGIN = 'http://kb.test'
const ACME = {
  installationId: 501,
  accountId: 9001,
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

function threadRow(page = PRD): Thread {
  return {
    id: randomUUID(),
    page,
    anchor: anchorOf('the text'),
    state: 'open',
    anchorLost: false,
    checkedHash: PRD_HASH,
    authorId: ANA.id,
    resolvedById: null,
    createdAt: new Date().toISOString(),
    resolvedAt: null,
  }
}

const ids = (rows: { id: string }[]) => rows.map(r => r.id).sort()

describe('row-level security', () => {
  let store: TenantStore
  let acme: Tenant

  beforeEach(async () => {
    await world(db)
    store = new TenantStore(db)
    acme = await store.upsertInstalled(ACME)
  })

  it('guards each table of tenant data with the policy tenant_isolation', async () => {
    const { rows } = await db.query<{ name: string; rls: boolean; policy: boolean }>(
      `select c.relname as name, c.relrowsecurity as rls,
         exists (select 1 from pg_policies p where p.tablename = c.relname and p.policyname = 'tenant_isolation') as policy
       from pg_class c
       where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace
         and (c.relname = 'tenants' or exists (
           select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped))
       order by c.relname`,
    )
    const open = rows.filter(r => !r.rls || !r.policy).map(r => r.name)
    // The inbox of a user spans tenants, so the notifications have a tenant and no policy.
    assert.deepEqual(open, ['notifications'])
    assert.ok(rows.length >= 12, `only ${rows.length} tables`)
  })

  it('shows a tenant only its own rows', async () => {
    const mine = new Repos(tenantDb(db, CONFIGURED_TENANT))
    const theirs = new Repos(tenantDb(db, acme.id))
    const a = threadRow()
    const b = threadRow()
    await mine.insertThread(a)
    await theirs.insertThread(b)
    assert.deepEqual(ids(await mine.threads({})), [a.id])
    assert.deepEqual(ids(await theirs.threads({})), [b.id])
    assert.equal(await theirs.thread(a.id), null)
    const { rows } = await tenantDb(db, acme.id).query<{ id: string }>('select id from threads')
    assert.deepEqual(ids(rows), [b.id])
    const all = await db.query<{ id: string }>('select id from threads')
    assert.deepEqual(ids(all.rows), [a.id, b.id].sort(), 'the system sees each tenant')
  })

  it('refuses to move a row to another tenant, and cannot change a row of another tenant', async () => {
    const a = threadRow()
    const b = threadRow()
    await new Repos(tenantDb(db, CONFIGURED_TENANT)).insertThread(a)
    await new Repos(tenantDb(db, acme.id)).insertThread(b)
    const theirs = tenantDb(db, acme.id)
    await assert.rejects(
      theirs.query('update threads set tenant_id = $1 where id = $2', [CONFIGURED_TENANT, b.id]),
    )
    await assert.rejects(
      theirs.query(
        `insert into tenant_tokens (id, tenant_id, kind, hash) values ('t1', $1, 'sync', 'h1')`,
        [CONFIGURED_TENANT],
      ),
    )
    const changed = await theirs.query('update threads set state = $1 where id = $2', [
      'resolved',
      a.id,
    ])
    const gone = await theirs.query('delete from threads where id = $1', [a.id])
    assert.equal(changed.rows.length + gone.rows.length, 0)
    const { rows } = await db.query<{ state: string }>('select state from threads where id = $1', [
      a.id,
    ])
    assert.deepEqual(rows, [{ state: 'open' }], 'the row of the other tenant did not change')
  })

  it('gives the app role no rows when the query sets no tenant', async () => {
    await new Repos(tenantDb(db, acme.id)).insertThread(threadRow())
    const rows = await db.transaction(async tx => {
      await tx.query(`select set_config('role', $1, true)`, [APP_ROLE])
      return (await tx.query('select id from threads')).rows
    })
    assert.deepEqual(rows, [])
  })

  it('refuses a row with no tenant', async () => {
    await assert.rejects(
      db.query(`insert into tenant_tokens (id, kind, hash) values ('t2', 'notify', 'h2')`),
    )
    const { rows } = await tenantDb(db, acme.id).query<{ tenant_id: string }>(
      `insert into tenant_tokens (id, kind, hash) values ('t3', 'notify', 'h3') returning tenant_id`,
    )
    assert.deepEqual(rows, [{ tenant_id: acme.id }], 'a tenant query fills in its tenant')
  })

  it('shows a tenant its own row of tenants, and no deliveries of GitHub', async () => {
    const { rows } = await tenantDb(db, acme.id).query<{ id: string }>('select id from tenants')
    assert.deepEqual(ids(rows), [acme.id])
    await assert.rejects(tenantDb(db, acme.id).query('select id from webhook_deliveries'))
    assert.throws(() => tenantDb(db, ''))
  })

  it('deletes an uninstalled tenant with all its data after the purge time', async () => {
    await new Repos(tenantDb(db, acme.id)).insertThread(threadRow())
    await store.setState(acme.id, 'uninstalled')
    assert.deepEqual(await store.purge(new Date(Date.now() - 60_000)), [], 'not yet')
    assert.deepEqual(await store.purge(new Date(Date.now() + 60_000)), [acme.id])
    const { rows } = await db.query<{ n: number }>('select count(*)::int as n from threads')
    assert.equal(rows[0]?.n, 0)
    assert.equal(
      await store.byId(CONFIGURED_TENANT).then(t => t?.kind),
      'configured',
      'the configured tenant stays',
    )
  })

  it('takes an uninstalled tenant back, with its data, on a new install', async () => {
    const b = threadRow()
    await new Repos(tenantDb(db, acme.id)).insertThread(b)
    await store.setState(acme.id, 'uninstalled')
    const back = await store.upsertInstalled({ ...ACME, installationId: 777, account: 'acme-labs' })
    assert.equal(back.id, acme.id)
    assert.equal(back.state, 'active')
    assert.equal(back.installationId, 777)
    assert.equal(back.uninstalledAt, null)
    assert.deepEqual(ids(await new Repos(tenantDb(db, acme.id)).threads({})), [b.id])
  })
})

describe('the routes of a tenant', () => {
  let kb: Kb
  let acme: Tenant

  /** A request to the app, as a user (or nobody). */
  function call(path: string, user: KbUser | null = null, init: RequestInit = {}) {
    const headers = new Headers(init.headers)
    if (user) headers.set('cookie', sessionOf(user))
    if (init.method && init.method !== 'GET' && !headers.has('origin'))
      headers.set('origin', ORIGIN)
    return kb.app.request(`${ORIGIN}${path}`, { ...init, headers })
  }

  beforeEach(async () => {
    kb = (await testKb(db)).kb
    acme = await kb.tenants.store.upsertInstalled(ACME)
    await kb.tenants.store.setRepos(acme.id, [
      { repo: 'Acme-Labs/widgets', repoId: 1, private: true },
    ])
  })

  it('serves the configured tenant at /api/orgs/<org>/ and at /api/', async () => {
    const plain = await call('/api/index')
    const org = await call('/api/orgs/ember-workbench/index')
    assert.equal(org.status, 200)
    assert.deepEqual(await org.json(), await plain.json())
  })

  it('answers 404 for an unknown org, and for a slug that is not a login', async () => {
    for (const path of [
      '/api/orgs/nobody/index',
      '/api/orgs/Bad_Slug/index',
      '/api/orgs/-x/threads',
    ])
      assert.equal((await call(path, ANA)).status, 404, path)
  })

  it('hides a private tenant from a stranger, and from an editor of another tenant', async () => {
    for (const user of [null, CY, ANA]) {
      for (const path of [
        '/api/orgs/acme-labs/index',
        '/api/orgs/acme-labs/threads',
        '/api/orgs/acme-labs/documents',
      ])
        assert.equal((await call(path, user)).status, 404, `${user?.login ?? 'nobody'} ${path}`)
    }
  })

  it('gives a member the pages, the comments and the notes of the tenant only', async () => {
    await kb.tenants.store.setMembership(acme.id, CY.id, 'member')
    const index = await call('/api/orgs/acme-labs/index', CY)
    assert.equal(index.status, 200)
    assert.equal(((await index.json()) as { name: string }).name, 'Acme-Labs')
    const context = await kb.tenants.get('acme-labs')
    assert.ok(context)
    const theirs = threadRow()
    await context.repos.insertThread(theirs)
    await context.repos.insertComment({
      id: randomUUID(),
      threadId: theirs.id,
      body: 'In Acme',
      deleted: false,
      authorId: CY.id,
      createdAt: new Date().toISOString(),
      editedAt: null,
    })
    const mine = threadRow()
    await kb.repos.insertThread(mine)
    const threads = (await (await call('/api/orgs/acme-labs/threads', CY)).json()) as {
      data: { id: string }[]
    }
    assert.deepEqual(ids(threads.data), [theirs.id])
    const home = (await (await call('/api/threads', ANA)).json()) as { data: { id: string }[] }
    assert.ok(
      !home.data.some(t => t.id === theirs.id),
      'the configured tenant does not show the thread of Acme',
    )
    const publish = await call(`/api/orgs/acme-labs/documents/${randomUUID()}/publish`, CY, {
      method: 'POST',
    })
    assert.equal(publish.status, 403, 'a member does not publish')
  })

  it('opens the pages of a tenant when each repo is public, and keeps the comments for signed-in roles', async () => {
    await kb.tenants.store.setRepos(acme.id, [
      { repo: 'Acme-Labs/widgets', repoId: 1, private: false },
    ])
    assert.equal((await call('/api/orgs/acme-labs/index')).status, 200)
    assert.equal((await call('/api/orgs/acme-labs/threads')).status, 401)
    assert.equal((await call('/api/orgs/acme-labs/threads', CY)).status, 403)
    await kb.tenants.store.setPublicRead(acme.id, false)
    kb.tenants.forget('acme-labs')
    assert.equal(
      (await call('/api/orgs/acme-labs/index')).status,
      404,
      'the owner closed the pages',
    )
  })

  it('closes a suspended tenant', async () => {
    await kb.tenants.store.setMembership(acme.id, CY.id, 'editor')
    assert.equal((await call('/api/orgs/acme-labs/index', CY)).status, 200)
    await kb.tenants.store.setState(acme.id, 'suspended')
    kb.tenants.forget('acme-labs')
    assert.equal((await call('/api/orgs/acme-labs/index', CY)).status, 404)
  })

  it('lists the tenants of a user in /api/me', async () => {
    await kb.tenants.store.setMembership(acme.id, CY.id, 'member')
    const me = (await (await call('/api/me', CY)).json()) as {
      meta: { editor: boolean; tenants: JsonObject[] }
    }
    assert.equal(me.meta.editor, false)
    assert.deepEqual(me.meta.tenants, [
      {
        org: 'ember-workbench',
        name: 'Ember Workbench',
        role: null,
        kind: 'configured',
        publicComments: false,
        record: 'claude',
      },
      {
        org: 'acme-labs',
        name: 'Acme-Labs',
        role: 'member',
        kind: 'installed',
        publicComments: false,
        record: 'claude',
      },
    ])
  })
})

describe('the rooms of a tenant', () => {
  let w: World
  let store: TenantStore
  let hub: TenantHub
  let acme: Tenant
  let published: { room: string; document: unknown }[]
  let notified: { userId: string; payload: NotifyPayload }[]

  beforeEach(async () => {
    w = await world(db)
    store = new TenantStore(db)
    acme = await store.upsertInstalled(ACME)
    await store.setRepos(acme.id, [{ repo: 'Acme-Labs/widgets', repoId: 1, private: true }])
    hub = new TenantHub({
      db,
      store,
      configured: {
        slug: 'ember-workbench',
        access: new Access({ roles: fixedRoles({ ana: 'editor' }), publicComments: false }),
        index: w.index,
        people: () => w.people,
        github: null,
        workbenchRepo: '',
        workbenchDir: '',
      },
      // Acme has the pages of the fixtures too, so the same page id is in both tenants.
      indexFor: async () => w.index,
      onError: error => void w.errors.push(error),
    })
    published = []
    notified = []
    hub.attach({
      publish: (room: string, document: unknown) => void published.push({ room, document }),
      notify: async (userId: string, payload: NotifyPayload) => {
        notified.push({ userId, payload })
        return { data: { type: 'notification', id: randomUUID() } }
      },
    } as unknown as DovetailServer<KbUser>)
  })

  const write = (user: KbUser, room: string, op: Parameters<World['write']>[2]) =>
    hub.handleWrite({ user, session: 's-1', id: randomUUID(), room, op })

  it('gives an installed tenant an empty index and the roles of the table, with no options', async () => {
    const configured = {
      slug: 'ember-workbench',
      access: new Access({ roles: null, publicComments: false }),
      index: w.index,
      people: () => w.people,
      github: null,
      workbenchRepo: '',
      workbenchDir: '',
    }
    const bare = new TenantHub({ db, store, configured, onError: () => {} })
    const context = await bare.get('acme-labs')
    assert.ok(context)
    assert.deepEqual(context.index.index.pages, [])
    assert.equal(context.index.index.name, 'Acme-Labs')
    assert.equal(context.people().size, 0)
    await store.setMembership(acme.id, CY.id, 'member')
    assert.equal((await context.grant(CY)).role, 'member')
    assert.equal((await context.grant(ANA)).role, null)
    assert.equal((await context.grant(null)).role, null)
    await assert.rejects(context.feed.notify(CY.id, { verb: 'x' } as NotifyPayload), /not ready/)
    const missing = { ...configured, slug: 'gone' }
    const other = new TenantHub({ db, store, configured: missing, onError: () => {} })
    await assert.rejects(other.configured(), /The configured tenant is missing/)
  })

  it('splits a room into the slug of its tenant and the room of the tenant', () => {
    assert.deepEqual(splitRoom(`acme-labs/page:${PRD}`), {
      slug: 'acme-labs',
      inner: `page:${PRD}`,
    })
    assert.deepEqual(splitRoom('acme-labs/kb'), { slug: 'acme-labs', inner: 'kb' })
    for (const room of [
      `page:${PRD}`,
      'Acme/kb',
      'acme/user:gh:1',
      'acme/doc:not-a-uuid',
      '/kb',
      'acme/',
    ])
      assert.equal(splitRoom(room), null, room)
  })

  it('forgets a tenant also while another request makes its context', async () => {
    const read = store.bySlug.bind(store)
    store.bySlug = async slug => {
      const found = await read(slug)
      await store.setState(acme.id, 'suspended')
      hub.forget(slug)
      return found
    }
    await hub.get('acme-labs')
    store.bySlug = read
    assert.equal(await hub.get('acme-labs'), null)
  })

  it('makes one context for two requests at the same time', async () => {
    const [one, two] = await Promise.all([hub.get('acme-labs'), hub.get('acme-labs')])
    assert.ok(one)
    assert.equal(one, two)
    assert.equal(await hub.get('nobody'), null)
    await store.upsertInstalled({
      ...ACME,
      installationId: 509,
      accountId: 9009,
      account: 'Nobody',
    })
    assert.ok(await hub.get('nobody'), 'a tenant that was not there is found later')
  })

  it('lets each role join and write the rooms of its tenant only', async () => {
    const doc = `acme-labs/doc:${randomUUID()}`
    const page = `acme-labs/page:${PRD}`
    for (const room of ['acme-labs/kb', page, doc])
      assert.equal(await hub.authorize(CY, room, 'join'), false, room)
    await store.setMembership(acme.id, CY.id, 'member')
    hub.forget('acme-labs')
    for (const room of ['acme-labs/kb', page, doc])
      assert.equal(await hub.authorize(CY, room, 'join'), true, room)
    assert.equal(await hub.authorize(CY, page, 'write'), true, 'a member comments')
    assert.equal(await hub.authorize(CY, doc, 'write'), false, 'a member does not write a note')
    assert.equal(await hub.authorize(CY, 'acme-labs/kb', 'write'), false)
    assert.equal(await hub.authorize(CY, `ember-workbench/page:${PRD}`, 'write'), false)
    assert.equal(await hub.authorize(ANA, `ember-workbench/page:${PRD}`, 'write'), true)
    assert.equal(
      await hub.authorize(ANA, page, 'join'),
      false,
      'an editor of the configured tenant is a stranger in Acme',
    )
    assert.equal(await hub.authorize(ANA, `page:${PRD}`, 'join'), false, 'a room with no tenant')
    assert.equal(await hub.authorize(CY, `user:${CY.id}`, 'join'), true)
    assert.equal(await hub.authorize(CY, `user:${ANA.id}`, 'join'), false)
    assert.equal(await hub.authorize(null, 'acme-labs/kb', 'join'), false)
  })

  it('keeps a write in the tenant of its room, and sends it to the rooms of that tenant', async () => {
    await store.setMembership(acme.id, CY.id, 'member')
    const id = randomUUID()
    okData(await write(CY, `acme-labs/page:${PRD}`, threadOp(id, newThread())))
    okData(
      await write(CY, `acme-labs/page:${PRD}`, commentOp(randomUUID(), id, { body: 'In Acme' })),
    )
    const context = await hub.get('acme-labs')
    assert.ok(context)
    assert.deepEqual(ids(await context.repos.threads({})), [id])
    assert.deepEqual(await w.repos.threads({}), [], 'the configured tenant has no thread')
    assert.ok(published.length > 0)
    assert.ok(
      published.every(p => p.room.startsWith('acme-labs/')),
      JSON.stringify(published.map(p => p.room)),
    )
  })

  it('refuses a write that uses the id of a row of another tenant', async () => {
    await store.setMembership(acme.id, CY.id, 'member')
    const id = randomUUID()
    okData(await write(ANA, `ember-workbench/page:${PRD}`, threadOp(id, newThread())))
    const result = await write(CY, `acme-labs/page:${PRD}`, threadOp(id, newThread()))
    assert.ok(!result.ok)
    assert.equal(result.status, 409, JSON.stringify(result.errors))
    const thread = await w.repos.thread(id)
    assert.equal(thread?.state, 'open', 'the thread of the configured tenant did not change')
  })

  it('answers 404 for a write in a room of no tenant', async () => {
    const result = await write(ANA, `nobody/page:${PRD}`, threadOp(randomUUID(), newThread()))
    assert.equal(rejected(result).status, 404)
  })

  it('names the tenant in each notification', async () => {
    await store.setMembership(acme.id, BO.id, 'editor')
    await store.setMembership(acme.id, CY.id, 'member')
    const id = randomUUID()
    okData(await write(BO, `acme-labs/page:${PRD}`, threadOp(id, newThread())))
    okData(await write(BO, `acme-labs/page:${PRD}`, commentOp(randomUUID(), id, { body: 'First' })))
    okData(
      await write(CY, `acme-labs/page:${PRD}`, commentOp(randomUUID(), id, { body: 'A reply' })),
    )
    const toBo = notified.filter(n => n.userId === BO.id)
    assert.ok(toBo.length > 0, 'Bo gets the reply')
    for (const n of toBo)
      assert.deepEqual(
        [n.payload.attributes?.['org'], n.payload.attributes?.['tenant']],
        ['acme-labs', acme.id],
      )
  })

  it('keeps the doc of a note in the tenant of its room', async () => {
    const docs = hub.docs()
    const note = randomUUID()
    await docs.append(`acme-labs/doc:${note}`, 'body', 'AAE=')
    assert.deepEqual(await docs.load(`acme-labs/doc:${note}`, 'body'), ['AAE='])
    assert.deepEqual(await docs.load(`ember-workbench/doc:${note}`, 'body'), [])
    const { rows } = await db.query<{ tenant_id: string }>('select tenant_id from doc_updates')
    assert.deepEqual(rows, [{ tenant_id: acme.id }])
    await assert.rejects(async () => docs.load(`page:${PRD}`, 'body'))
  })
})
