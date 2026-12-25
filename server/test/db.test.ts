// A transaction on Postgres whose connection goes away. The server of the test speaks just enough
// of the Postgres protocol, so the real `pg` client and its pool see the end of the connection.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { postgresDb } from '../src/db.ts'
import type { Db } from '../src/db.ts'

const REASON = 'terminating connection due to administrator command'

/** One message of the protocol: its type, its length and its body. */
function message(type: string, body: Buffer | string): Buffer {
  const bytes = Buffer.from(body)
  const head = Buffer.alloc(5)
  head.write(type)
  head.writeInt32BE(bytes.length + 4, 1)
  return Buffer.concat([head, bytes])
}

const READY = message('Z', 'I')
const HELLO = Buffer.concat([message('R', Buffer.alloc(4)), READY])
const DONE = Buffer.concat([message('C', 'SELECT 0\0'), READY])
const FATAL = message('E', `SFATAL\0VFATAL\0C57P01\0M${REASON}\0\0`)

/** Ends a connection as Postgres does it: the reason first, then the end. */
const cut = (socket: Socket) => socket.end(FATAL)

describe('a transaction on Postgres that loses its connection', () => {
  let server: Server
  let sockets: Socket[]
  let queries: string[]
  let errors: unknown[]
  /** The first connection ends in the same packet as its start. */
  let endAtStart: boolean
  let db: Db

  before(async () => {
    server = createServer(socket => {
      sockets.push(socket)
      socket.on('error', () => {})
      let started = false
      socket.on('data', data => {
        if (!started) {
          started = true
          if (endAtStart && sockets.length === 1) socket.end(Buffer.concat([HELLO, FATAL]))
          else socket.write(HELLO)
          return
        }
        // A query (`Q`), or the end of the client (`X`). The client waits for each answer.
        if (data.toString('latin1', 0, 1) !== 'Q') return
        const sql = data.toString('utf8', 5, data.length - 1)
        queries.push(sql)
        if (sql === 'select cut') cut(socket)
        else socket.write(DONE)
      })
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
  })

  after(() => server.close())

  beforeEach(() => {
    sockets = []
    queries = []
    errors = []
    endAtStart = false
    const { port } = server.address() as AddressInfo
    db = postgresDb(`postgres://u:p@127.0.0.1:${port}/kb`, {
      max: 1,
      onError: error => void errors.push(error),
    })
  })

  afterEach(async () => {
    await db.close()
    for (const socket of sockets) socket.destroy()
  })

  /** The connection ends while the transaction waits for something else. */
  async function cutBetween(): Promise<void> {
    const [socket] = sockets
    assert.ok(socket)
    cut(socket)
    await once(socket, 'close')
    await nextTurn()
  }

  /** The pool gives a new connection to the next transaction. */
  async function worksAgain(): Promise<void> {
    assert.equal(await db.transaction(async tx => (await tx.query('select 2')).rows.length), 0)
    assert.equal(sockets.length, 2)
    assert.deepEqual(queries.slice(-3), ['begin', 'select 2', 'commit'])
    assert.deepEqual(errors, [])
  }

  it('gives the reason when the connection goes away between two queries', async () => {
    const work = db.transaction(async tx => {
      await tx.query('select 1')
      await cutBetween()
      await tx.query('select 2')
    })
    await assert.rejects(work, { message: REASON })
    await worksAgain()
  })

  it('gives the reason when the connection goes away in a query', async () => {
    await assert.rejects(
      db.transaction(tx => tx.query('select cut')),
      { message: REASON },
    )
    await worksAgain()
  })

  it('gives the reason when the connection goes away before the commit', async () => {
    await assert.rejects(db.transaction(cutBetween), { message: REASON })
    await worksAgain()
  })

  it('gives the reason when the connection goes away directly after its start', async () => {
    endAtStart = true
    await assert.rejects(
      db.transaction(tx => tx.query('select 1')),
      { message: REASON },
    )
    await worksAgain()
  })

  it('gives the error of the work, also when the connection is gone', async () => {
    const work = db.transaction(async () => {
      await cutBetween()
      throw new Error('a bad row')
    })
    await assert.rejects(work, { message: 'a bad row' })
    await worksAgain()
  })
})
