// The write rules of CONTRACT.md ("Records"), one test or more for each rule.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, describe, it } from 'node:test'
import type { JsonObject } from '@dovetail-ts/protocol'
import type { Db } from '../src/db.ts'
import { NO_PUBLISH } from '../src/types.ts'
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
  rejected,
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

async function thread(by = ANA, attrs = newThread()) {
  const id = randomUUID()
  okData(await w.write(by, room, threadOp(id, attrs)))
  return id
}

async function comment(threadId: string, by = ANA, body = 'A comment.') {
  const id = randomUUID()
  okData(await w.write(by, room, commentOp(id, threadId, { body })))
  return id
}

describe('every write', () => {
  it('needs a user', async () => {
    assert.equal(
      rejected(await w.write(null, room, threadOp(randomUUID(), newThread()))).status,
      403,
    )
  })

  it('goes to a room of the tenant, with one record', async () => {
    const op = threadOp(randomUUID(), newThread())
    for (const other of ['page:', 'doc:1', 'nothing'])
      assert.deepEqual(rejected(await w.write(ANA, other, op)), {
        status: 422,
        pointer: '/',
        detail: `The room ${other} takes no writes.`,
      })
    const none = await w.write(ANA, room, { op: 'upsert', document: { data: null } })
    assert.equal(rejected(none).pointer, '/data')
  })

  it('names one record of the right type in a relationship', async () => {
    const owners = [{ type: 'comment', id: ANA.id }, [{ type: 'user', id: ANA.id }]]
    for (const data of owners) {
      const id = randomUUID()
      const op = upsert('document', id, { title: 'T', project: 'millwork' }, { owner: { data } })
      const pointer = rejected(await w.write(ANA, `doc:${id}`, op)).pointer
      assert.equal(pointer, '/data/relationships/owner')
    }
  })

  it('needs a UUID v4 id in lower case', async () => {
    for (const id of ['t1', randomUUID().toUpperCase(), '00000000-0000-1000-8000-000000000000']) {
      assert.deepEqual(
        rejected(await w.write(ANA, room, threadOp(id, newThread()))).pointer,
        '/data/id',
        `id ${id}`,
      )
    }
  })

  it('needs one record of a known type', async () => {
    const many = await w.write(ANA, room, { op: 'upsert', document: { data: [] } })
    assert.equal(rejected(many).pointer, '/data')
    const none = await w.write(ANA, room, { op: 'upsert', document: { data: null } })
    assert.equal(rejected(none).pointer, '/data')
    const other = await w.write(ANA, room, upsert('note', randomUUID(), {}))
    assert.equal(rejected(other).pointer, '/data/type')
  })
})

describe('comment-thread', () => {
  it('saves a new thread: the server sets the author, the state and the times, and feeds it to kb', async () => {
    const id = randomUUID()
    const result = await w.write(
      ANA,
      room,
      threadOp(
        id,
        {
          ...newThread(),
          createdAt: '1999-01-01T00:00:00.000Z',
          resolvedAt: '1999-01-01T00:00:00.000Z',
        },
        { author: { data: { type: 'user', id: BO.id } } },
      ),
    )
    const data = okData(result)
    assert.equal(data.type, 'comment-thread')
    assert.equal(data.id, id)
    assert.equal(data.attributes?.['page'], PRD)
    assert.equal(data.attributes?.['state'], 'open')
    assert.equal(data.attributes?.['createdAt'], '2026-12-06T10:00:00.000Z')
    assert.equal(data.attributes?.['resolvedAt'], null)
    assert.deepEqual(data.relationships?.['author']?.data, { type: 'user', id: ANA.id })
    assert.deepEqual(data.relationships?.['resolvedBy']?.data, null)
    assert.deepEqual(data.attributes?.['anchor'], newThread().anchor)
    assert.ok(result.ok)
    assert.deepEqual(result.document?.included, [
      {
        type: 'user',
        id: ANA.id,
        attributes: { login: 'ana', name: 'Ana Lima', avatarUrl: 'https://avatars.example/ana' },
      },
    ])
    assert.deepEqual(
      w.feed.published.map(p => p.room),
      ['kb'],
    )
    assert.deepEqual(w.feed.published[0]?.document, result.document)
  })

  it('must be on the page of the room', async () => {
    const other = await w.write(ANA, room, threadOp(randomUUID(), { ...newThread(), page: ADR }))
    assert.equal(rejected(other).pointer, '/data/attributes/page')
    const missing = await w.write(ANA, room, threadOp(randomUUID(), { anchor: newThread().anchor }))
    assert.equal(rejected(missing).pointer, '/data/attributes/page')
  })

  it('must be on a page of the index', async () => {
    const result = await w.write(
      ANA,
      'page:millwork/prd/gone',
      threadOp(randomUUID(), { ...newThread(), page: 'millwork/prd/gone' }),
    )
    assert.equal(rejected(result).pointer, '/data/attributes/page')
  })

  it('goes only to a page: room', async () => {
    for (const other of ['kb', `doc:${randomUUID()}`]) {
      assert.equal(
        rejected(await w.write(ANA, other, threadOp(randomUUID(), newThread()))).pointer,
        '/data/type',
      )
    }
  })

  it('needs a valid anchor', async () => {
    const good = newThread().anchor
    const cases: [object | null, string][] = [
      [null, '/data/attributes/anchor'],
      [{ ...good, exact: '' }, '/data/attributes/anchor/exact'],
      [{ ...good, exact: 'x'.repeat(1001) }, '/data/attributes/anchor/exact'],
      [{ ...good, prefix: 'p'.repeat(33) }, '/data/attributes/anchor/prefix'],
      [{ ...good, suffix: 7 }, '/data/attributes/anchor/suffix'],
      [{ ...good, section: '' }, '/data/attributes/anchor/section'],
      [{ ...good, section: 3 }, '/data/attributes/anchor/section'],
      [{ ...good, pageHash: null }, '/data/attributes/anchor/pageHash'],
    ]
    for (const [anchor, pointer] of cases) {
      const result = await w.write(
        ANA,
        room,
        threadOp(randomUUID(), { page: PRD, anchor: anchor as never }),
      )
      assert.equal(rejected(result).pointer, pointer, JSON.stringify(anchor))
    }
    const longest = await w.write(
      ANA,
      room,
      threadOp(randomUUID(), {
        page: PRD,
        anchor: {
          ...good,
          exact: 'x'.repeat(1000),
          prefix: 'p'.repeat(32),
          suffix: 's'.repeat(32),
        },
      }),
    )
    assert.ok(longest.ok)
    const whole = await w.write(
      ANA,
      room,
      threadOp(randomUUID(), { page: PRD, anchor: { ...good, section: null } }),
    )
    assert.ok(whole.ok)
  })

  it('takes an anchor whose context starts or ends in the middle of an emoji', async () => {
    const id = randomUUID()
    const [high, low] = [...'😀'.split('')]
    const anchor = { ...newThread().anchor, prefix: `${low} before`, suffix: `after ${high}` }
    const saved = okData(await w.write(ANA, room, threadOp(id, { page: PRD, anchor })))
    assert.deepEqual(saved.attributes?.['anchor'], {
      ...anchor,
      prefix: ' before',
      suffix: 'after ',
    })
    const again = await w.write(ANA, room, threadOp(id, { anchor, state: 'resolved' }))
    assert.equal(okData(again).attributes?.['state'], 'resolved', 'the same anchor is no change')
  })

  it('starts open', async () => {
    const result = await w.write(
      ANA,
      room,
      threadOp(randomUUID(), { ...newThread(), state: 'resolved' }),
    )
    assert.equal(rejected(result).pointer, '/data/attributes/state')
  })

  it('keeps the page and the anchor fixed after create', async () => {
    const id = await thread()
    const page = await w.write(ANA, room, threadOp(id, { page: ADR }))
    assert.equal(rejected(page).pointer, '/data/attributes/page')
    const anchor = await w.write(
      ANA,
      room,
      threadOp(id, { anchor: { ...newThread().anchor, exact: 'other' } }),
    )
    assert.equal(rejected(anchor).pointer, '/data/attributes/anchor')
    const same = await w.write(ANA, room, threadOp(id, { ...newThread(), state: 'open' }))
    assert.ok(same.ok, 'the same page and anchor are fine')
    const elsewhere = await w.write(ANA, `page:${ADR}`, threadOp(id, { state: 'resolved' }))
    assert.equal(rejected(elsewhere).pointer, '/data/attributes/page')
  })

  it('can be resolved and reopened by an editor; the server sets resolvedAt and resolvedBy', async () => {
    const id = await thread(ANA)
    const resolved = okData(
      await w.write(
        BO,
        room,
        threadOp(id, { state: 'resolved', resolvedAt: '1999-01-01T00:00:00.000Z' }),
      ),
    )
    assert.equal(resolved.attributes?.['state'], 'resolved')
    assert.equal(resolved.attributes?.['resolvedAt'], '2026-12-06T10:00:01.000Z')
    assert.deepEqual(resolved.relationships?.['resolvedBy']?.data, { type: 'user', id: BO.id })
    const reopened = okData(await w.write(CY, room, threadOp(id, { state: 'open' })))
    assert.equal(reopened.attributes?.['state'], 'open')
    assert.equal(reopened.attributes?.['resolvedAt'], null)
    assert.deepEqual(reopened.relationships?.['resolvedBy']?.data, null)
    assert.equal((await w.repos.thread(id))?.state, 'open')
  })

  it('cannot be set to outdated by a client', async () => {
    const id = await thread()
    const result = okData(await w.write(ANA, room, threadOp(id, { state: 'outdated' })))
    assert.equal(result.attributes?.['state'], 'open')
    const bad = await w.write(ANA, room, threadOp(id, { state: 'closed' }))
    assert.equal(rejected(bad).pointer, '/data/attributes/state')
  })

  it('reopens as outdated when its anchor is lost', async () => {
    const id = await thread()
    okData(await w.write(ANA, room, threadOp(id, { state: 'resolved' })))
    const stored = await w.repos.thread(id)
    assert.ok(stored)
    await w.repos.updateThread({ ...stored, anchorLost: true })
    const reopened = okData(await w.write(ANA, room, threadOp(id, { state: 'open' })))
    assert.equal(reopened.attributes?.['state'], 'outdated')
  })

  it('is outdated at once when the client anchored text that the page does not have now', async () => {
    const lost = okData(
      await w.write(
        ANA,
        room,
        threadOp(randomUUID(), newThread(anchorOf('Text of an old version.', 'summary', 'old'))),
      ),
    )
    assert.equal(lost.attributes?.['state'], 'outdated')
    const found = okData(
      await w.write(
        ANA,
        room,
        threadOp(randomUUID(), newThread(anchorOf('The three drift', 'summary', 'old'))),
      ),
    )
    assert.equal(found.attributes?.['state'], 'open')
  })

  it('stays open, to check again, when the server cannot read the page', async () => {
    w.index.html = () => Promise.reject(new Error('no page'))
    const id = await thread(ANA, newThread(anchorOf('Text of an old version.', 'summary', 'old')))
    const stored = await w.repos.thread(id)
    assert.equal(stored?.state, 'open')
    assert.equal(stored?.checkedHash, 'old')
  })

  it('changes nothing on a resend, and feeds nothing again', async () => {
    const id = randomUUID()
    const first = okData(await w.write(ANA, room, threadOp(id, newThread())))
    w.feed.clear()
    const again = okData(await w.write(ANA, room, threadOp(id, newThread())))
    assert.deepEqual(again, first)
    assert.deepEqual(w.feed.published, [])
  })

  it('cannot be deleted', async () => {
    const id = await thread()
    const result = await w.write(ANA, room, { op: 'delete', ref: { type: 'comment-thread', id } })
    assert.equal(rejected(result).status, 403)
    assert.ok(await w.repos.thread(id))
  })
})

describe('comment', () => {
  it('is on the page of its thread, and deleted is a boolean', async () => {
    const threadId = await thread()
    const id = await comment(threadId)
    const moved = await w.write(ANA, `page:${ADR}`, commentOp(id, threadId, { body: 'New.' }))
    assert.equal(rejected(moved).detail, 'The comment is on another page.')
    const bad = await w.write(ANA, room, commentOp(id, threadId, { deleted: 'yes' }))
    assert.equal(rejected(bad).pointer, '/data/attributes/deleted')
    const other = await w.write(ANA, room, { op: 'delete', ref: { type: 'user', id: ANA.id } })
    assert.equal(rejected(other).pointer, '/ref/type')
  })

  it('saves a new comment: the server sets the author and the times', async () => {
    const threadId = await thread()
    const id = randomUUID()
    const result = await w.write(
      BO,
      room,
      upsert(
        'comment',
        id,
        {
          body: 'Why six?',
          createdAt: '1999-01-01T00:00:00.000Z',
          editedAt: '1999-01-01T00:00:00.000Z',
          deleted: false,
        },
        {
          thread: { data: { type: 'comment-thread', id: threadId } },
          author: { data: { type: 'user', id: ANA.id } },
        },
      ),
    )
    const data = okData(result)
    assert.deepEqual(data.attributes, {
      body: 'Why six?',
      createdAt: '2026-12-06T10:00:01.000Z',
      editedAt: null,
      deleted: false,
    })
    assert.deepEqual(data.relationships?.['author']?.data, { type: 'user', id: BO.id })
    assert.deepEqual(data.relationships?.['thread']?.data, { type: 'comment-thread', id: threadId })
    assert.ok(result.ok)
    assert.deepEqual(
      result.document?.included?.map(r => r.id),
      [BO.id],
    )
  })

  it('has a plain text body of 1 to 10000 characters', async () => {
    const threadId = await thread()
    for (const body of ['', '   \n ', 'x'.repeat(10_001), 42]) {
      const result = await w.write(
        ANA,
        room,
        commentOp(randomUUID(), threadId, { body: body as never }),
      )
      assert.equal(
        rejected(result).pointer,
        '/data/attributes/body',
        JSON.stringify(body).slice(0, 20),
      )
    }
    assert.ok(
      (await w.write(ANA, room, commentOp(randomUUID(), threadId, { body: 'x'.repeat(10_000) })))
        .ok,
    )
    assert.ok(
      (await w.write(ANA, room, commentOp(randomUUID(), threadId, { body: '😀'.repeat(10_000) })))
        .ok,
      'counts characters, not UTF-16 units',
    )
  })

  it('needs a thread of the page of the room', async () => {
    const noThread = await w.write(ANA, room, commentOp(randomUUID(), null, { body: 'x' }))
    assert.equal(rejected(noThread).pointer, '/data/relationships/thread')
    const unknown = await w.write(ANA, room, commentOp(randomUUID(), randomUUID(), { body: 'x' }))
    assert.equal(rejected(unknown).pointer, '/data/relationships/thread')
    const adrThread = randomUUID()
    okData(
      await w.write(
        ANA,
        `page:${ADR}`,
        threadOp(adrThread, { page: ADR, anchor: anchorOf('Chosen', 'decision', 'x') }),
      ),
    )
    const elsewhere = await w.write(ANA, room, commentOp(randomUUID(), adrThread, { body: 'x' }))
    assert.equal(rejected(elsewhere).pointer, '/data/relationships/thread')
    const inKb = await w.write(ANA, 'kb', commentOp(randomUUID(), adrThread, { body: 'x' }))
    assert.equal(rejected(inKb).pointer, '/data/type')
  })

  it('can be changed only by its author, and then has editedAt', async () => {
    const threadId = await thread()
    const id = await comment(threadId, ANA, 'First text')
    const other = await w.write(BO, room, commentOp(id, threadId, { body: 'Changed by Bo' }))
    assert.equal(rejected(other).status, 403)
    const edited = okData(
      await w.write(ANA, room, commentOp(id, threadId, { body: 'Second text' })),
    )
    assert.equal(edited.attributes?.['body'], 'Second text')
    assert.equal(edited.attributes?.['editedAt'], '2026-12-06T10:00:02.000Z')
    assert.equal(edited.attributes?.['createdAt'], '2026-12-06T10:00:01.000Z')
    const empty = await w.write(ANA, room, commentOp(id, threadId, { body: '' }))
    assert.equal(rejected(empty).pointer, '/data/attributes/body')
  })

  it('does not set editedAt for a write with the same body (a resend), also from another user', async () => {
    const threadId = await thread()
    const id = await comment(threadId, ANA, 'Text')
    const same = okData(
      await w.write(
        BO,
        room,
        commentOp(id, threadId, { body: 'Text', createdAt: '1999-01-01T00:00:00.000Z' }),
      ),
    )
    assert.equal(same.attributes?.['editedAt'], null)
    assert.equal(same.attributes?.['createdAt'], '2026-12-06T10:00:01.000Z')
  })

  it('keeps its thread fixed', async () => {
    const threadId = await thread()
    const otherThread = await thread()
    const id = await comment(threadId)
    const moved = await w.write(ANA, room, commentOp(id, otherThread, { body: 'A comment.' }))
    assert.equal(rejected(moved).pointer, '/data/relationships/thread')
  })

  it('is deleted only by its author, and the delete keeps the record with an empty body', async () => {
    const threadId = await thread()
    const id = await comment(threadId, ANA, 'Delete me')
    const byBo = await w.write(BO, room, commentOp(id, threadId, { deleted: true }))
    assert.equal(rejected(byBo).status, 403)
    const deleted = okData(
      await w.write(ANA, room, commentOp(id, threadId, { deleted: true, body: 'Delete me' })),
    )
    assert.equal(deleted.attributes?.['deleted'], true)
    assert.equal(deleted.attributes?.['body'], '')
    assert.deepEqual(await w.repos.comment(id), {
      ...(await w.repos.comment(id)),
      body: '',
      deleted: true,
    })
    assert.ok(
      (await w.write(ANA, room, commentOp(id, threadId, { deleted: true, body: '' }))).ok,
      'a resend',
    )
    assert.equal(
      rejected(await w.write(ANA, room, commentOp(id, threadId, { deleted: false }))).pointer,
      '/data/attributes/deleted',
    )
    assert.equal(
      rejected(await w.write(ANA, room, commentOp(id, threadId, { body: 'Back' }))).pointer,
      '/data/attributes/body',
    )
  })

  it('takes a delete op as a soft delete, by its author only', async () => {
    const threadId = await thread()
    const id = await comment(threadId, ANA)
    const ref = { type: 'comment', id }
    assert.equal(rejected(await w.write(BO, room, { op: 'delete', ref })).status, 403)
    const deleted = okData(await w.write(ANA, room, { op: 'delete', ref }))
    assert.deepEqual([deleted.attributes?.['deleted'], deleted.attributes?.['body']], [true, ''])
    assert.ok((await w.write(ANA, room, { op: 'delete', ref })).ok, 'a resend')
    assert.equal(
      rejected(
        await w.write(ANA, room, { op: 'delete', ref: { type: 'comment', id: randomUUID() } }),
      ).status,
      404,
    )
    assert.equal(
      rejected(await w.write(ANA, `page:${ADR}`, { op: 'delete', ref })).pointer,
      '/ref/id',
    )
  })

  it('stays deleted when an edit read it before the delete', async () => {
    const threadId = await thread()
    const id = await comment(threadId)
    const read = w.repos.comment.bind(w.repos)
    // The author deletes the comment in another window, after the read of the edit.
    w.repos.comment = async asked => {
      const found = await read(asked)
      w.repos.comment = read
      okData(await w.write(ANA, room, commentOp(id, threadId, { deleted: true })))
      return found
    }
    const edit = await w.write(ANA, room, commentOp(id, threadId, { body: 'Changed' }))
    assert.equal(rejected(edit).status, 422)
    assert.equal(rejected(edit).pointer, '/data/attributes/body')
    const stored = await read(id)
    assert.deepEqual([stored?.deleted, stored?.body], [true, ''])
  })

  it('is not deleted when its row is not there any more', async () => {
    const threadId = await thread()
    const id = await comment(threadId)
    const read = w.repos.comment.bind(w.repos)
    w.repos.comment = async asked => {
      const found = await read(asked)
      await w.db.query('delete from comments where id = $1', [asked])
      return found
    }
    const gone = await w.write(ANA, room, commentOp(id, threadId, { deleted: true }))
    assert.equal(rejected(gone).status, 404)
  })

  it('starts not deleted', async () => {
    const threadId = await thread()
    const result = await w.write(
      ANA,
      room,
      commentOp(randomUUID(), threadId, { body: 'x', deleted: true }),
    )
    assert.equal(rejected(result).pointer, '/data/attributes/deleted')
  })
})

describe('document', () => {
  const docRoom = (id: string) => `doc:${id}`
  const attrs = {
    title: 'Release plan',
    project: 'millwork',
    group: 'Codegen',
    parent: PRD,
    status: 'draft',
  }

  it('saves a new note: the owner is its writer, the server sets the times and the publish state', async () => {
    const id = randomUUID()
    const result = await w.write(
      ANA,
      docRoom(id),
      upsert('document', id, {
        ...attrs,
        kind: 'note',
        createdAt: '1999-01-01T00:00:00.000Z',
        publish: {
          state: 'merged',
          prUrl: 'https://evil.example',
          key: 'x',
          hash: 'y',
          error: null,
        },
      }),
    )
    const data = okData(result)
    assert.deepEqual(data.attributes, {
      ...attrs,
      kind: 'note',
      createdAt: '2026-12-06T10:00:00.000Z',
      updatedAt: '2026-12-06T10:00:00.000Z',
      publish: { state: 'none', prUrl: null, key: null, hash: null, error: null },
    })
    assert.deepEqual(data.relationships?.['owner']?.data, { type: 'user', id: ANA.id })
    assert.deepEqual(
      w.feed.published.map(p => p.room),
      ['kb'],
    )
  })

  it('can be written in kb, and then goes to its doc: room', async () => {
    const id = randomUUID()
    okData(
      await w.write(
        ANA,
        'kb',
        upsert('document', id, { title: 'From the list', project: 'workbench' }),
      ),
    )
    assert.deepEqual(
      w.feed.published.map(p => p.room),
      [`doc:${id}`],
    )
    const note = await w.repos.document(id)
    assert.deepEqual(
      [note?.status, note?.group, note?.parent, note?.kind],
      ['draft', '', null, 'note'],
    )
  })

  it('must be the document of its doc: room, and not go to a page: room', async () => {
    const wrong = await w.write(ANA, docRoom(randomUUID()), upsert('document', randomUUID(), attrs))
    assert.equal(rejected(wrong).pointer, '/data/id')
    const page = await w.write(ANA, room, upsert('document', randomUUID(), attrs))
    assert.equal(rejected(page).pointer, '/data/type')
  })

  it('checks each attribute', async () => {
    const cases: [object, string][] = [
      [{ title: '' }, '/data/attributes/title'],
      [{ title: '  ' }, '/data/attributes/title'],
      [{ title: 'x'.repeat(201) }, '/data/attributes/title'],
      [{ kind: 'prd' }, '/data/attributes/kind'],
      [{ project: 'nope' }, '/data/attributes/project'],
      [{ project: null }, '/data/attributes/project'],
      [{ parent: 'millwork/prd/gone' }, '/data/attributes/parent'],
      [{ status: 'published' }, '/data/attributes/status'],
      [{ group: 3 }, '/data/attributes/group'],
    ]
    for (const [change, pointer] of cases) {
      const id = randomUUID()
      const result = await w.write(
        ANA,
        docRoom(id),
        upsert('document', id, { ...attrs, ...change } as never),
      )
      assert.equal(rejected(result).pointer, pointer, JSON.stringify(change))
    }
    const id = randomUUID()
    const owner = await w.write(
      ANA,
      docRoom(id),
      upsert('document', id, attrs, { owner: { data: { type: 'user', id: BO.id } } }),
    )
    assert.equal(rejected(owner).pointer, '/data/relationships/owner')
  })

  it('can be changed by each editor; updatedAt changes and createdAt stays', async () => {
    const id = randomUUID()
    okData(await w.write(ANA, docRoom(id), upsert('document', id, attrs)))
    w.feed.clear()
    const changed = okData(
      await w.write(
        BO,
        docRoom(id),
        upsert('document', id, {
          title: '  New title  ',
          status: 'in-review',
          createdAt: '1999-01-01T00:00:00.000Z',
        }),
      ),
    )
    assert.equal(changed.attributes?.['title'], 'New title')
    assert.equal(changed.attributes?.['status'], 'in-review')
    assert.equal(changed.attributes?.['createdAt'], '2026-12-06T10:00:00.000Z')
    assert.equal(changed.attributes?.['updatedAt'], '2026-12-06T10:00:01.000Z')
    assert.deepEqual(changed.relationships?.['owner']?.data, { type: 'user', id: ANA.id })
    assert.deepEqual(
      w.feed.published.map(p => p.room),
      ['kb'],
    )
    w.feed.clear()
    const same = okData(
      await w.write(BO, docRoom(id), upsert('document', id, { title: 'New title' })),
    )
    assert.equal(same.attributes?.['updatedAt'], '2026-12-06T10:00:01.000Z')
    assert.deepEqual(w.feed.published, [])
  })

  it('is given to another user only by its owner', async () => {
    const id = randomUUID()
    okData(await w.write(ANA, docRoom(id), upsert('document', id, attrs)))
    const toBo = { owner: { data: { type: 'user', id: BO.id } } }
    assert.equal(
      rejected(await w.write(BO, docRoom(id), upsert('document', id, {}, toBo))).status,
      403,
    )
    const unknown = { owner: { data: { type: 'user', id: 'gh:999' } } }
    assert.equal(
      rejected(await w.write(ANA, docRoom(id), upsert('document', id, {}, unknown))).pointer,
      '/data/relationships/owner',
    )
    const given = okData(await w.write(ANA, docRoom(id), upsert('document', id, {}, toBo)))
    assert.deepEqual(given.relationships?.['owner']?.data, { type: 'user', id: BO.id })
  })

  it('keeps its project after a publish, and the publish state is the server only', async () => {
    const id = randomUUID()
    okData(await w.write(ANA, docRoom(id), upsert('document', id, attrs)))
    const stored = await w.repos.document(id)
    assert.ok(stored)
    await w.repos.updatePublish(id, {
      ...stored,
      publish: {
        state: 'open',
        prUrl: 'https://github.com/pr/1',
        key: 'notes/x',
        hash: 'h',
        error: null,
      },
    })
    const moved = await w.write(ANA, docRoom(id), upsert('document', id, { project: 'workbench' }))
    assert.equal(rejected(moved).pointer, '/data/attributes/project')
    const publish = okData(
      await w.write(
        ANA,
        docRoom(id),
        upsert('document', id, {
          publish: { state: 'none', prUrl: null, key: null, hash: null, error: null },
        }),
      ),
    )
    assert.equal((publish.attributes?.['publish'] as { state: string }).state, 'open')
  })

  it('takes a new group and a new parent', async () => {
    const id = randomUUID()
    okData(await w.write(ANA, docRoom(id), upsert('document', id, attrs)))
    const write = (change: JsonObject) => w.write(ANA, docRoom(id), upsert('document', id, change))
    const moved = okData(await write({ group: 'Other', parent: ADR }))
    assert.equal(moved.attributes?.['group'], 'Other')
    assert.equal(moved.attributes?.['parent'], ADR)
    assert.equal(rejected(await write({ group: 1 })).pointer, '/data/attributes/group')
    assert.equal(rejected(await write({ parent: 'gone' })).pointer, '/data/attributes/parent')
  })

  it('keeps the state of a publish that starts while the server saves a change of the note', async () => {
    const id = randomUUID()
    okData(await w.write(ANA, docRoom(id), upsert('document', id, attrs)))
    const read = w.repos.document.bind(w.repos)
    w.repos.document = async asked => {
      const found = await read(asked)
      await w.repos.claimPublish(asked, { ...NO_PUBLISH, state: 'pending' })
      return found
    }
    okData(await w.write(ANA, docRoom(id), upsert('document', id, { title: 'New title' })))
    const stored = await read(id)
    assert.equal(stored?.title, 'New title')
    assert.equal(stored?.publish.state, 'pending')
  })

  it('keeps the changes of two users at the same time, each of another field', async () => {
    const id = randomUUID()
    okData(await w.write(ANA, docRoom(id), upsert('document', id, attrs)))
    const read = w.repos.document.bind(w.repos)
    // Ana gives the note to Bo, and moves it, after the server read it for the change of Cy.
    w.repos.document = async asked => {
      const found = await read(asked)
      w.repos.document = read
      const owner = { owner: { data: { type: 'user', id: BO.id } } }
      const change = { group: 'Moved', parent: ADR }
      okData(await w.write(ANA, docRoom(id), upsert('document', id, change, owner)))
      return found
    }
    const answer = okData(
      await w.write(CY, docRoom(id), upsert('document', id, { title: 'New title' })),
    )
    const stored = await read(id)
    assert.deepEqual(
      [stored?.title, stored?.group, stored?.parent, stored?.ownerId],
      ['New title', 'Moved', ADR, BO.id],
    )
    assert.deepEqual(answer.relationships?.['owner']?.data, { type: 'user', id: BO.id })
    assert.equal(answer.attributes?.['group'], 'Moved')
  })

  it('does not change when its row is not there any more', async () => {
    const id = randomUUID()
    okData(await w.write(ANA, docRoom(id), upsert('document', id, attrs)))
    const read = w.repos.document.bind(w.repos)
    w.repos.document = async asked => {
      const found = await read(asked)
      await w.db.query('delete from documents where id = $1', [asked])
      return found
    }
    const gone = await w.write(ANA, docRoom(id), upsert('document', id, { title: 'New title' }))
    assert.equal(rejected(gone).status, 404)
  })

  it('cannot be deleted', async () => {
    const id = randomUUID()
    okData(await w.write(ANA, docRoom(id), upsert('document', id, attrs)))
    assert.equal(
      rejected(await w.write(ANA, docRoom(id), { op: 'delete', ref: { type: 'document', id } }))
        .status,
      403,
    )
  })
})

describe('comment-event', () => {
  async function note(owner = ANA) {
    const id = randomUUID()
    okData(
      await w.write(
        owner,
        `doc:${id}`,
        upsert('document', id, { title: 'Note', project: 'workbench' }),
      ),
    )
    w.feed.clear()
    return id
  }
  const event = (documentId: string, kind = 'commented', threadId = 't-1') =>
    upsert('comment-event', randomUUID(), {
      document: documentId,
      threadId,
      commentId: `c-${randomUUID()}`,
      kind,
    })

  it('saves the event with its author and time', async () => {
    const id = await note()
    const data = okData(await w.write(BO, `doc:${id}`, event(id)))
    assert.equal(data.attributes?.['document'], id)
    assert.equal(data.attributes?.['kind'], 'commented')
    assert.equal(typeof data.attributes?.['createdAt'], 'string')
    assert.deepEqual(data.relationships?.['author']?.data, { type: 'user', id: BO.id })
  })

  it('takes the document as a relationship too', async () => {
    const id = await note()
    const op = upsert(
      'comment-event',
      randomUUID(),
      { threadId: 't', commentId: 'c', kind: 'replied' },
      {
        document: { data: { type: 'document', id } },
      },
    )
    assert.ok((await w.write(BO, `doc:${id}`, op)).ok)
  })

  it('must name the note of its doc: room', async () => {
    const id = await note()
    const other = await note()
    assert.equal(
      rejected(await w.write(BO, `doc:${id}`, event(other))).pointer,
      '/data/attributes/document',
    )
    const unknown = randomUUID()
    assert.equal(
      rejected(await w.write(BO, `doc:${unknown}`, event(unknown))).pointer,
      '/data/attributes/document',
    )
    assert.equal(rejected(await w.write(BO, room, event(id))).pointer, '/data/type')
  })

  it('checks the kind, the thread and the comment', async () => {
    const id = await note()
    assert.equal(
      rejected(await w.write(BO, `doc:${id}`, event(id, 'edited'))).pointer,
      '/data/attributes/kind',
    )
    assert.equal(
      rejected(await w.write(BO, `doc:${id}`, event(id, 'commented', ''))).pointer,
      '/data/attributes/threadId',
    )
  })

  it('cannot change, and a resend sends no notification again', async () => {
    const id = await note()
    const op = event(id, 'replied')
    okData(await w.write(BO, `doc:${id}`, op))
    assert.equal(w.feed.notified.length, 1)
    assert.ok((await w.write(BO, `doc:${id}`, op)).ok)
    assert.equal(w.feed.notified.length, 1)
    const data = op.op === 'upsert' && !Array.isArray(op.document.data) ? op.document.data : null
    assert.ok(data)
    const changed = upsert('comment-event', data.id, { ...data.attributes, kind: 'resolved' })
    assert.equal(rejected(await w.write(BO, `doc:${id}`, changed)).pointer, '/data')
  })
})
