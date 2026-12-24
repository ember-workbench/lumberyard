// The notifications of CONTRACT.md ("Notifications"): who gets which verb, and never the actor.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, describe, it } from 'node:test'
import type { Db } from '../src/db.ts'
import { testDb } from './helpers.ts'
import {
  ADR,
  ANA,
  BO,
  CY,
  PRD,
  anchorOf,
  commentOp,
  newThread,
  okData,
  threadOp,
  upsert,
  world,
} from './world.ts'
import type { World } from './world.ts'

let db: Db
let w: World
before(async () => (db = await testDb()))
after(() => db.close())
beforeEach(async () => (w = await world(db)))

const room = `page:${PRD}`
const sent = () => w.feed.notified.map(n => [n.userId, n.payload.verb])

async function startThread(by = ANA, page = PRD) {
  const threadId = randomUUID()
  const anchor = page === PRD ? newThread().anchor : anchorOf('Chosen', 'decision', 'x')
  okData(await w.write(by, `page:${page}`, threadOp(threadId, { page, anchor })))
  return threadId
}

async function say(by: typeof ANA, threadId: string, body = 'Text', page = PRD) {
  okData(await w.write(by, `page:${page}`, commentOp(randomUUID(), threadId, { body })))
}

describe('a new thread on a page', () => {
  it('notifies the page owner (through people.json) with commented, when the first comment comes', async () => {
    const threadId = await startThread(ANA)
    assert.deepEqual(sent(), [], 'a thread with no comment is not shown, so it notifies nobody yet')
    await say(ANA, threadId, 'Six requirements seems low. '.repeat(10))
    assert.deepEqual(sent(), [[BO.id, 'commented']])
    const payload = w.feed.notified[0]?.payload
    assert.deepEqual(payload?.actor, { type: 'user', id: ANA.id })
    assert.deepEqual(payload?.target, { type: 'comment-thread', id: threadId })
    assert.equal(payload?.attributes?.['page'], PRD)
    assert.equal(payload?.attributes?.['title'], 'Codegen from one contract')
    assert.equal(
      payload?.attributes?.['actorName'],
      'Ana Lima',
      'the inbox shows who did it, also before the user record loads',
    )
    assert.equal(payload?.attributes?.['actorLogin'], 'ana')
    const excerpt = String(payload?.attributes?.['excerpt'])
    assert.equal(excerpt.length, 140)
    assert.ok(excerpt.endsWith('…'))
  })

  it('does not cut an emoji of the excerpt in two', async () => {
    const threadId = await startThread(ANA)
    await say(ANA, threadId, `${'a'.repeat(138)}😀 and more`)
    const excerpt = w.feed.notified[0]?.payload.attributes?.['excerpt']
    assert.equal(excerpt, `${'a'.repeat(138)}…`)
  })

  it('does not notify the owner about their own thread', async () => {
    const threadId = await startThread(BO)
    await say(BO, threadId)
    assert.deepEqual(sent(), [])
  })

  it('notifies each owner of a page with more than one owner', async () => {
    const threadId = await startThread(CY, ADR)
    await say(CY, threadId, 'Text', ADR)
    assert.deepEqual(
      sent().sort(),
      [
        [ANA.id, 'commented'],
        [BO.id, 'commented'],
      ].sort(),
    )
  })

  it('notifies nobody when the owner is not in people.json or never signed in', async () => {
    await w.db.query(`delete from users where id = $1`, [BO.id])
    const threadId = await startThread(ANA)
    await say(ANA, threadId)
    assert.deepEqual(sent(), [])
    assert.deepEqual(w.errors, [])
  })
})

describe('a reply', () => {
  it('notifies the author of each earlier comment once, with replied, and not the actor', async () => {
    const threadId = await startThread(ANA)
    await say(ANA, threadId, 'First')
    await say(CY, threadId, 'Second')
    await say(ANA, threadId, 'Third')
    w.feed.clear()
    await say(BO, threadId, 'Fourth')
    assert.deepEqual(
      sent().sort(),
      [
        [ANA.id, 'replied'],
        [CY.id, 'replied'],
      ].sort(),
    )
    w.feed.clear()
    await say(ANA, threadId, 'Fifth')
    assert.deepEqual(
      sent().sort(),
      [
        [BO.id, 'replied'],
        [CY.id, 'replied'],
      ].sort(),
    )
  })

  it('sends nothing for an edit or a delete', async () => {
    const threadId = await startThread(ANA)
    await say(ANA, threadId)
    const id = randomUUID()
    okData(await w.write(CY, room, commentOp(id, threadId, { body: 'Reply' })))
    w.feed.clear()
    okData(await w.write(CY, room, commentOp(id, threadId, { body: 'Reply, changed' })))
    okData(await w.write(CY, room, { op: 'delete', ref: { type: 'comment', id } }))
    assert.deepEqual(sent(), [])
  })
})

describe('a resolve', () => {
  it('notifies the author of the thread with resolved', async () => {
    const threadId = await startThread(ANA)
    await say(ANA, threadId)
    w.feed.clear()
    okData(await w.write(BO, room, threadOp(threadId, { state: 'resolved' })))
    assert.deepEqual(sent(), [[ANA.id, 'resolved']])
    assert.deepEqual(w.feed.notified[0]?.payload.target, { type: 'comment-thread', id: threadId })
  })

  it('does not notify an author who resolves their own thread, nor on a reopen or a resend', async () => {
    const threadId = await startThread(ANA)
    await say(ANA, threadId)
    w.feed.clear()
    okData(await w.write(ANA, room, threadOp(threadId, { state: 'resolved' })))
    okData(await w.write(BO, room, threadOp(threadId, { state: 'resolved' })))
    okData(await w.write(BO, room, threadOp(threadId, { state: 'open' })))
    assert.deepEqual(sent(), [])
  })
})

describe('a comment-event on a note', () => {
  async function note(owner = ANA) {
    const id = randomUUID()
    okData(
      await w.write(
        owner,
        `doc:${id}`,
        upsert('document', id, { title: 'Release plan', project: 'workbench' }),
      ),
    )
    return id
  }
  const event = async (by: typeof ANA, note: string, kind: string, threadId = 'thread-1') =>
    okData(
      await w.write(
        by,
        `doc:${note}`,
        upsert('comment-event', randomUUID(), {
          document: note,
          threadId,
          commentId: randomUUID(),
          kind,
        }),
      ),
    )

  it('notifies the note owner and the earlier authors of the thread, with its kind as the verb', async () => {
    const id = await note(ANA)
    await event(BO, id, 'commented')
    assert.deepEqual(sent(), [[ANA.id, 'commented']])
    w.feed.clear()
    await event(CY, id, 'replied')
    assert.deepEqual(
      sent().sort(),
      [
        [ANA.id, 'replied'],
        [BO.id, 'replied'],
      ].sort(),
    )
    w.feed.clear()
    await event(ANA, id, 'resolved')
    assert.deepEqual(
      sent().sort(),
      [
        [BO.id, 'resolved'],
        [CY.id, 'resolved'],
      ].sort(),
    )
    const payload = w.feed.notified[0]?.payload
    assert.deepEqual(payload?.target, { type: 'document', id })
    assert.equal(payload?.attributes?.['title'], 'Release plan')
    assert.equal(payload?.attributes?.['threadId'], 'thread-1')
    assert.equal(payload?.attributes?.['actorName'], 'Ana Lima')
    assert.equal(payload?.attributes?.['actorLogin'], 'ana')
  })

  it('uses the login as the actor name when the user has no name', async () => {
    const id = await note(ANA)
    await event({ ...BO, name: '' }, id, 'commented')
    assert.equal(w.feed.notified[0]?.payload.attributes?.['actorName'], 'bo')
  })

  it('counts only the authors of the same thread, and never the actor', async () => {
    const id = await note(ANA)
    await event(BO, id, 'commented', 'thread-1')
    w.feed.clear()
    await event(ANA, id, 'commented', 'thread-2')
    assert.deepEqual(sent(), [])
  })
})

describe('a failed notification', () => {
  it('does not fail the write, and goes to onError', async () => {
    const threadId = await startThread(ANA)
    w.feed.notify = async () => {
      throw new Error('store down')
    }
    const result = await w.write(ANA, room, commentOp(randomUUID(), threadId, { body: 'x' }))
    assert.ok(result.ok)
    assert.equal(w.errors.length, 1)
  })
})
