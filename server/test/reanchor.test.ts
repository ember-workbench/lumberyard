// The anchor check after the index changes: a thread whose text is gone is `outdated`.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import type { Db } from '../src/db.ts'
import { IndexSource } from '../src/index-source.ts'
import { Reanchor } from '../src/reanchor.ts'
import { testDb } from './helpers.ts'
import {
  ANA,
  PRD,
  PRD_HASH,
  anchorOf,
  commentOp,
  fixtureCopy,
  newThread,
  okData,
  threadOp,
  world,
} from './world.ts'
import type { World } from './world.ts'

let db: Db
let w: World
let dir: string
before(async () => (db = await testDb()))
after(() => db.close())
beforeEach(async () => {
  dir = await fixtureCopy()
  w = await world(db, dir)
})
afterEach(() => rm(dir, { recursive: true }))

const room = `page:${PRD}`
const file = () => join(dir, 'pages/millwork/prd/2026-11-20-codegen/index.html')

/** Changes the PRD page and its sha256 in the index, then reloads the index. */
async function changePage(change: (html: string) => string): Promise<string[]> {
  const html = change(await readFile(file(), 'utf8'))
  await writeFile(file(), html)
  const indexFile = join(dir, 'index.json')
  const index = JSON.parse(await readFile(indexFile, 'utf8')) as {
    pages: { id: string; sha256: string }[]
  }
  for (const page of index.pages)
    if (page.id === PRD) page.sha256 = createHash('sha256').update(html).digest('hex')
  await writeFile(indexFile, JSON.stringify(index))
  return w.index.load()
}

async function thread(
  exact: string,
  section: string | null = 'summary',
  state: 'open' | 'resolved' = 'open',
) {
  const id = randomUUID()
  okData(await w.write(ANA, room, threadOp(id, newThread(anchorOf(exact, section)))))
  okData(await w.write(ANA, room, commentOp(randomUUID(), id, { body: 'x' })))
  if (state === 'resolved') okData(await w.write(ANA, room, threadOp(id, { state })))
  return id
}

describe('Reanchor.run', () => {
  it('does nothing while the sha256 of the page is the same', async () => {
    await thread('The three drift')
    assert.deepEqual(await w.reanchor.run(), [])
  })

  it('makes a thread outdated when its text is gone from its section, and feeds the change', async () => {
    const gone = await thread('The three drift')
    const kept = await thread('It has six requirements.')
    const whole = await thread('The three drift', null)
    w.feed.clear()
    assert.deepEqual(await changePage(html => html.replace('The three\n  drift', 'They differ')), [
      PRD,
    ])
    assert.deepEqual(await w.reanchor.run(), [gone, whole])
    const stored = await w.repos.thread(gone)
    assert.equal(stored?.state, 'outdated')
    assert.equal(stored?.anchorLost, true)
    assert.equal(stored?.anchor.section, 'summary', 'it stays on its section')
    assert.equal((await w.repos.thread(kept))?.state, 'open')
    assert.equal((await w.repos.thread(kept))?.checkedHash, w.index.page(PRD)?.sha256)
    assert.deepEqual(
      w.feed.published.map(p => [p.room, (p.document.data as { id: string }).id]),
      [
        [room, gone],
        ['kb', gone],
        [room, whole],
        ['kb', whole],
      ],
    )
    const data = w.feed.published[0]?.document.data
    assert.ok(data && !Array.isArray(data))
    assert.equal(data.attributes?.['state'], 'outdated')
    assert.equal(data.attributes?.['anchorLost'], true, 'the app gets anchorLost too')
    assert.deepEqual(await w.reanchor.run(), [], 'each thread is checked once for each sha256')
  })

  it('looks in the section of the anchor only', async () => {
    const id = await thread('The three drift')
    // The text moves to another section.
    await changePage(html =>
      html
        .replace('The three\n  drift', '')
        .replace('Support saw 14 tickets', 'The three drift. Support saw 14 tickets'),
    )
    assert.deepEqual(await w.reanchor.run(), [id])
    assert.equal((await w.repos.thread(id))?.state, 'outdated')
  })

  it('makes an outdated thread open again when its text comes back', async () => {
    const id = await thread('The three drift')
    await changePage(html => html.replace('The three\n  drift', 'They differ'))
    await w.reanchor.run()
    await changePage(html => html.replace('They differ', 'The three drift'))
    assert.deepEqual(await w.reanchor.run(), [id])
    assert.equal((await w.repos.thread(id))?.state, 'open')
  })

  it('keeps a resolved thread resolved, and a reopen then gives outdated', async () => {
    const id = await thread('The three drift', 'summary', 'resolved')
    w.feed.clear()
    await changePage(html => html.replace('The three\n  drift', 'They differ'))
    assert.deepEqual(await w.reanchor.run(), [id], 'anchorLost changed, so the thread changed')
    const stored = await w.repos.thread(id)
    assert.deepEqual([stored?.state, stored?.anchorLost], ['resolved', true])
    const data = w.feed.published[0]?.document.data
    assert.ok(data && !Array.isArray(data))
    assert.deepEqual(
      [data.attributes?.['state'], data.attributes?.['anchorLost']],
      ['resolved', true],
    )
    const reopened = okData(await w.write(ANA, room, threadOp(id, { state: 'open' })))
    assert.equal(reopened.attributes?.['state'], 'outdated')
  })

  it('makes a thread outdated when its section is gone', async () => {
    const id = await thread('No drift between the contract and the model', 'goals')
    await changePage(html => html.replace('<section id="goals">', '<section id="aims">'))
    assert.deepEqual(await w.reanchor.run(), [id])
  })

  it('checks after a restart too: the thread keeps the hash of its last check', async () => {
    const id = await thread('The three drift')
    const stored = await w.repos.thread(id)
    assert.equal(stored?.checkedHash, PRD_HASH)
    await changePage(html => html.replace('The three\n  drift', 'They differ'))
    // A new server: a new IndexSource and Reanchor on the same database.
    const index = new IndexSource({ location: join(dir, 'index.json') })
    assert.deepEqual(await index.load(), [], 'a first load gives no changed pages')
    const again = new Reanchor({ repos: w.repos, index, feed: w.feed })
    assert.deepEqual(await again.run(), [id])
  })

  it('keeps a resolve that comes while the server reads the page', async () => {
    const id = await thread('The three drift')
    await changePage(html => html.replace('The three\n  drift', 'They differ'))
    const read = w.index.html.bind(w.index)
    w.index.html = async page => {
      const html = await read(page)
      okData(await w.write(ANA, room, threadOp(id, { state: 'resolved' })))
      return html
    }
    await w.reanchor.run()
    const stored = await w.repos.thread(id)
    assert.equal(stored?.state, 'resolved')
    assert.equal(stored?.resolvedById, ANA.id)
    assert.equal(stored?.anchorLost, true)
  })

  /** Writes `state` as Ana after the check reads the thread, and before the check saves it. */
  function writeAfterRead(id: string, state: 'open' | 'resolved'): void {
    const read = w.repos.thread.bind(w.repos)
    w.repos.thread = async threadId => {
      const stored = await read(threadId)
      w.repos.thread = read
      okData(await w.write(ANA, room, threadOp(id, { state })))
      return stored
    }
  }

  it('keeps a resolve that comes between the read of the thread and the save', async () => {
    const id = await thread('The three drift')
    await changePage(html => html.replace('The three\n  drift', 'They differ'))
    w.feed.clear()
    writeAfterRead(id, 'resolved')
    assert.deepEqual(await w.reanchor.run(), [id])
    const stored = await w.repos.thread(id)
    assert.equal(stored?.state, 'resolved')
    assert.equal(stored?.resolvedById, ANA.id)
    assert.ok(stored?.resolvedAt)
    assert.equal(stored?.anchorLost, true)
    assert.equal(stored?.checkedHash, w.index.page(PRD)?.sha256)
    const data = w.feed.published.at(-1)?.document.data
    assert.ok(data && !Array.isArray(data))
    assert.deepEqual(
      [data.attributes?.['state'], data.attributes?.['anchorLost']],
      ['resolved', true],
      'the feed has the saved thread',
    )
  })

  it('keeps a reopen that comes between the read of the thread and the save', async () => {
    const id = await thread('The three drift', 'summary', 'resolved')
    await changePage(html => html.replace('The three\n  drift', 'They differ'))
    writeAfterRead(id, 'open')
    assert.deepEqual(await w.reanchor.run(), [id])
    const stored = await w.repos.thread(id)
    assert.deepEqual([stored?.state, stored?.anchorLost], ['outdated', true])
    assert.deepEqual([stored?.resolvedById, stored?.resolvedAt], [null, null])
  })

  it('tries again later when the page cannot be read', async () => {
    const id = await thread('The three drift')
    await changePage(html => html.replace('The three\n  drift', 'They differ'))
    await rm(file())
    assert.deepEqual(await w.reanchor.run(), [])
    assert.equal((await w.repos.thread(id))?.checkedHash, PRD_HASH)
    assert.equal(w.errors.length, 1)
  })
})
