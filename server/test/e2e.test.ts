// End to end: a real server on a free port, and two Dovetail clients over WebSocket. Ana writes a
// thread and its first comment, Bo sees both live and replies, and Ana gets the notification.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { ALWAYS_ONLINE, Connection, ProtocolError } from '@dovetail-ts/core'
import { toBase64 } from '@dovetail-ts/protocol'
import type {
  DocUpdateMessage,
  ErrorMessage,
  FeedMessage,
  Resource,
  StoreOp,
} from '@dovetail-ts/protocol'
import { createDriveClient } from '@inlay-ts/storage/http'
import { WebSocketTransport } from '@dovetail-ts/transport-ws'
import * as Y from 'yjs'
import type { Kb } from '../src/app.ts'
import { tenantDb } from '../src/db.ts'
import type { Db } from '../src/db.ts'
import { CONFIGURED_TENANT } from '../src/tenant-hub.ts'
import { SqlDocPersistence } from '../src/stores.ts'
import { testDb } from './helpers.ts'
import { testKb } from './kb.ts'
import { PRD, PRD_HASH } from './world.ts'

const ORG = 'ember-workbench'
const ROOM = `${ORG}/page:${PRD}`

/** The resources that come in on the feeds of a connection, with a wait for the next match. */
class Inbox {
  readonly items: Resource[] = []
  #waiters: { match: (r: Resource) => boolean; done: (r: Resource) => void }[] = []

  add(message: FeedMessage): void {
    for (const op of message.ops) {
      if (op.op !== 'upsert') continue
      const data = op.document.data
      const resources = [
        ...(Array.isArray(data) ? data : data ? [data] : []),
        ...(op.document.included ?? []),
      ]
      for (const resource of resources) {
        this.items.push(resource)
        for (const waiter of [...this.#waiters]) {
          if (!waiter.match(resource)) continue
          this.#waiters.splice(this.#waiters.indexOf(waiter), 1)
          waiter.done(resource)
        }
      }
    }
  }

  /** The first resource (already in, or next) that matches. Fails after 5 seconds. */
  next(what: string, match: (r: Resource) => boolean): Promise<Resource> {
    const found = this.items.find(match)
    if (found) return Promise.resolve(found)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no ${what} in 5 s`)), 5000)
      this.#waiters.push({ match, done: r => (clearTimeout(timer), resolve(r)) })
    })
  }
}

interface Client {
  id: string
  cookie: string
  connection: Connection
  inbox: Inbox
  write(room: string, op: StoreOp): Promise<void>
}

describe('end to end', () => {
  let db: Db
  let kb: Kb
  let base: string
  const clients: Client[] = []

  before(async () => {
    db = await testDb()
    // No KB_PUBLIC_URL: the origin check compares the Origin header with the Host header.
    kb = (await testKb(db, { KB_PUBLIC_URL: '', KB_DRIVE: '1' })).kb
    const { port } = await kb.listen(0, '127.0.0.1')
    base = `http://127.0.0.1:${port}`
  })

  after(async () => {
    for (const client of clients) client.connection.close()
    await kb.close()
    await db.close()
  })

  /** Signs in with the dev sign-in, gets a token, and connects to Dovetail. */
  async function client(login: string): Promise<Client> {
    const signIn = await fetch(`${base}/auth/dev`, {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ login }),
    })
    assert.equal(signIn.status, 200)
    const id = ((await signIn.json()) as { data: { id: string } }).data.id
    const cookie = signIn.headers.getSetCookie()[0]?.split(';')[0] ?? ''
    const getToken = async () => {
      const response = await fetch(`${base}/api/token`, { headers: { cookie } })
      return ((await response.json()) as { token: string }).token
    }
    const connection = new Connection({
      transport: () => new WebSocketTransport({ url: `${base.replace('http', 'ws')}/dovetail/ws` }),
      getToken,
      network: ALWAYS_ONLINE,
      joinUserRoom: true,
      heartbeatInterval: 0,
    })
    const inbox = new Inbox()
    connection.onMessage('feed', message => inbox.add(message))
    connection.connect()
    const made: Client = {
      id,
      cookie,
      connection,
      inbox,
      async write(room, op) {
        const result = await connection.write(randomUUID(), room, op)
        assert.equal(result.status, 'ack', JSON.stringify(result))
      },
    }
    clients.push(made)
    return made
  }

  it('Ana comments, Bo sees it live and replies, and Ana gets the notification', async () => {
    const ana = await client('ana')
    const bo = await client('bo')
    await ana.connection.join(ROOM)
    await bo.connection.join(ROOM)
    await ana.connection.join(`user:${ana.id}`)
    await bo.connection.join(`user:${bo.id}`)

    const threadId = randomUUID()
    await ana.write(ROOM, {
      op: 'upsert',
      document: {
        data: {
          type: 'comment-thread',
          id: threadId,
          attributes: {
            page: PRD,
            anchor: {
              section: 'summary',
              exact: 'This PRD makes one contract the source of the three.',
              prefix: '',
              suffix: '',
              pageHash: PRD_HASH,
            },
            state: 'open',
          },
        },
      },
    })
    const thread = { data: { type: 'comment-thread', id: threadId } }
    await ana.write(ROOM, {
      op: 'upsert',
      document: {
        data: {
          type: 'comment',
          id: randomUUID(),
          attributes: { body: 'Is one contract enough?' },
          relationships: { thread },
        },
      },
    })

    // Bo sees the thread and the comment live, with the user of Ana.
    const seen = await bo.inbox.next(
      'thread',
      r => r.type === 'comment-thread' && r.id === threadId,
    )
    assert.equal(seen.attributes?.['state'], 'open')
    const comment = await bo.inbox.next(
      'comment',
      r => r.type === 'comment' && r.attributes?.['body'] === 'Is one contract enough?',
    )
    assert.deepEqual(comment.relationships?.['author'], { data: { type: 'user', id: ana.id } })
    await bo.inbox.next('user of Ana', r => r.type === 'user' && r.id === ana.id)
    // Bo owns the page (people.json), so Bo gets `commented`.
    const commented = await bo.inbox.next(
      'commented',
      r => r.type === 'notification' && r.attributes?.['verb'] === 'commented',
    )
    assert.deepEqual(commented.relationships?.['target'], {
      data: { type: 'comment-thread', id: threadId },
    })

    await bo.write(ROOM, {
      op: 'upsert',
      document: {
        data: {
          type: 'comment',
          id: randomUUID(),
          attributes: { body: 'Yes, for now.' },
          relationships: { thread },
        },
      },
    })
    await ana.inbox.next(
      'reply',
      r => r.type === 'comment' && r.attributes?.['body'] === 'Yes, for now.',
    )
    const replied = await ana.inbox.next(
      'replied',
      r => r.type === 'notification' && r.attributes?.['verb'] === 'replied',
    )
    assert.deepEqual(replied.relationships?.['actor'], { data: { type: 'user', id: bo.id } })
    assert.deepEqual(replied.relationships?.['target'], {
      data: { type: 'comment-thread', id: threadId },
    })
    assert.ok(
      !ana.inbox.items.some(
        r => r.type === 'notification' && r.attributes?.['verb'] === 'commented',
      ),
      'no notification of the own comment',
    )

    // The REST route has the same thread, for agents.
    const response = await fetch(`${base}/api/threads?page=${encodeURIComponent(PRD)}`, {
      headers: { cookie: ana.cookie },
    })
    const body = (await response.json()) as { data: Resource[]; included: Resource[] }
    assert.deepEqual(
      body.data.map(t => t.id),
      [threadId],
    )
    assert.equal(body.included.filter(r => r.type === 'comment').length, 2)

    // The notification is in the inbox of Ana over HTTP too.
    const token = (
      (await (await fetch(`${base}/api/token`, { headers: { cookie: ana.cookie } })).json()) as {
        token: string
      }
    ).token
    const inbox = (await (
      await fetch(`${base}/dovetail/notifications`, {
        headers: { authorization: `Bearer ${token}` },
      })
    ).json()) as {
      data: Resource[]
    }
    assert.deepEqual(
      inbox.data.map(n => n.attributes?.['verb']),
      ['replied'],
    )
  })

  it('relays and stores a Yjs update of the body of a note, and refuses a bad update', async () => {
    const ana = await client('ana')
    const bo = await client('bo')
    const noteId = randomUUID()
    const room = `${ORG}/doc:${noteId}`
    const docs = new SqlDocPersistence(tenantDb(db, CONFIGURED_TENANT))
    await ana.connection.join(room)
    await bo.connection.join(room)
    await ana.write(room, {
      op: 'upsert',
      document: {
        data: {
          type: 'document',
          id: noteId,
          attributes: { title: 'Release plan', project: 'millwork' },
        },
      },
    })

    const relayed = new Promise<DocUpdateMessage>(resolve =>
      bo.connection.onMessage('doc-update', resolve),
    )
    const errors: ErrorMessage[] = []
    ana.connection.onMessage('error', message => void errors.push(message))
    const ydoc = new Y.Doc()
    ydoc.getXmlFragment('default').push([new Y.XmlElement('paragraph')])
    const update = toBase64(Y.encodeStateAsUpdate(ydoc))
    ana.connection.send({ type: 'doc-update', room, doc: 'body', update })
    assert.equal((await relayed).update, update)
    assert.deepEqual(await docs.load(`doc:${noteId}`, 'body'), [update])

    ana.connection.send({
      type: 'doc-update',
      room,
      doc: 'body',
      update: toBase64(new Uint8Array([255, 255, 255])),
    })
    ana.connection.send({ type: 'doc-update', room, doc: 'title', update })
    await ana.connection.ping()
    assert.deepEqual(
      errors.map(e => e.code),
      ['invalid-message', 'invalid-message'],
    )
    assert.equal((await docs.load(`doc:${noteId}`, 'body')).length, 1)
    assert.equal((await docs.load(`doc:${noteId}`, 'title')).length, 0)
  })

  it('lets two people edit a file live, until the file is in the trash', async () => {
    const ana = await client('ana')
    const bo = await client('bo')
    const drive = createDriveClient({
      baseUrl: `${base}/api/orgs/${ORG}/drive`,
      fetch: (url, init) =>
        fetch(url, { ...init, headers: { ...init?.headers, cookie: ana.cookie, origin: base } }),
    })
    const file = await drive.newDocument('Ideas', 'whiteboard')
    const room = `${ORG}/file:${file.id}`
    await ana.connection.join(room)
    await bo.connection.join(room)
    const relayed = new Promise<DocUpdateMessage>(resolve =>
      bo.connection.onMessage('doc-update', resolve),
    )
    const errors: ErrorMessage[] = []
    ana.connection.onMessage('error', message => void errors.push(message))
    const ydoc = new Y.Doc()
    ydoc.getMap('notes').set('n1', 'A note')
    const update = toBase64(Y.encodeStateAsUpdate(ydoc))
    ana.connection.send({ type: 'doc-update', room, doc: 'body', update })
    assert.equal((await relayed).update, update)

    await drive.saveVersion(file.id)
    const saved = new Y.Doc()
    Y.applyUpdate(saved, await drive.content(file.id))
    assert.equal(saved.getMap('notes').get('n1'), 'A note')

    await drive.remove(file.id)
    ana.connection.send({ type: 'doc-update', room, doc: 'body', update })
    await ana.connection.ping()
    assert.deepEqual(
      errors.map(e => e.code),
      ['forbidden'],
    )
  })

  it('refuses a join of a user that is not an editor', async () => {
    const zed = await client('zed')
    await assert.rejects(
      zed.connection.join(ROOM),
      e => e instanceof ProtocolError && e.code === 'forbidden',
    )
    await zed.connection.join(`user:${zed.id}`)
  })
})
