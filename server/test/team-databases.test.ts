// A team database on the hosted server (PRD Storage and Hosting Modes, FR-10, FR-11, NFR-5,
// ADR-0008): the URL check, the sealed URL, the move of the rows in the two directions, the
// read-only time of a move, the pools, the purge, and the storage routes of an owner.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, describe, it } from 'node:test'
import type { Kb } from '../src/app.ts'
import { pgliteDb, migrate, tenantDb } from '../src/db.ts'
import type { Db } from '../src/db.ts'
import { checkDatabaseUrl, openSealed, seal } from '../src/seal.ts'
import { LEAVE_CHECK_MS, LinkError, TeamDatabases } from '../src/team-databases.ts'
import { moveRows, prepare } from '../src/team-rows.ts'
import type { Tenant } from '../src/tenants.ts'
import { TenantStore } from '../src/tenants.ts'
import type { KbUser, Thread } from '../src/types.ts'
import { testDb } from './helpers.ts'
import { sessionOf, testKb } from './kb.ts'
import { ANA, CY, PRD, PRD_HASH, anchorOf, world } from './world.ts'

const ORIGIN = 'http://kb.test'
const KEY = 'a-database-key-with-more-than-32-characters'
const TEAM_URL = 'postgres://acme:pw@db.acme.example:5432/kb'
const ACME = {
  installationId: 801,
  accountId: 9301,
  account: 'Acme-Labs',
  accountType: 'Organization' as const,
}
const OTHER = {
  installationId: 802,
  accountId: 9302,
  account: 'Other-Co',
  accountType: 'Organization' as const,
}

function threadRow(authorId = ANA.id): Thread {
  return {
    id: randomUUID(),
    page: PRD,
    anchor: anchorOf('the text'),
    state: 'open',
    anchorLost: false,
    checkedHash: PRD_HASH,
    authorId,
    resolvedById: null,
    createdAt: new Date().toISOString(),
    resolvedAt: null,
  }
}

/** The database, with a close that does nothing: the test closes it, not the pool. */
const kept = (db: Db): Db => ({
  query: (sql, params) => db.query(sql, params),
  transaction: work => db.transaction(work),
  close: async () => {},
})

/** A database that gives this error, or the answer of `query`, for each query. */
const broken = (query: () => Promise<never>): Db => ({
  query,
  transaction: async work => work(broken(query)),
  close: async () => {},
})

/** The database, with a step after each query, also in a transaction. */
function stepping(db: Db, step: (sql: string, on: Db) => Promise<void>): Db {
  return {
    query: async (sql, params) => {
      const result = await db.query(sql, params)
      await step(sql, db)
      return result as never
    },
    transaction: work => db.transaction(tx => work(stepping(tx, step))),
    close: async () => {},
  }
}

/**
 * The database, and each `lost` transaction that it does loses its answer: the connection goes
 * away after the commit. `down` is true while the database takes no connection.
 */
function losing(db: Db, on: { lost: number; down?: boolean; downAfter?: boolean }): Db {
  const gone = () => new Error('Connection terminated unexpectedly')
  return {
    query: (sql, params) => (on.down ? Promise.reject(gone()) : db.query(sql, params)),
    transaction: async work => {
      if (on.down) throw gone()
      const result = await db.transaction(work)
      if (on.lost === 0) return result
      on.lost--
      on.down = on.downAfter ?? false
      throw gone()
    },
    close: async () => {},
  }
}

/** The bytes of a file: each value of a byte. */
const FILE = Uint8Array.from({ length: 256 }, (_, i) => i)

const NEXT_URL = 'postgres://acme:pw@db2.acme.example:5432/kb'

const LATE = `insert into doc_updates (tenant_id, room, doc, data) values ($1, 'note:1', 'n1', 'LATE')`

/** The rows of a tenant in one table of a database, as the system sees them. */
async function count(db: Db, table: string, tenantId: string): Promise<number> {
  const { rows } = await db.query<{ n: number | string }>(
    `select count(*) as n from ${table} where tenant_id = $1`,
    [tenantId],
  )
  return Number(rows[0]?.n ?? 0)
}

describe('the URL of a team database', () => {
  it('takes a postgres URL of a public host', () => {
    for (const url of [
      TEAM_URL,
      'postgresql://u:p@ep-cool-1.us-east-2.aws.neon.tech/kb?sslmode=require',
    ])
      assert.equal(checkDatabaseUrl(url), null, url)
  })

  it('refuses another scheme, a local host and a private address', () => {
    for (const url of [
      'mysql://u:p@db.example.com/kb',
      'not a url',
      'postgres://u:p@localhost/kb',
      'postgres://u:p@127.0.0.1/kb',
      'postgres://u:p@10.1.2.3/kb',
      'postgres://u:p@172.16.0.9/kb',
      'postgres://u:p@192.168.1.5/kb',
      'postgres://u:p@169.254.169.254/kb',
      'postgres://u:p@[::1]/kb',
      'postgres://u:p@0.0.0.0/kb',
      'postgres://u:p@[::ffff:127.0.0.1]/kb',
    ])
      assert.notEqual(checkDatabaseUrl(url), null, url)
  })

  it('refuses a private host in each form that the Postgres client reads', () => {
    for (const url of [
      'postgres://u:p@db.example.com/kb?host=127.0.0.1',
      'postgres://u:p@db.example.com/kb?sslmode=require&hostaddr=10.0.0.1',
      'postgres://u:p@%6cocalhost/kb',
      'postgres://u:p@localhost./kb',
      'postgres://u:p@127.1/kb',
      'postgres://u:p@2130706433/kb',
      'postgres://u:p@0x7f000001/kb',
      'postgres://u:p@%2Fvar%2Frun%2Fpostgresql/kb',
      'postgres://u:p@%zz/kb',
    ])
      assert.notEqual(checkDatabaseUrl(url), null, url)
  })

  it('refuses a parameter that names a file of the server', () => {
    for (const name of ['sslcert', 'sslkey', 'sslrootcert'])
      assert.notEqual(checkDatabaseUrl(`${TEAM_URL}?${name}=/etc/passwd`), null, name)
  })
})

describe('a sealed URL', () => {
  it('opens with the same key only', () => {
    const sealed = seal(KEY, TEAM_URL)
    assert.ok(!sealed.includes('db.acme.example'), 'the sealed text does not show the URL')
    assert.equal(openSealed(KEY, sealed), TEAM_URL)
    assert.throws(() => openSealed('another-key-with-more-than-32-characters!!', sealed))
  })
})

describe('the move of a tenant', () => {
  let shared: Db
  let team: Db
  let store: TenantStore
  let acme: Tenant
  let other: Tenant
  let databases: TeamDatabases
  let opened: { url: string; max: number }[]

  before(async () => {
    shared = await testDb()
  })

  after(async () => {
    await shared.close()
  })

  beforeEach(async () => {
    await world(shared)
    store = new TenantStore(shared)
    acme = await store.upsertInstalled(ACME)
    other = await store.upsertInstalled(OTHER)
    team = await pgliteDb()
    opened = []
    databases = new TeamDatabases({
      db: shared,
      key: KEY,
      connect: (url, max) => {
        opened.push({ url, max })
        return kept(team)
      },
      onError: error => assert.fail(String(error)),
    })
    const scoped = tenantDb(shared, acme.id)
    const thread = threadRow()
    await scoped.query(
      `insert into threads (id, page, anchor, state, anchor_lost, checked_hash, author_id, created_at)
       values ($1, $2, $3, 'open', false, $4, $5, now())`,
      [thread.id, thread.page, JSON.stringify(thread.anchor), thread.checkedHash, ANA.id],
    )
    await scoped.query(
      `insert into comments (id, thread_id, body, author_id, created_at) values ($1, $2, 'In Acme', $3, now())`,
      [randomUUID(), thread.id, ANA.id],
    )
    await scoped.query(`insert into doc_updates (room, doc, data) values ('note:1', 'n1', 'AAA')`)
    await scoped.query(
      `insert into inlay_storage_entries (owner, id, name, type) values ($1, 'f', 'F', 'folder'), ($1, 'd', 'D', 'board')`,
      [acme.id],
    )
    await scoped.query(
      `insert into inlay_storage_members (owner, folder, document) values ($1, 'f', 'd')`,
      [acme.id],
    )
    await scoped.query('insert into inlay_storage_blobs (key, bytes) values ($1, $2)', [
      `${acme.id}/e/d/v/1`,
      FILE,
    ])
    await tenantDb(shared, other.id).query(
      `insert into doc_updates (room, doc, data) values ('note:9', 'n9', 'BBB')`,
    )
  })

  it('moves the files of the drive with their bytes, there and back', async () => {
    const drive = [
      ['inlay_storage_entries', 2],
      ['inlay_storage_members', 1],
      ['inlay_storage_blobs', 1],
    ] as const
    const check = async (from: Db, to: Db) => {
      for (const [table, n] of drive) {
        assert.equal(await count(from, table, acme.id), 0, table)
        assert.equal(await count(to, table, acme.id), n, table)
      }
      const { rows } = await to.query<{ bytes: Uint8Array }>(
        'select bytes from inlay_storage_blobs',
      )
      assert.deepEqual(Uint8Array.from(rows[0]?.bytes ?? []), FILE)
    }
    await databases.link(acme, TEAM_URL)
    await check(shared, team)
    await databases.unlink(acme.id)
    await check(team, shared)
  })

  it('moves the rows of the tenant to the team database, and leaves the other tenants', async () => {
    await databases.link(acme, TEAM_URL)
    for (const table of ['threads', 'comments', 'doc_updates']) {
      assert.equal(
        await count(shared, table, acme.id),
        0,
        `no ${table} of Acme in the shared database`,
      )
      assert.equal(
        await count(team, table, acme.id),
        1,
        `the ${table} of Acme in the team database`,
      )
    }
    assert.equal(await count(shared, 'doc_updates', other.id), 1, 'the rows of Other stay')
    assert.deepEqual(await databases.info(acme.id), {
      provider: 'url',
      project: '',
      state: 'linked',
      error: '',
    })
    assert.deepEqual(opened, [{ url: TEAM_URL, max: 2 }], 'one pool of 2 connections or less')
  })

  /** The team database, with a change of each row of a table that leaves it. */
  const changing = (
    change: (row: Record<string, unknown>) => Record<string, unknown>,
    table = 'threads',
  ): Db => ({
    ...team,
    transaction: work =>
      team.transaction(tx =>
        work({
          ...tx,
          query: async <R extends object>(sql: string, params?: unknown[]) => {
            const { rows } = await tx.query<R>(sql, params)
            if (!sql.includes(`delete from ${table}`)) return { rows }
            return { rows: rows.map(row => change(row as Record<string, unknown>) as R) }
          },
        }),
      ),
  })

  it('takes no row of another tenant from a team database', async () => {
    await prepare(team, acme)
    await moveRows(shared, team, acme.id)
    const from = changing(row => ({ ...row, tenant_id: other.id }))
    await assert.rejects(moveRows(from, shared, acme.id), /another tenant/)
    assert.equal(await count(shared, 'threads', other.id), 0)
    assert.equal(await count(team, 'threads', acme.id), 1, 'the row stays')
  })

  it('does not change a row of another tenant that has the same id', async () => {
    const theirs = threadRow()
    await tenantDb(shared, other.id).query(
      `insert into threads (id, page, anchor, state, anchor_lost, checked_hash, author_id, created_at)
       values ($1, 'theirs', $2, 'open', false, $3, $4, now())`,
      [theirs.id, JSON.stringify(theirs.anchor), theirs.checkedHash, ANA.id],
    )
    await prepare(team, acme)
    await moveRows(shared, team, acme.id)
    await team.query('delete from comments')
    await assert.rejects(
      moveRows(
        changing(row => ({ ...row, id: theirs.id })),
        shared,
        acme.id,
      ),
      /another tenant/,
    )
    const { rows } = await shared.query('select page, tenant_id from threads')
    assert.deepEqual(rows, [{ page: 'theirs', tenant_id: other.id }])
  })

  it('takes no comment on a thread of another tenant', async () => {
    const theirs = threadRow()
    await tenantDb(shared, other.id).query(
      `insert into threads (id, page, anchor, state, anchor_lost, checked_hash, author_id, created_at)
       values ($1, 'theirs', $2, 'open', false, $3, $4, now())`,
      [theirs.id, JSON.stringify(theirs.anchor), theirs.checkedHash, ANA.id],
    )
    await prepare(team, acme)
    await moveRows(shared, team, acme.id)
    const from = changing(row => ({ ...row, thread_id: theirs.id }), 'comments')
    await assert.rejects(moveRows(from, shared, acme.id), /another tenant/)
    assert.equal(await count(shared, 'comments', acme.id), 0)
    assert.equal(await count(team, 'comments', acme.id), 1, 'the row stays')
  })

  it('reads the name of a column as a name only', async () => {
    await prepare(team, acme)
    await moveRows(shared, team, acme.id)
    const name = 'page) select 1; --'
    const from = changing(({ page, ...row }) => ({ ...row, [name]: page }))
    await assert.rejects(
      moveRows(from, shared, acme.id),
      /column "page\) select 1; --" .*does not exist/,
    )
    assert.equal(await count(team, 'threads', acme.id), 1, 'the row stays')
  })

  it('keeps the URL sealed in the shared database', async () => {
    await databases.link(acme, TEAM_URL)
    const { rows } = await shared.query<{ url_sealed: string }>(
      'select url_sealed from tenant_databases',
    )
    assert.equal(rows.length, 1)
    assert.ok(!rows[0]?.url_sealed.includes('db.acme.example'))
  })

  it('gives a linked tenant its team database, with the rules of a tenant', async () => {
    await databases.link(acme, TEAM_URL)
    const route = await databases.route(acme.id)
    assert.equal(route.readOnly, false)
    const db = tenantDb(route.db, acme.id)
    const thread = threadRow(CY.id)
    await db.query(
      `insert into threads (id, page, anchor, state, anchor_lost, checked_hash, author_id, created_at)
       values ($1, $2, $3, 'open', false, $4, $5, now())`,
      [thread.id, thread.page, JSON.stringify(thread.anchor), thread.checkedHash, CY.id],
    )
    assert.equal(await count(team, 'threads', acme.id), 2, 'a new thread goes to the team database')
    assert.equal(
      (await tenantDb(route.db, other.id).query('select * from threads')).rows.length,
      0,
      'row-level security works in the team database too',
    )
  })

  it('gives the shared database, read-only, while the rows move', async () => {
    await shared.query(
      `insert into tenant_databases (tenant_id, provider, url_sealed, state) values ($1, 'url', $2, 'copying')`,
      [acme.id, seal(KEY, TEAM_URL)],
    )
    const route = await databases.route(acme.id)
    assert.equal(route.readOnly, true)
    await assert.rejects(
      tenantDb(route.db, acme.id, { readOnly: true }).query(
        `insert into doc_updates (room, doc, data) values ('note:1', 'n1', 'CCC')`,
      ),
      /read-only/,
    )
  })

  it('moves a row that comes late to the shared database on the next route', async () => {
    await databases.link(acme, TEAM_URL)
    await tenantDb(shared, acme.id).query(
      `insert into doc_updates (room, doc, data) values ('note:1', 'n1', 'LATE')`,
    )
    await databases.route(acme.id)
    assert.equal(await count(shared, 'doc_updates', acme.id), 0)
    assert.equal(await count(team, 'doc_updates', acme.id), 2)
  })

  it('moves the rows back when the owner chooses the hosted database', async () => {
    await databases.link(acme, TEAM_URL)
    await databases.unlink(acme.id)
    assert.equal(await count(shared, 'threads', acme.id), 1)
    assert.equal(await count(shared, 'comments', acme.id), 1)
    assert.equal(await count(team, 'threads', acme.id), 0)
    assert.equal(await databases.info(acme.id), null)
    assert.equal((await databases.route(acme.id)).db, shared)
  })

  it('takes the rows along when the owner links another database', async () => {
    const next = await pgliteDb()
    const all = new TeamDatabases({
      db: shared,
      key: KEY,
      connect: url => kept(url === TEAM_URL ? team : next),
      onError: error => assert.fail(String(error)),
    })
    await all.link(acme, TEAM_URL)
    await all.link(acme, 'postgres://acme:pw@db2.acme.example:5432/kb')
    assert.equal(await count(next, 'threads', acme.id), 1)
    assert.equal(await count(next, 'comments', acme.id), 1)
    assert.equal(await count(team, 'threads', acme.id), 0)
    await next.close()
  })

  it('stays on the old database when its rows cannot move to another one', async () => {
    let up = true
    const old: Db = {
      query: (sql, params) => team.query(sql, params),
      transaction: work => (up ? team.transaction(work) : Promise.reject(new Error('is down'))),
      close: async () => {},
    }
    const all = new TeamDatabases({ db: shared, key: KEY, connect: () => old, onError: () => {} })
    await all.link(acme, TEAM_URL)
    up = false
    await assert.rejects(all.link(acme, 'postgres://acme:pw@db2.acme.example/kb'), /is down/)
    assert.equal((await all.info(acme.id))?.state, 'linked')
    assert.equal(await count(team, 'threads', acme.id), 1)
  })

  it('takes a new password of the same database, also when the old one does not work', async () => {
    const connect = (url: string) => {
      if (url !== TEAM_URL) return kept(team)
      const refused = () => Promise.reject(new Error('bad password'))
      return changed ? { query: refused, transaction: refused, close: async () => {} } : kept(team)
    }
    let changed = false
    const all = new TeamDatabases({ db: shared, key: KEY, connect, onError: () => {} })
    await all.link(acme, TEAM_URL)
    changed = true
    await all.link(acme, 'postgres://acme:new@db.acme.example:5432/kb')
    assert.equal((await all.info(acme.id))?.state, 'linked')
    assert.equal(await count(team, 'threads', acme.id), 1)
  })

  it('takes the rows along to another project behind the same pooler', async () => {
    const at = (user: string, rest = '') =>
      `postgres://${user}@pooler.example.com:6543/postgres${rest}`
    const next = await pgliteDb()
    const all = new TeamDatabases({
      db: shared,
      key: KEY,
      connect: url => kept(url.includes('two') ? next : team),
      onError: error => assert.fail(String(error)),
    })
    await all.link(acme, at('postgres.one:pw'))
    for (const same of [
      at('postgres.one:new'),
      at('writer.one:pw'),
      at('postgres%2Eone:pw'),
      at('postgres.one:pw', '?sslmode=require'),
    ]) {
      await all.link(acme, same)
      assert.equal(await count(team, 'threads', acme.id), 1, `${same} is the same database`)
    }
    for (const other of [
      at('postgres.two:pw'),
      at('postgres%2Etwo:pw'),
      at('x:pw', '?user=postgres.two'),
      at('postgres.one:pw', '?options=reference%3Dtwo'),
    ]) {
      await all.link(acme, other)
      assert.equal(await count(team, 'threads', acme.id), 0, `${other} is another database`)
      assert.equal(await count(next, 'threads', acme.id), 1)
      await all.link(acme, at('postgres.one:pw'))
      assert.equal(await count(team, 'threads', acme.id), 1)
    }
    await next.close()
  })

  it('ends a move when only the answer of its commit was lost', async () => {
    const inTeam = { lost: 0 }
    const inShared = { lost: 0 }
    const all = new TeamDatabases({
      db: losing(shared, inShared),
      key: KEY,
      connect: () => losing(team, inTeam),
      onError: error => assert.fail(String(error)),
    })
    inShared.lost = 1
    await all.link(acme, TEAM_URL)
    assert.equal((await all.info(acme.id))?.state, 'linked')
    assert.equal(await count(team, 'threads', acme.id), 1)
    inTeam.lost = 1
    await all.unlink(acme.id)
    assert.equal(await all.info(acme.id), null)
    assert.equal(await count(shared, 'threads', acme.id), 1)
    assert.equal((await all.route(acme.id)).readOnly, false)
  })

  it('gives the shared database when the tenant left, and the server did not learn it', async () => {
    const errors: unknown[] = []
    const inTeam = { lost: 0, down: false, downAfter: true }
    const all = new TeamDatabases({
      db: shared,
      key: KEY,
      connect: () => losing(team, inTeam),
      onError: error => void errors.push(error),
    })
    await all.link(acme, TEAM_URL)
    inTeam.lost = 1
    await assert.rejects(all.unlink(acme.id), /terminated/)
    await assert.rejects(all.route(acme.id), /terminated/, 'nobody knows it while it is down')
    assert.equal((await all.info(acme.id))?.state, 'linked')
    inTeam.down = false
    const { db } = await all.route(acme.id)
    assert.equal(db, shared)
    assert.equal(await all.info(acme.id), null)
    assert.equal(await count(shared, 'threads', acme.id), 1)
    assert.equal(await count(shared, 'comments', acme.id), 1)
    assert.equal(errors.length, 1, 'the server says it')
  })

  it('keeps the link when a late row cannot move for another reason', async () => {
    await databases.link(acme, TEAM_URL)
    await shared.query(LATE, [acme.id])
    const refusing: Db = {
      ...kept(team),
      transaction: () => Promise.reject(new Error('the disk is full')),
    }
    const all = new TeamDatabases({
      db: shared,
      key: KEY,
      connect: () => refusing,
      onError: () => {},
    })
    await assert.rejects(all.route(acme.id), /disk is full/)
    assert.equal((await all.info(acme.id))?.state, 'linked')
    assert.equal(await count(shared, 'doc_updates', acme.id), 1)
  })

  /** The shared database, where these queries fail this many times. */
  function failing(query: RegExp, times: number): Db {
    let left = times
    const on = (db: Db): Db => ({
      query: (sql, params) => {
        if (left === 0 || !query.test(`${sql} ${JSON.stringify(params)}`))
          return db.query(sql, params)
        left--
        return Promise.reject(new Error('no connection'))
      },
      transaction: work => db.transaction(tx => work(on(tx))),
      close: async () => {},
    })
    return on(shared)
  }

  /** Another instance links another database now: as after the loss of the lock. */
  const linkElsewhere = (state = 'linked') =>
    shared.query('update tenant_databases set url_sealed = $1, state = $2 where tenant_id = $3', [
      seal(KEY, NEXT_URL),
      state,
      acme.id,
    ])

  const twoDatabases = (db: Db, next: Db) =>
    new TeamDatabases({
      db,
      key: KEY,
      connect: url => kept(url === TEAM_URL ? team : next),
      onError: error => assert.fail(String(error)),
    })

  it('saves each state of a move with a second try', async () => {
    for (const query of [/^insert into tenant_databases/, /^update tenant_databases .*"linked"/s]) {
      const all = twoDatabases(failing(query, 1), team)
      await all.link(acme, TEAM_URL)
      assert.equal((await all.info(acme.id))?.state, 'linked')
      await all.unlink(acme.id)
    }
    for (const query of [
      /^update tenant_databases .*"unlinking"/s,
      /^delete from tenant_databases/,
    ]) {
      await databases.link(acme, TEAM_URL)
      const all = twoDatabases(failing(query, 1), team)
      await all.unlink(acme.id)
      assert.equal(await all.info(acme.id), null)
      assert.equal(await count(shared, 'threads', acme.id), 1)
    }
    // The save arrives, and only its answer is lost.
    let lost = 1
    const all = twoDatabases(
      stepping(shared, async sql => {
        if (/^insert into tenant_databases/.test(sql) && lost-- > 0) throw new Error('no answer')
      }),
      team,
    )
    await all.link(acme, TEAM_URL)
    assert.equal((await all.info(acme.id))?.state, 'linked')
  })

  it('replaces only the link that it read', async () => {
    const next = await pgliteDb()
    await prepare(next, acme)
    const during = async (step: RegExp, change: () => Promise<unknown>) => {
      const now = async () => (await shared.query('select * from tenant_databases')).rows
      let changed: unknown[] | null = null
      const all = twoDatabases(
        stepping(shared, async sql => {
          if (changed || !step.test(sql)) return
          await change()
          changed = await now()
        }),
        next,
      )
      await assert.rejects(all.link(acme, TEAM_URL), /another change of the link/)
      assert.deepEqual(await now(), changed)
    }
    const read = /^select .*url_sealed .*from tenant_databases/s
    // There was no link at the read, and another instance made one.
    await during(read, () =>
      shared.query(
        `insert into tenant_databases (tenant_id, provider, url_sealed, state) values ($1, 'url', $2, 'failed')`,
        [acme.id, seal(KEY, NEXT_URL)],
      ),
    )
    // The same, with another link at the read.
    await during(read, () => linkElsewhere('failed'))
    // Another instance ends its move of the link that this one read.
    await shared.query(`update tenant_databases set state = 'copying'`)
    await during(/^select \(exists/, () =>
      shared.query(`update tenant_databases set state = 'linked'`),
    )
    await next.close()
  })

  it('has the rows and the state of a link together, also when each try fails', async () => {
    for (const lost of [1, 2]) {
      const on = { lost: 0 }
      const all = new TeamDatabases({
        db: losing(shared, on),
        key: KEY,
        connect: () => kept(team),
        onError: error => assert.fail(String(error)),
      })
      on.lost = lost
      await all.link(acme, TEAM_URL).catch(error => assert.match(String(error), /terminated/))
      assert.equal(on.lost, 0)
      assert.equal(await count(team, 'threads', acme.id), 1)
      assert.equal((await all.info(acme.id))?.state, 'linked', `${lost} answers were lost`)
      await databases.unlink(acme.id)
    }
  })

  it('does not say that the rows are in a database that they did not reach', async () => {
    const none = await pgliteDb()
    const all = twoDatabases(shared, none)
    await shared.query(
      `insert into tenant_databases (tenant_id, provider, url_sealed, state) values ($1, 'url', $2, 'copying')`,
      [acme.id, seal(KEY, NEXT_URL)],
    )
    await assert.rejects(all.unlink(acme.id), /does not exist/)
    assert.equal((await all.info(acme.id))?.state, 'copying')
    await none.close()
  })

  it('lets a late row leave only to the link of now', async () => {
    const next = await pgliteDb()
    await prepare(next, acme)
    await databases.link(acme, TEAM_URL)
    await shared.query(LATE, [acme.id])
    let when: RegExp | null = /^select \(exists/
    const all = twoDatabases(
      stepping(shared, async sql => {
        if (!when?.test(sql)) return
        when = null
        await linkElsewhere()
      }),
      next,
    )
    assert.equal((await all.route(acme.id)).readOnly, false)
    assert.equal(when, null)
    assert.equal(await count(next, 'doc_updates', acme.id), 1)
    assert.equal(await count(team, 'doc_updates', acme.id), 1, 'no copy goes to the old one')
    await next.close()
  })

  it('changes only its own link', async () => {
    const next = await pgliteDb()
    await prepare(next, acme)
    const plain = twoDatabases(shared, next)
    let when: RegExp | null = /^insert into tenants/
    const other = async (sql: string) => {
      if (!when?.test(sql)) return
      when = null
      await linkElsewhere()
    }
    const all = new TeamDatabases({
      db: stepping(shared, other),
      key: KEY,
      connect: url => stepping(url === TEAM_URL ? team : next, other),
      onError: error => assert.fail(String(error)),
    })
    const stays = async () => {
      const { rows } = await shared.query<{ url_sealed: string; state: string; error: string }>(
        'select url_sealed, state, error from tenant_databases',
      )
      assert.equal(rows.length, 1)
      assert.equal(openSealed(KEY, rows[0]?.url_sealed ?? ''), NEXT_URL)
      assert.deepEqual([rows[0]?.state, rows[0]?.error], ['linked', ''])
    }
    await assert.rejects(all.link(acme, TEAM_URL), /another change of the link/)
    await stays()
    assert.equal(await count(shared, 'threads', acme.id), 1, 'the rows stayed')
    assert.equal((await all.route(acme.id)).readOnly, false)
    assert.equal(await count(next, 'threads', acme.id), 1, 'and to the link of now')
    // The next change starts from the new link, and it changes again before the rows leave.
    await plain.link(acme, TEAM_URL)
    when = /^select provider/
    await assert.rejects(all.unlink(acme.id), /another change of the link/)
    await stays()
    assert.equal(await count(team, 'threads', acme.id), 1, 'no row moved')
    await plain.link(acme, TEAM_URL)
    when = /^delete from tenants/
    await all.unlink(acme.id)
    await stays()
    await next.close()
  })

  it('removes only the link that the tenant left', async () => {
    const next = await pgliteDb()
    let change = async () => {}
    const at: Db = {
      ...kept(shared),
      query: async (sql, params) => {
        if (/^delete from tenant_databases/.test(sql)) await change()
        return shared.query(sql, params)
      },
    }
    const errors: unknown[] = []
    const all = new TeamDatabases({
      db: at,
      key: KEY,
      connect: url => kept(url === TEAM_URL ? team : next),
      onError: error => void errors.push(error),
    })
    const left = async () => {
      await all.link(acme, TEAM_URL)
      await shared.query(LATE, [acme.id])
      await team.query('delete from tenants where id = $1', [acme.id])
    }
    await left()
    change = async () => {
      await prepare(next, acme)
      await linkElsewhere()
    }
    assert.equal((await all.route(acme.id)).readOnly, false)
    assert.equal((await all.info(acme.id))?.state, 'linked', 'the new link stays')
    assert.equal(await count(next, 'doc_updates', acme.id), 1)
    change = async () => {}
    await left()
    change = async () =>
      void (await shared.query(`update tenant_databases set state = 'unlinking'`))
    assert.equal((await all.route(acme.id)).readOnly, true)
    assert.equal((await all.info(acme.id))?.state, 'unlinking', 'the move of another one goes on')
    assert.equal(errors.length, 2)
    await next.close()
  })

  it('does the moves of a tenant one after the other', async () => {
    const next = await pgliteDb()
    let second: Promise<void> | undefined
    // The second change comes when the first one has the tables of the new database, and the
    // first one waits for it for a time.
    const slow = stepping(next, async sql => {
      if (second || !sql.startsWith('insert into tenants')) return
      second = all.unlink(acme.id)
      await Promise.race([second, new Promise(resolve => setTimeout(resolve, 300))])
    })
    const all = new TeamDatabases({
      db: shared,
      key: KEY,
      connect: url => (url === TEAM_URL ? kept(team) : slow),
      onError: error => assert.fail(String(error)),
    })
    await all.link(acme, TEAM_URL)
    await all.link(acme, NEXT_URL)
    await second
    assert.equal(await all.info(acme.id), null, 'the last change wins')
    assert.equal(await count(shared, 'threads', acme.id), 1)
    assert.equal(await count(shared, 'comments', acme.id), 1)
    assert.equal(await count(next, 'threads', acme.id), 0)
    await next.close()
  })

  it('does the next move of a tenant after one that fails', async () => {
    const all = new TeamDatabases({
      db: shared,
      key: KEY,
      connect: url =>
        url === TEAM_URL ? kept(team) : broken(() => Promise.reject(new Error('x'))),
      onError: () => {},
    })
    const [first, second] = await Promise.allSettled([
      all.link(acme, NEXT_URL),
      all.link(acme, TEAM_URL),
    ])
    assert.deepEqual([first.status, second.status], ['rejected', 'fulfilled'])
    assert.equal(await count(team, 'threads', acme.id), 1)
  })

  it('takes the lock of the tenant in the shared database for each move', async () => {
    const events: string[] = []
    const locking: Db = {
      ...stepping(shared, async sql => {
        if (/ tenant_databases/.test(sql) && !sql.startsWith('select')) events.push('saved')
      }),
      alone: async (key, work) => {
        events.push(`lock ${key}`)
        return work().finally(() => events.push('free'))
      },
    }
    const all = new TeamDatabases({
      db: locking,
      key: KEY,
      connect: () => kept(team),
      onError: error => assert.fail(String(error)),
    })
    const lock = `lock team-database:${acme.id}`
    await all.link(acme, TEAM_URL)
    assert.deepEqual(events, [lock, 'saved', 'saved', 'free'])
    events.length = 0
    await all.unlink(acme.id)
    assert.deepEqual(events, [lock, 'saved', 'saved', 'free'])
  })

  it('stays on its database when a new URL of it cannot have the tables', async () => {
    const other: Db = {
      ...kept(team),
      transaction: work =>
        team.transaction(tx =>
          work({
            ...tx,
            query: (sql, params) =>
              /^alter table/.test(sql)
                ? Promise.reject(new Error('must be owner of table threads'))
                : tx.query(sql, params),
          }),
        ),
    }
    const all = new TeamDatabases({
      db: shared,
      key: KEY,
      connect: url => (url === TEAM_URL ? kept(team) : other),
      onError: error => assert.fail(String(error)),
    })
    await all.link(acme, TEAM_URL)
    await assert.rejects(all.link(acme, 'postgres://other:pw@db.acme.example:5432/kb'), /owner/)
    const info = await all.info(acme.id)
    assert.equal(info?.state, 'linked')
    assert.match(info.error, /must be owner/, 'the owner can read the reason')
    const { db, readOnly } = await all.route(acme.id)
    assert.equal(readOnly, false)
    assert.equal((await tenantDb(db, acme.id).query('select id from threads')).rows.length, 1)
    await all.unlink(acme.id)
    assert.equal(await count(shared, 'threads', acme.id), 1)
  })

  it('changes nothing when it cannot read the old link', async () => {
    await databases.link(acme, TEAM_URL)
    const next = await pgliteDb()
    let fails = true
    const flaky: Db = {
      ...kept(shared),
      query: (sql, params) => {
        if (!fails || !/^select .*url_sealed .*from tenant_databases/s.test(sql))
          return shared.query(sql, params)
        fails = false
        return Promise.reject(new Error('no connection'))
      },
    }
    const all = new TeamDatabases({
      db: flaky,
      key: KEY,
      connect: url => kept(url === TEAM_URL ? team : next),
      onError: error => assert.fail(String(error)),
    })
    await assert.rejects(all.link(acme, NEXT_URL), /no connection/)
    assert.equal((await all.info(acme.id))?.state, 'linked')
    assert.equal(
      (await tenantDb((await all.route(acme.id)).db, acme.id).query('select id from threads')).rows
        .length,
      1,
    )
    fails = true
    await assert.rejects(all.checkLeave(acme.id, NEXT_URL), /no connection/)
    await next.close()
  })

  it('takes the rows along from a move that a stop of the server cut at its end', async () => {
    await databases.link(acme, TEAM_URL)
    await shared.query(`update tenant_databases set state = 'copying'`)
    const next = await pgliteDb()
    const all = new TeamDatabases({
      db: shared,
      key: KEY,
      connect: url => kept(url === TEAM_URL ? team : next),
      onError: error => assert.fail(String(error)),
    })
    await all.link(acme, NEXT_URL)
    assert.equal(await count(next, 'threads', acme.id), 1)
    await next.close()
  })

  it('locks the tables before the rows move, children first on each side', async () => {
    const said: string[] = []
    const heard = (name: string, db: Db) =>
      stepping(db, async sql => {
        const what = /^(lock table .*|alter table \w+|set local .*)$/s.exec(sql)?.[1]
        if (what) said.push(`${name}: ${what}`)
        else if (/delete from (threads|tenants)|insert into threads/.test(sql))
          said.push(`${name}: ${/delete from \w+|insert into threads/.exec(sql)?.[0]}`)
      })
    const all = new TeamDatabases({
      db: heard('shared', shared),
      key: KEY,
      connect: () => heard('team', team),
      onError: error => assert.fail(String(error)),
    })
    await all.link(acme, TEAM_URL)
    const tables =
      'inlay_storage_blobs, inlay_storage_members, inlay_storage_entries, sync_cursors, record_history, doc_updates, comment_events, documents, comments, threads'
    const wait = `set local lock_timeout = '30s'`
    // Postgres can end a connection that is idle in a transaction, as this one while the other
    // side writes.
    const stay = 'set local idle_in_transaction_session_timeout = 0'
    assert.deepEqual(
      said.filter(line => !line.includes('alter table')),
      [
        `shared: ${stay}`,
        'shared: delete from threads',
        `team: ${wait}`,
        `team: lock table ${tables} in row exclusive mode`,
        'team: insert into threads',
      ],
    )
    const order = tables.split(', ')
    const altered = said.flatMap(line => /alter table (\w+)/.exec(line)?.[1] ?? [])
    const last = altered.slice(-5).map(name => order.indexOf(name))
    assert.deepEqual(
      last,
      [...last].sort((a, b) => a - b),
      'the keys go in the same order',
    )
    said.length = 0
    await all.unlink(acme.id)
    assert.deepEqual(said, [
      `team: ${stay}`,
      `team: ${wait}`,
      `team: lock table ${tables} in exclusive mode`,
      'team: delete from threads',
      'team: delete from tenants',
      `shared: ${wait}`,
      `shared: lock table ${tables} in row exclusive mode`,
      'shared: insert into threads',
    ])
  })

  it('moves a row that comes in after the read of its table', async () => {
    let late = 0
    // Another request saves an update directly after the statement that takes the updates.
    const from = stepping(shared, async (sql, on) => {
      if (late > 0 || !/ from doc_updates/.test(sql) || sql.includes('exists')) return
      late++
      await on.query(LATE, [acme.id])
    })
    const all = new TeamDatabases({
      db: from,
      key: KEY,
      connect: () => kept(team),
      onError: error => assert.fail(String(error)),
    })
    await all.link(acme, TEAM_URL)
    await all.route(acme.id)
    assert.equal(late, 1)
    assert.equal(await count(shared, 'doc_updates', acme.id), 0)
    assert.equal(await count(team, 'doc_updates', acme.id), 2)
  })

  it('keeps the order of the updates', async () => {
    for (const data of ['BBB', 'CCC', 'DDD'])
      await tenantDb(shared, acme.id).query(
        `insert into doc_updates (room, doc, data) values ('note:1', 'n1', $1)`,
        [data],
      )
    await databases.link(acme, TEAM_URL)
    const { rows } = await team.query('select data from doc_updates order by seq')
    assert.deepEqual(rows, [{ data: 'AAA' }, { data: 'BBB' }, { data: 'CCC' }, { data: 'DDD' }])
  })

  it('takes no late row into a team database that the tenant left', async () => {
    await databases.link(acme, TEAM_URL)
    const { db } = await databases.route(acme.id)
    await databases.unlink(acme.id)
    await assert.rejects(
      tenantDb(db, acme.id).query(
        `insert into doc_updates (room, doc, data) values ('note:1', 'n1', 'LATE')`,
      ),
      /foreign key/,
    )
    await databases.link(acme, TEAM_URL)
    assert.equal(await count(team, 'doc_updates', acme.id), 1, 'the tenant can come back')
  })

  it('tells each new state of a move after the save, and before the rows move', async () => {
    const events: string[] = []
    const watched = (name: string, db: Db) =>
      stepping(db, async sql => {
        if (/^(insert into|update|delete from) tenant_databases/.test(sql)) events.push('saved')
        if (/ from comments/.test(sql) && /delete/.test(sql)) events.push(`out of ${name}`)
      })
    const all = new TeamDatabases({
      db: watched('shared', shared),
      key: KEY,
      connect: () => watched('team', team),
      onError: error => assert.fail(String(error)),
    })
    const onState = () => void events.push('told')
    await all.link(acme, TEAM_URL, { onState })
    // The second save is in the transaction that takes the rows out.
    assert.deepEqual(events, ['saved', 'told', 'saved', 'out of shared'])
    events.length = 0
    await all.unlink(acme.id, onState)
    assert.deepEqual(events, ['saved', 'told', 'out of team', 'saved'])
  })

  it('refuses a move out of a database that is gone, and not a move that leaves no rows', async () => {
    const NEXT = 'postgres://acme:pw@db2.acme.example/kb'
    const gone = new TeamDatabases({
      db: shared,
      key: KEY,
      connect: () => broken(() => Promise.reject(new Error('secret host'))),
      onError: () => {},
    })
    const refused = (e: unknown) =>
      e instanceof LinkError && e.status === 409 && !e.message.includes('secret')
    await gone.checkLeave(acme.id, NEXT)
    await gone.checkLeave(acme.id, null)
    await databases.link(acme, TEAM_URL)
    await databases.checkLeave(acme.id, NEXT)
    await databases.checkLeave(acme.id, null)
    await assert.rejects(gone.checkLeave(acme.id, NEXT), refused)
    await assert.rejects(gone.checkLeave(acme.id, null), refused)
    await gone.checkLeave(acme.id, 'postgres://acme:new@db.acme.example:5432/kb')
    await shared.query(`update tenant_databases set state = 'failed'`)
    await gone.checkLeave(acme.id, null)
  })

  it('refuses a move out of a database that takes no change', async () => {
    await databases.link(acme, TEAM_URL)
    const readOnly: Db = {
      ...kept(team),
      transaction: work =>
        team.transaction(async tx => {
          await tx.query('set transaction read only')
          return work(tx)
        }),
    }
    const all = new TeamDatabases({
      db: shared,
      key: KEY,
      connect: () => readOnly,
      onError: () => {},
    })
    await assert.rejects(all.checkLeave(acme.id, null), /does not answer, or it refuses/)
  })

  it('does not wait more than 10 seconds for a database that gives no answer', async t => {
    await databases.link(acme, TEAM_URL)
    let asked = () => {}
    const started = new Promise<void>(resolve => (asked = resolve))
    const silent = new TeamDatabases({
      db: shared,
      key: KEY,
      connect: () =>
        broken(() => {
          asked()
          return new Promise(() => {})
        }),
      onError: () => {},
    })
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const check = silent.checkLeave(acme.id, null)
    await started
    t.mock.timers.tick(LEAVE_CHECK_MS)
    await assert.rejects(check, /does not answer/)
  })

  it('says it when another KB_DATABASE_KEY sealed the link', async () => {
    await databases.link(acme, TEAM_URL)
    const other = new TeamDatabases({
      db: shared,
      key: 'another-key-with-more-than-32-characters!!',
      connect: () => kept(team),
      onError: () => {},
    })
    await assert.rejects(other.checkLeave(acme.id, null), /KB_DATABASE_KEY changed/)
    await other.checkLeave(acme.id, 'postgres://acme:pw@db2.acme.example/kb')
  })

  it('keeps all rows in the shared database when the team database refuses them', async () => {
    const broken: Db = {
      query: async () => ({ rows: [] }),
      transaction: async () => {
        throw new Error('the team database refused the write')
      },
      close: async () => {},
    }
    const failing = new TeamDatabases({
      db: shared,
      key: KEY,
      connect: () => broken,
      onError: () => {},
    })
    await assert.rejects(failing.link(acme, TEAM_URL), /refused/)
    assert.equal(await count(shared, 'threads', acme.id), 1)
    assert.equal(await count(shared, 'comments', acme.id), 1)
    assert.equal((await failing.info(acme.id))?.state, 'failed')
    assert.equal(
      (await failing.route(acme.id)).db,
      shared,
      'a failed link uses the shared database',
    )
  })

  it('deletes the data of an uninstalled tenant in its team database at the purge', async () => {
    await databases.link(acme, TEAM_URL)
    await store.setState(acme.id, 'uninstalled')
    await databases.purge(new Date(Date.now() + 60_000))
    assert.equal(await count(team, 'threads', acme.id), 0)
    assert.equal(await count(team, 'comments', acme.id), 0)
    assert.equal(await databases.info(acme.id), null)
  })

  it('goes on with the purge when the server cannot open the URL of one tenant', async () => {
    await databases.link(acme, TEAM_URL)
    await databases.link(other, TEAM_URL)
    await store.setState(acme.id, 'uninstalled')
    await store.setState(other.id, 'uninstalled')
    await shared.query(`update tenant_databases set url_sealed = 'x' where tenant_id = $1`, [
      acme.id,
    ])
    const errors: unknown[] = []
    const next = new TeamDatabases({
      db: shared,
      key: KEY,
      connect: () => kept(team),
      onError: error => void errors.push(error),
    })
    await next.purge(new Date(Date.now() + 60_000))
    assert.equal(errors.length, 1)
    assert.equal(await count(team, 'doc_updates', other.id), 0)
  })

  it('closes a pool with no use for 5 minutes, and opens it again at the next query', async () => {
    let now = 0
    let closed = 0
    const counting: Db = {
      query: (sql, params) => team.query(sql, params),
      transaction: work => team.transaction(work),
      close: async () => void closed++,
    }
    const timed = new TeamDatabases({
      db: shared,
      key: KEY,
      connect: () => counting,
      now: () => now,
      onError: error => assert.fail(String(error)),
    })
    await timed.link(acme, TEAM_URL)
    const route = await timed.route(acme.id)
    now = 4 * 60_000
    await timed.closeIdle()
    assert.equal(closed, 0)
    now = 10 * 60_000
    await timed.closeIdle()
    assert.equal(closed, 1)
    await tenantDb(route.db, acme.id).query('select 1')
    assert.equal(await count(team, 'threads', acme.id), 1, 'the pool opens again')
  })

  it('does not close a pool that a request waits for, also after 5 minutes', async () => {
    let now = 0
    let closed = 0
    let go = () => {}
    const waits = new Promise<void>(resolve => (go = resolve))
    const slow: Db = {
      ...kept(team),
      query: async (sql, params) => {
        if (sql === 'select 7 as n') await waits
        return team.query(sql, params)
      },
      close: async () => void closed++,
    }
    const all = new TeamDatabases({
      db: shared,
      key: KEY,
      connect: () => slow,
      now: () => now,
      onError: error => assert.fail(String(error)),
    })
    await all.link(acme, TEAM_URL)
    const { db } = await all.route(acme.id)
    const answer = db.query('select 7 as n')
    now = 10 * 60_000
    await all.closeIdle()
    assert.equal(closed, 0)
    go()
    assert.deepEqual((await answer).rows, [{ n: 7 }])
    await all.closeIdle()
    assert.equal(closed, 1)
  })

  it('closes the pool of an old link after its last request', async () => {
    let closed = 0
    let go = () => {}
    const waits = new Promise<void>(resolve => (go = resolve))
    const slow: Db = {
      query: async (sql, params) => {
        // As a request that waits for a connection of the pool.
        if (sql === 'select 7 as n') await waits
        return team.query(sql, params)
      },
      transaction: work => team.transaction(work),
      close: async () => void closed++,
    }
    const all = new TeamDatabases({
      db: shared,
      key: KEY,
      connect: () => slow,
      onError: error => assert.fail(String(error)),
    })
    await all.link(acme, TEAM_URL)
    const { db } = await all.route(acme.id)
    const answer = db.query('select 7 as n')
    await all.unlink(acme.id)
    assert.equal(closed, 0, 'the request is not done')
    go()
    assert.deepEqual((await answer).rows, [{ n: 7 }])
    await all.close()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(closed, 1)
  })

  it('closes each pool that it opened, also for a request with the URL of the old link', async () => {
    const next = await pgliteDb()
    const open: string[] = []
    const all = new TeamDatabases({
      db: shared,
      key: KEY,
      connect: url => {
        open.push(url)
        const close = async () => void open.splice(open.indexOf(url), 1)
        return { ...kept(url === TEAM_URL ? team : next), close }
      },
      onError: error => assert.fail(String(error)),
    })
    const NEXT = 'postgres://acme:pw@db2.acme.example/kb'
    await all.link(acme, TEAM_URL)
    const old = await all.route(acme.id)
    await all.link(acme, NEXT)
    await old.db.query('select 1')
    await (await all.route(acme.id)).db.query('select 1')
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(open, [NEXT])
    await all.close()
    assert.deepEqual(open, [])
    await next.close()
  })

  it('needs KB_DATABASE_KEY, a good URL and a database that answers', async () => {
    const make = (key: string | null, connect: () => Db) =>
      new TeamDatabases({ db: shared, key, connect, onError: () => {} })
    const status = (code: number) => (e: unknown) => e instanceof LinkError && e.status === code
    const good = make(KEY, () => kept(team))
    await good.check(TEAM_URL)
    await assert.rejects(good.check('postgres://u:p@localhost/kb'), status(422))
    await assert.rejects(good.link(acme, 'postgres://u:p@localhost/kb'), status(422))
    const down = make(KEY, () => ({
      query: () => Promise.reject(new Error('secret host')),
      transaction: () => Promise.reject(new Error('down')),
      close: () => Promise.reject(new Error('down')),
    }))
    await assert.rejects(down.check(TEAM_URL), /cannot connect to this database/)
    await good.unlink(acme.id)
    assert.equal(await good.info(acme.id), null, 'an unlink with no link changes nothing')
    await good.link(acme, TEAM_URL)
    const noKey = make(null, () => kept(team))
    assert.equal(noKey.enabled, false)
    await assert.rejects(noKey.check(TEAM_URL), status(503))
    await assert.rejects(noKey.link(acme, TEAM_URL), status(503))
    await assert.rejects(noKey.route(acme.id), status(503))
  })

  it('refuses to link the configured tenant', async () => {
    const configured = await store.byId('ember-workbench')
    assert.ok(configured)
    await assert.rejects(databases.link(configured, TEAM_URL), /configured/)
  })
})

describe('the storage routes of an owner', () => {
  let db: Db
  let kb: Kb
  let acme: Tenant
  let team: Db

  before(async () => {
    db = await testDb()
  })

  after(async () => {
    await db.close()
  })

  function call(path: string, user: KbUser | null, init: RequestInit = {}) {
    const headers = new Headers(init.headers)
    if (user) headers.set('cookie', sessionOf(user))
    if (init.method && init.method !== 'GET') {
      headers.set('origin', ORIGIN)
      headers.set('content-type', 'application/json')
    }
    return kb.app.request(`${ORIGIN}${path}`, { ...init, headers })
  }

  const put = (user: KbUser | null, body: unknown) =>
    call('/api/orgs/acme-labs/storage/database', user, {
      method: 'PUT',
      body: JSON.stringify(body),
    })

  async function state(): Promise<{ database: { state: string } | null }> {
    return (await (await call('/api/orgs/acme-labs/storage', CY)).json()) as {
      database: { state: string } | null
    }
  }

  async function start(
    env: Record<string, string> = { KB_DATABASE_KEY: KEY },
    connect: (url: string) => Db = () => kept(team),
    shared = db,
  ) {
    team = await pgliteDb()
    await migrate(team)
    ;({ kb } = await testKb(shared, env, { connectTeamDatabase: connect }))
    acme = await kb.tenants.store.upsertInstalled(ACME)
    await kb.tenants.store.setRepos(acme.id, [
      { repo: 'Acme-Labs/widgets', repoId: 1, private: true },
    ])
    await kb.tenants.store.setMembership(acme.id, CY.id, 'owner')
  }

  beforeEach(() => start())

  it('links a team database by URL, and the threads of the tenant come from it', async () => {
    const context = await kb.tenants.get('acme-labs')
    assert.ok(context)
    const thread = threadRow(CY.id)
    await context.repos.insertThread(thread)
    const answer = await put(CY, { provider: 'url', url: TEAM_URL })
    assert.equal(answer.status, 202)
    await until('linked')
    assert.equal(await count(team, 'threads', acme.id), 1)
    assert.equal(await count(db, 'threads', acme.id), 0)
    const now = await kb.tenants.get('acme-labs')
    assert.ok(now)
    assert.deepEqual(
      (await now.repos.threads()).map(t => t.id),
      [thread.id],
      'the tenant reads its threads from the team database',
    )
    assert.deepEqual(
      (await now.repos.users([CY.id])).map(u => u.login),
      ['cy'],
      'the users stay in the shared database',
    )
  })

  /** Waits for the end of a move. */
  async function until(end: string | undefined): Promise<void> {
    for (let i = 0; i < 200 && (await state()).database?.state !== end; i++)
      await new Promise(r => setTimeout(r, 10))
    assert.equal((await state()).database?.state, end)
  }

  it('answers 409 when the old team database is gone, and the link stays', async () => {
    let gone = false
    const down = broken(() => Promise.reject(new Error('getaddrinfo ENOTFOUND')))
    await start(undefined, url => (gone && url === TEAM_URL ? down : kept(team)))
    assert.equal((await put(CY, { provider: 'url', url: TEAM_URL })).status, 202)
    await until('linked')
    gone = true
    const next = 'postgres://acme:pw@db2.acme.example/kb'
    for (const body of [{ provider: 'url', url: next }, { provider: 'hosted' }]) {
      const answer = await put(CY, body)
      assert.equal(answer.status, 409, body.provider)
      const { errors } = (await answer.json()) as { errors: { title: string; detail: string }[] }
      assert.equal(errors[0]?.title, 'Cannot link')
      assert.match(errors[0]?.detail ?? '', /does not answer, or it refuses the change/)
      assert.equal((await state()).database?.state, 'linked')
    }
  })

  it('lets the owner link the database again after a change of KB_DATABASE_KEY', async () => {
    const context = await kb.tenants.get('acme-labs')
    assert.ok(context)
    const thread = threadRow(CY.id)
    await context.repos.insertThread(thread)
    await context.repos.insertComment({
      id: randomUUID(),
      threadId: thread.id,
      body: 'In Acme',
      deleted: false,
      authorId: CY.id,
      createdAt: thread.createdAt,
      editedAt: null,
    })
    assert.equal((await put(CY, { provider: 'url', url: TEAM_URL })).status, 202)
    await until('linked')
    await db.query('update tenant_databases set url_sealed = $1', [
      seal('another-key-with-more-than-32-characters!!', TEAM_URL),
    ])
    kb.tenants.forget('acme-labs')
    const threads = () => call('/api/orgs/acme-labs/threads', CY)
    assert.equal((await threads()).status, 500, 'the server cannot read the data')
    assert.equal((await state()).database?.state, 'linked')
    const loaded = (await kb.tenants.loaded()).map(c => c.tenant.slug)
    assert.ok(!loaded.includes('acme-labs'), 'a job for all tenants does not stop at this one')
    const back = await put(CY, { provider: 'hosted' })
    assert.equal(back.status, 409)
    assert.match(await back.text(), /KB_DATABASE_KEY changed.* Link it again/)
    assert.equal((await put(CY, { provider: 'url', url: TEAM_URL })).status, 202)
    let text = ''
    for (let i = 0; i < 200 && !text.includes(thread.id); i++) {
      await new Promise(r => setTimeout(r, 10))
      text = await (await threads()).text()
    }
    assert.ok(text.includes(thread.id), 'the team has its data again')
  })

  it('makes no context that writes to a database that the tenant leaves', async () => {
    const seen: string[] = []
    const insert = `insert into doc_updates (room, doc, data) values ('note:1', 'n1', 'NEW')`
    /** A request of another member, at this moment of the move. */
    const request = async (when: string) => {
      const context = await kb.tenants.get('acme-labs')
      await context?.db.query(insert).then(
        () => seen.push(`${when}: saved`),
        error => seen.push(`${when}: ${String(error).includes('read-only') ? 'read only' : error}`),
      )
    }
    let leaving = false
    const watched: Db = {
      ...kept(db),
      query: async (sql, params) => {
        const saves = leaving && params?.[1] === 'unlinking'
        if (saves) await request('before the save')
        return db.query(sql, params)
      },
    }
    const old: Db = {
      query: (sql, params) => team.query(sql, params),
      transaction: async work => {
        if (leaving && (await state()).database?.state === 'unlinking') {
          leaving = false
          await request('before the move')
        }
        return team.transaction(work)
      },
      close: async () => {},
    }
    await start(undefined, () => old, watched)
    assert.equal((await put(CY, { provider: 'url', url: TEAM_URL })).status, 202)
    await until('linked')
    leaving = true
    assert.equal((await put(CY, { provider: 'hosted' })).status, 202)
    await until(undefined)
    assert.deepEqual(seen, ['before the save: saved', 'before the move: read only'])
    assert.equal(await count(db, 'doc_updates', acme.id), 1, 'the saved update moved')
    assert.equal(await count(team, 'doc_updates', acme.id), 0)
  })

  it('refuses an editor, a bad URL, a private host, and the logins that come later', async () => {
    await kb.tenants.store.setMembership(acme.id, ANA.id, 'editor')
    kb.tenants.forget('acme-labs')
    assert.equal((await put(ANA, { provider: 'url', url: TEAM_URL })).status, 403)
    assert.equal((await put(CY, { provider: 'url', url: 'nope' })).status, 422)
    assert.equal(
      (await put(CY, { provider: 'url', url: 'postgres://u:p@127.0.0.1/kb' })).status,
      422,
    )
    assert.equal((await put(CY, { provider: 'neon', project: 'x' })).status, 422)
    assert.equal((await state()).database, null)
  })

  it('answers 503 when KB_DATABASE_KEY is not set', async () => {
    await start({})
    assert.equal((await put(CY, { provider: 'url', url: TEAM_URL })).status, 503)
  })
})
