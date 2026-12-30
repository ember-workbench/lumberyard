// The behaviour tests of the memory stores of @dovetail-ts/server (packages/server/tests/
// stores.test.ts), ported to node:test. Each case runs on the memory store and on the SQL store,
// so the SQL store behaves as the memory store.
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import pg from 'pg'
import * as Y from 'yjs'
import { fromBase64, toBase64 } from '@dovetail-ts/protocol'
import type { NotificationResource } from '@dovetail-ts/protocol'
import { MemoryDocPersistence, MemoryNotificationStore, TooLargeError } from '@dovetail-ts/server'
import type { DocPersistence, NotificationStore } from '@dovetail-ts/server'
import type { Db } from '../src/db.ts'
import { migrate, postgresDb, tenantDb } from '../src/db.ts'
import { MIGRATIONS } from '../src/migrations.ts'
import { CONFIGURED_TENANT } from '../src/tenant-hub.ts'
import { SqlDocPersistence, SqlNotificationStore } from '../src/stores.ts'
import { testDb } from './helpers.ts'

const make = (id: string, createdAt: string): NotificationResource => ({
  type: 'notification',
  id,
  attributes: { verb: 'commented', createdAt, readAt: null, seenAt: null, archivedAt: null },
  relationships: {
    actor: { data: { type: 'user', id: 'u1' } },
    target: { data: { type: 'note', id: '1' } },
  },
})

let db: Db
before(async () => (db = await testDb()))
after(() => db.close())

async function fresh(): Promise<Db> {
  await db.query('delete from notifications')
  await db.query('delete from doc_updates')
  return db
}

const notificationStores: [string, () => Promise<NotificationStore>][] = [
  ['MemoryNotificationStore', async () => new MemoryNotificationStore()],
  ['SqlNotificationStore', async () => new SqlNotificationStore(await fresh())],
]

for (const [name, open] of notificationStores) {
  describe(name, () => {
    it('lists the newest first, in pages, with a cursor for the next page', async () => {
      const store = await open()
      for (let i = 1; i <= 5; i++)
        await store.add('u1', make(`n${i}`, `2026-12-03T10:00:0${i}.000Z`))
      const first = await store.list('u1', { limit: 2 })
      assert.deepEqual(
        first.data.map(n => n.id),
        ['n5', 'n4'],
      )
      const second = await store.list('u1', { limit: 2, before: first.next ?? '' })
      assert.deepEqual(
        second.data.map(n => n.id),
        ['n3', 'n2'],
      )
      const last = await store.list('u1', { limit: 2, before: second.next ?? '' })
      assert.deepEqual(
        last.data.map(n => n.id),
        ['n1'],
      )
      assert.equal(last.next, null)
    })

    it('filters unread, all and archived, and counts the unread', async () => {
      const store = await open()
      await store.add('u1', make('n1', '2026-12-03T10:00:01.000Z'))
      await store.add('u1', make('n2', '2026-12-03T10:00:02.000Z'))
      await store.add('u1', make('n3', '2026-12-03T10:00:03.000Z'))
      await store.update('u1', 'n1', { readAt: '2026-12-03T11:00:00.000Z' })
      await store.update('u1', 'n2', { archivedAt: '2026-12-03T11:00:00.000Z' })
      const ids = async (filter: 'unread' | 'all' | 'archived') =>
        (await store.list('u1', { filter })).data.map(n => n.id)
      assert.deepEqual(await ids('unread'), ['n3'])
      assert.deepEqual(await ids('all'), ['n3', 'n1'])
      assert.deepEqual(await ids('archived'), ['n2'])
      assert.equal(await store.unreadCount('u1'), 1)
      assert.equal(await store.update('u1', 'nope', { readAt: null }), null)
      assert.deepEqual(await store.list('u2', {}), { data: [], next: null })
    })

    it('marks all as read, and gives only the changed notifications', async () => {
      const store = await open()
      await store.add('u1', make('n1', '2026-12-03T10:00:01.000Z'))
      await store.add('u1', make('n2', '2026-12-03T10:00:02.000Z'))
      await store.add('u1', make('n3', '2026-12-03T10:00:03.000Z'))
      await store.update('u1', 'n1', { readAt: '2026-12-03T10:30:00.000Z' })
      const changed = await store.markAllRead('u1', '2026-12-03T11:00:00.000Z')
      assert.deepEqual(
        changed.map(n => n.id),
        ['n2', 'n3'],
      )
      assert.equal(changed[0]?.attributes.readAt, '2026-12-03T11:00:00.000Z')
      assert.equal(await store.unreadCount('u1'), 0)
      assert.equal((await store.get('u1', 'n1'))?.attributes.readAt, '2026-12-03T10:30:00.000Z')
    })

    it('gives copies, so a caller cannot change the stored state', async () => {
      const store = await open()
      const n = make('n1', '2026-12-03T10:00:01.000Z')
      await store.add('u1', n)
      n.attributes.verb = 'changed'
      const got = await store.get('u1', 'n1')
      assert.equal(got?.attributes.verb, 'commented')
      if (got) got.attributes.verb = 'changed again'
      assert.equal((await store.get('u1', 'n1'))?.attributes.verb, 'commented')
    })

    it('keeps the users apart, and keeps each field of the resource', async () => {
      const store = await open()
      const n = { ...make('n1', '2026-12-03T10:00:01.000Z') }
      n.attributes = { ...n.attributes, body: 'Hello', url: '/p/1' }
      await store.add('u1', n)
      await store.add('u2', make('n1', '2026-12-03T10:00:02.000Z'))
      assert.deepEqual(await store.get('u1', 'n1'), n)
      assert.equal(await store.get('u3', 'n1'), null)
      await store.update('u2', 'n1', { seenAt: '2026-12-03T12:00:00.000Z' })
      assert.equal((await store.get('u1', 'n1'))?.attributes.seenAt, null)
      assert.equal((await store.get('u2', 'n1'))?.attributes.seenAt, '2026-12-03T12:00:00.000Z')
    })

    it('goes on after a cursor that left the filter, and is empty for an unknown cursor', async () => {
      const store = await open()
      await store.add('u1', make('n1', '2026-12-03T10:00:01.000Z'))
      await store.add('u1', make('n2', '2026-12-03T10:00:02.000Z'))
      await store.update('u1', 'n2', { readAt: '2026-12-03T11:00:00.000Z' })
      assert.deepEqual(
        (await store.list('u1', { filter: 'unread', before: 'n2' })).data.map(n => n.id),
        ['n1'],
      )
      assert.deepEqual(await store.list('u1', { before: 'nope' }), { data: [], next: null })
      assert.deepEqual(
        (await store.list('u1', { before: 'n2' })).data.map(n => n.id),
        ['n1'],
      )
    })

    it('keeps the limit between 1 and 100', async () => {
      const store = await open()
      for (let i = 0; i < 3; i++)
        await store.add('u1', make(`n${i}`, `2026-12-03T10:00:0${i}.000Z`))
      assert.equal((await store.list('u1', { limit: 0 })).data.length, 1)
      assert.equal((await store.list('u1', { limit: 1000 })).data.length, 3)
    })
  })
}

const docStores: [string, (maxDocBytes?: number) => Promise<DocPersistence>][] = [
  ['MemoryDocPersistence', async maxDocBytes => new MemoryDocPersistence({ maxDocBytes })],
  [
    'SqlDocPersistence',
    async maxDocBytes =>
      new SqlDocPersistence(tenantDb(await fresh(), CONFIGURED_TENANT), { maxDocBytes }),
  ],
]

for (const [name, open] of docStores) {
  describe(name, () => {
    it('keeps the updates of each document in order', async () => {
      const docs = await open()
      await docs.append('r', 'body', 'AA==')
      await docs.append('r', 'body', 'AQ==')
      await docs.append('r', 'title', 'Ag==')
      await docs.append('r2', 'body', 'Aw==')
      assert.deepEqual(await docs.load('r', 'body'), ['AA==', 'AQ=='])
      assert.deepEqual(await docs.load('r', 'none'), [])
    })

    it('refuses an update over maxDocBytes', async () => {
      const docs = await open(8)
      await docs.append('r', 'd', 'AAEC')
      await docs.append('r', 'd', 'AAED')
      assert.deepEqual(await docs.load('r', 'd'), ['AAEC', 'AAED'])
      await assert.rejects(async () => docs.append('r', 'd', 'AAEE'), TooLargeError)
      assert.deepEqual(await docs.load('r', 'other'), [])
    })
  })
}

describe('MemoryNotificationStore reads', () => {
  it('does not keep a user that it only read', async () => {
    const store = new MemoryNotificationStore()
    await store.list('nobody', {})
    await store.unreadCount('nobody')
    assert.equal(store.users, 0)
  })
})

describe('SqlDocPersistence compaction', () => {
  it('merges the updates of a document into one, and keeps the content', async () => {
    const merge = (updates: string[]) => toBase64(Y.mergeUpdates(updates.map(fromBase64)))
    const docs = new SqlDocPersistence(tenantDb(await fresh(), CONFIGURED_TENANT), {
      merge,
      compactAfter: 3,
    })
    const doc = new Y.Doc()
    doc.on('update', (update: Uint8Array) => void docs.append('doc:1', 'body', toBase64(update)))
    const text = doc.getText('t')
    for (const word of ['one ', 'two ', 'three ', 'four ']) {
      text.insert(text.length, word)
      // Each append ends before the next change.
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    const stored = await docs.load('doc:1', 'body')
    assert.ok(stored.length < 4, `compacted to ${stored.length} updates`)
    const copy = new Y.Doc()
    for (const update of stored) Y.applyUpdate(copy, fromBase64(update))
    assert.equal(copy.getText('t').toString(), 'one two three four ')
  })
})

describe('SqlDocPersistence compaction at the same time as a save', () => {
  it('keeps an update that comes in after the read, with a lower number', async () => {
    const plain = await fresh()
    const save = (on: Db, seq: number, data: string) =>
      on.query(
        `insert into doc_updates (seq, tenant_id, room, doc, data) values ($1, $2, 'doc:1', 'body', $3)`,
        [seq, CONFIGURED_TENANT, data],
      )
    await save(plain, 1_000_001, 'A')
    await save(plain, 1_000_003, 'C')
    // Another request took the number 1,000,002 earlier, and its save ends after the read.
    const racing: Db = {
      ...plain,
      transaction: work =>
        plain.transaction(tx =>
          work({
            ...tx,
            query: async <R extends object>(sql: string, params?: unknown[]) => {
              const result = await tx.query<R>(sql, params)
              if (/^select seq/.test(sql)) await save(tx, 1_000_002, 'B')
              return result
            },
          }),
        ),
    }
    const docs = new SqlDocPersistence(tenantDb(racing, CONFIGURED_TENANT), {
      merge: updates => updates.join('+'),
    })
    await docs.mergeStored('doc:1', 'body')
    const stored = await new SqlDocPersistence(plain).load('doc:1', 'body')
    assert.deepEqual(stored.sort(), ['A+C', 'B'])
  })
})

describe('migrate', () => {
  it('applies each migration once', async () => {
    assert.deepEqual(await migrate(db), [])
    const { rows } = await db.query<{ n: number }>('select count(*)::int as n from kb_migrations')
    assert.equal(rows[0]?.n, MIGRATIONS.length)
  })
})

describe('a transaction on Postgres', () => {
  it('gives the error of the work, also when the rollback fails, and drops the connection', async () => {
    const pool = pg.Pool.prototype as { connect: unknown }
    const { connect } = pool
    const released: unknown[] = []
    pool.connect = async () => ({
      query: async (sql: string) => {
        if (sql === 'rollback') throw new Error('Connection terminated')
        return { rows: [] }
      },
      release: (error?: unknown) => void released.push(error),
    })
    const db = postgresDb('postgres://u:p@db.example.com/kb')
    try {
      const work = db.transaction(() => Promise.reject(new Error('a bad row')))
      await assert.rejects(work, /a bad row/)
      assert.match(String(released[0]), /Connection terminated/)
      assert.equal(await db.transaction(async tx => tx.transaction(async () => 'done')), 'done')
      assert.equal(released[1], undefined)
    } finally {
      pool.connect = connect
      await db.close()
    }
  })
})
