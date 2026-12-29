// The drive (CONTRACT.md, "The drive"): who gets in, the live state and the versions, the trash,
// and one tenant that does not see the files of another.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { yjsEngine } from '@dovetail-ts/crdt-yjs'
import { fromBase64, toBase64 } from '@dovetail-ts/protocol'
import { openDoc } from '@inlay-ts/core'
import { createDriveClient, DriveClientError } from '@inlay-ts/storage/http'
import type { Drive } from '@inlay-ts/storage/http'
import { catalogSchema, storageSchema } from '@inlay-ts/storage/postgres'
import type { Kb } from '../src/app.ts'
import type { Env } from '../src/config.ts'
import { tenantDb } from '../src/db.ts'
import type { Db } from '../src/db.ts'
import { tenantDrive } from '../src/drive.ts'
import { fixedRoles } from '../src/org-roles.ts'
import { SqlDocPersistence } from '../src/stores.ts'
import type { KbUser } from '../src/types.ts'
import { testDb } from './helpers.ts'
import { sessionOf, testKb } from './kb.ts'
import { ANA, BO, CY } from './world.ts'

const ORIGIN = 'http://kb.test'
const HOME = 'ember-workbench'
const AGENT = 'an-agent-token-with-more-than-32-characters'

let db: Db

before(async () => {
  db = await testDb()
})

after(async () => {
  await db.close()
})

/** A server with a drive. Ana edits, Cy is a member, and Bo has no role. */
async function driveKb(env: Env = {}) {
  const roles = fixedRoles({ ana: 'editor', cy: 'member' })
  return testKb(db, { KB_DRIVE: '1', ...env }, { roles })
}

/** The drive of a person over HTTP, as a browser of the app calls it. */
function driveAs(
  kb: Kb,
  user: KbUser | null,
  base = `/api/orgs/${HOME}`,
  extra: Record<string, string> = {},
): Drive {
  return createDriveClient({
    baseUrl: `${ORIGIN}${base}/drive`,
    fetch: (url, init) => {
      const headers = new Headers({ ...extra, origin: ORIGIN })
      new Headers(init?.headers).forEach((value, name) => headers.set(name, value))
      if (user) headers.set('cookie', sessionOf(user))
      return Promise.resolve(kb.app.request(url, { ...init, headers }))
    },
  })
}

/** The HTTP status and the code of the error of a request, or null. */
const refusal = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) => {
      assert.ok(error instanceof DriveClientError, String(error))
      return `${error.status} ${error.code}`
    },
  )

/** A Yjs update that adds a card to the board in `room`, as a browser in the room makes it. */
async function addCard(kb: Kb, room: string, card: string): Promise<void> {
  const docs = kb.tenants.docs()
  const handle = yjsEngine().create()
  for (const update of await docs.load(room, 'body')) handle.applyUpdate(fromBase64(update))
  const seen = handle.encodeStateVector()
  openDoc(handle, 'board').set(card, { id: card, rank: 'V' })
  await docs.append(room, 'body', toBase64(handle.encodeUpdate(seen)))
  handle.destroy()
}

const cardsOf = (bytes: Uint8Array): string[] => {
  const handle = yjsEngine().create()
  handle.applyUpdate(bytes)
  const cards = [...openDoc(handle, 'board').entries()].map(([id]) => id).sort()
  handle.destroy()
  return cards
}

describe('the tables of the drive', () => {
  it('have the columns that the package needs, and the tenant', async () => {
    const columns = async (schema: string) => {
      const { rows } = await db.query<{ name: string }>(
        `select concat_ws(' ', table_name, column_name, data_type, collation_name, is_nullable) as name
         from information_schema.columns
         where table_schema = $1 and table_name like 'inlay_storage_%' and column_name <> 'tenant_id'
         order by 1`,
        [schema],
      )
      return rows.map(row => row.name)
    }
    await db.transaction(async tx => {
      await tx.query('create schema package')
      await tx.query('set local search_path to package')
      for (const statement of [...catalogSchema, ...storageSchema]) await tx.query(statement)
    })
    const needed = await columns('package')
    assert.ok(needed.length > 10)
    assert.deepEqual(await columns('public'), needed)
  })
})

describe('the drive', () => {
  it('is off without KB_DRIVE', async () => {
    const { kb } = await driveKb({ KB_DRIVE: '' })
    assert.equal(await refusal(driveAs(kb, ANA).list()), '404 refused')
    assert.equal(await kb.tenants.authorize(ANA, `${HOME}/file:x`, 'join'), false)
  })

  it('tells the app if the files are on, and no flag set changes it', async () => {
    const lies = JSON.stringify({
      flags: { 'lumberyard.files': { key: 'lumberyard.files', on: true } },
    })
    const flags = async (env: Env) => {
      const { kb } = await driveKb({ KB_FLAGS: lies, ...env })
      const response = await kb.app.request(`${ORIGIN}/api/orgs/${HOME}/flags`)
      return ((await response.json()) as Record<string, unknown>)['lumberyard.files']
    }
    assert.equal(await flags({}), true)
    assert.equal(await flags({ KB_DRIVE: '' }), false)
  })

  it('lets a person with a role read, and an editor change', async () => {
    const { kb } = await driveKb()
    const ana = driveAs(kb, ANA)
    const cy = driveAs(kb, CY)
    const plan = await ana.newDocument('Plan 会议', 'board')
    assert.deepEqual(await cy.unfiled(), [plan])
    assert.deepEqual(cardsOf(await cy.content(plan.id)), [])
    const writes: [string, (drive: Drive) => Promise<unknown>][] = [
      ['newDocument', d => d.newDocument('X', 'board')],
      ['newFolder', d => d.newFolder('X')],
      ['saveVersion', d => d.saveVersion(plan.id)],
      ['rename', d => d.rename(plan.id, 'X')],
      ['remove', d => d.remove(plan.id)],
      ['restore', d => d.restore(plan.id)],
      ['purge', d => d.purge(plan.id)],
      ['addToFolder', d => d.addToFolder(plan.id, 'x')],
    ]
    for (const [name, write] of writes) assert.equal(await refusal(write(cy)), '403 refused', name)
    assert.deepEqual(await cy.unfiled(), [plan])
  })

  it('refuses each person with no role, also where they read the pages and the comments', async () => {
    const hash = createHash('sha256').update(AGENT).digest('hex')
    const { kb } = await driveKb({ KB_PUBLIC_COMMENTS: '1', KB_API_TOKENS: `bot:${hash}` })
    const plan = await driveAs(kb, ANA).newDocument('Plan', 'board')
    const room = `${HOME}/file:${plan.id}`
    for (const base of [`/api/orgs/${HOME}`, '/api']) {
      assert.equal(await refusal(driveAs(kb, BO, base).unfiled()), '403 refused')
      assert.equal(await refusal(driveAs(kb, BO, base).content(plan.id)), '403 refused')
      assert.equal(await refusal(driveAs(kb, null, base).unfiled()), '401 refused')
      const agent = { authorization: `Bearer ${AGENT}` }
      assert.equal(await refusal(driveAs(kb, null, base, agent).unfiled()), '401 refused')
    }
    for (const user of [BO, null])
      for (const action of ['join', 'write'] as const)
        assert.equal(await kb.tenants.authorize(user, room, action), false)
  })

  it('opens the room of a live document only', async () => {
    const { kb } = await driveKb()
    const drive = driveAs(kb, ANA)
    const plan = await drive.newDocument('Plan', 'board')
    const folder = await drive.newFolder('Folder')
    const may = (user: KbUser, action: 'join' | 'write', id = plan.id) =>
      kb.tenants.authorize(user, `${HOME}/file:${id}`, action)
    assert.deepEqual([await may(ANA, 'join'), await may(ANA, 'write')], [true, true])
    assert.deepEqual([await may(CY, 'join'), await may(CY, 'write')], [true, false])
    assert.equal(await may(ANA, 'write', 'gone'), false)
    assert.equal(await may(ANA, 'write', folder.id), false)
    assert.equal(await may(ANA, 'write', 'A/B'), false)
    await drive.remove(plan.id)
    assert.deepEqual([await may(ANA, 'join'), await may(ANA, 'write')], [false, false])
    await drive.restore(plan.id)
    assert.equal(await may(ANA, 'write'), true)
  })

  it('makes a version from the live state of the room', async () => {
    const { kb } = await driveKb()
    const drive = driveAs(kb, ANA)
    const plan = await drive.newDocument('Plan', 'board')
    await addCard(kb, `${HOME}/file:${plan.id}`, 'c1')
    assert.deepEqual(cardsOf(await drive.content(plan.id)), [])
    await drive.saveVersion(plan.id)
    await addCard(kb, `${HOME}/file:${plan.id}`, 'c2')
    assert.deepEqual(cardsOf(await drive.content(plan.id)), ['c1'])
    const [first] = await drive.versions(plan.id)
    assert.deepEqual(cardsOf(await drive.content(plan.id, first)), [])
  })

  it('deletes the live state and the versions with the entry', async () => {
    const { kb } = await driveKb()
    const drive = driveAs(kb, ANA)
    const plan = await drive.newDocument('Plan', 'board')
    const rows = async () => {
      const { rows: found } = await db.query<{ n: number }>(
        `select ((select count(*) from doc_updates where room = $1)
          + (select count(*) from inlay_storage_blobs where key like '%' || $2 || '%'))::int as n`,
        [`file:${plan.id}`, plan.id],
      )
      return found[0]?.n
    }
    assert.equal(await rows(), 2)
    assert.equal(await refusal(drive.purge(plan.id)), '409 not-in-trash')
    await drive.remove(plan.id)
    await drive.purge(plan.id)
    assert.equal(await rows(), 0)
  })

  /** The drive of the home tenant on a database that refuses each statement that `bad` matches. */
  async function brokenDrive(kb: Kb, bad: RegExp) {
    const tenant = await kb.tenants.store.bySlug(HOME)
    assert.ok(tenant)
    const refusing = (on: Db): Db => ({
      ...on,
      query: (sql, params) =>
        bad.test(sql)
          ? Promise.reject(new Error('The connection went away.'))
          : on.query(sql, params),
      transaction: work => on.transaction(tx => work(refusing(tx))),
    })
    const broken = refusing(tenantDb(db, tenant.id))
    return tenantDrive(tenant.id, broken, new SqlDocPersistence(broken)).files
  }

  it('changes nothing when a delete with no undo stops before its end', async () => {
    const { kb } = await driveKb()
    const drive = driveAs(kb, ANA)
    const plan = await drive.newDocument('Plan', 'board')
    await addCard(kb, `${HOME}/file:${plan.id}`, 'c1')
    await drive.remove(plan.id)
    const broken = await brokenDrive(kb, /delete from inlay_storage_(blobs|entries)/)
    await assert.rejects(broken.purge(plan.id), /went away/)
    await drive.restore(plan.id)
    await drive.saveVersion(plan.id)
    assert.deepEqual(cardsOf(await drive.content(plan.id)), ['c1'])
  })

  it('makes nothing when a new document stops before its end', async () => {
    const { kb } = await driveKb()
    const rows = async () => {
      const { rows: found } = await db.query<{ n: number }>(
        `select ((select count(*) from doc_updates) + (select count(*) from inlay_storage_blobs)
          + (select count(*) from inlay_storage_entries))::int as n`,
      )
      return found[0]?.n
    }
    const before = await rows()
    const broken = await brokenDrive(kb, /insert into inlay_storage_entries/)
    await assert.rejects(broken.newDocument('Plan', 'board'), /went away/)
    assert.equal(await rows(), before)
  })

  it('leaves no timer when the live state does not load', async () => {
    const { kb } = await driveKb()
    const plan = await driveAs(kb, ANA).newDocument('Plan', 'board')
    const timers = () => process.getActiveResourcesInfo().filter(name => name === 'Timeout').length
    const broken = await brokenDrive(kb, /select data from doc_updates/)
    const before = timers()
    for (let n = 0; n < 3; n++) await assert.rejects(broken.saveVersion(plan.id), /went away/)
    assert.equal(timers(), before)
  })

  it('locks the entry before it saves a version or deletes it', async () => {
    const { kb } = await driveKb()
    const drive = driveAs(kb, ANA)
    const plan = await drive.newDocument('Plan', 'board')
    const broken = await brokenDrive(kb, /inlay_storage_entries .*for update/s)
    await assert.rejects(broken.saveVersion(plan.id), /went away/)
    await assert.rejects(broken.purge(plan.id), /went away/)
  })

  it('keeps the files of each tenant apart', async () => {
    const { kb } = await driveKb()
    const acme = await kb.tenants.store.upsertInstalled({
      installationId: 611,
      accountId: 9111,
      account: 'Acme-Labs',
      accountType: 'Organization',
    })
    await kb.tenants.store.setMembership(acme.id, CY.id, 'owner')
    const theirs = driveAs(kb, CY, '/api/orgs/acme-labs')
    const secret = await theirs.newDocument('Secret', 'board')
    const ours = driveAs(kb, ANA)
    assert.deepEqual(await ours.unfiled(), [])
    assert.equal(await refusal(ours.content(secret.id)), '404 not-found')
    // A private tenant does not tell a stranger that it exists.
    assert.equal(await refusal(driveAs(kb, ANA, '/api/orgs/acme-labs').unfiled()), '404 refused')
    assert.equal(await kb.tenants.authorize(ANA, `acme-labs/file:${secret.id}`, 'join'), false)
    assert.equal(await kb.tenants.authorize(ANA, `${HOME}/file:${secret.id}`, 'join'), false)
    await db.query('delete from tenants where id = $1', [acme.id])
    const { rows } = await db.query('select 1 from inlay_storage_blobs where tenant_id = $1', [
      acme.id,
    ])
    assert.equal(rows.length, 0, 'the files go with the tenant')
  })

  it('refuses a write from a page of another site', async () => {
    const { kb } = await driveKb()
    const plan = await driveAs(kb, ANA).newDocument('Plan', 'board')
    const answer = await kb.app.request(`${ORIGIN}/api/orgs/${HOME}/drive/entries/${plan.id}`, {
      method: 'DELETE',
      headers: { origin: 'https://evil.example', cookie: sessionOf(ANA) },
    })
    assert.equal(answer.status, 403)
  })
})
