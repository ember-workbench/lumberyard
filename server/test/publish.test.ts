// The publish of a note to GitHub, on a fake GitHub: the states, the file, the pull request, and
// the guard that never writes over a change in git.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, beforeEach, describe, it } from 'node:test'
import * as Y from 'yjs'
import { toBase64 } from '@dovetail-ts/protocol'
import { tenantDb } from '../src/db.ts'
import type { Db } from '../src/db.ts'
import { CONFIGURED_TENANT } from '../src/tenant-hub.ts'
import { GitHub } from '../src/github.ts'
import { isObject } from '../src/jsonapi.ts'
import { readNotePage } from '../src/note-page.ts'
import { PublishError, Publisher, SKILLSAW_NOTE } from '../src/publish.ts'
import type { PublisherOptions } from '../src/publish.ts'
import { SqlDocPersistence } from '../src/stores.ts'
import { NO_PUBLISH } from '../src/types.ts'
import type { KbDocument } from '../src/types.ts'
import { FakeGitHub } from './fake-github.ts'
import { testDb } from './helpers.ts'
import { ANA, BO, CY, world } from './world.ts'
import type { World } from './world.ts'

const MILLWORK = 'ember-workbench/millwork'
const SITE = 'joegaudet/joegaudet.github.io'
const FILE = 'docs/notes/2026-12-01-release-plan/index.html'

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

let db: Db
let w: World
let gh: FakeGitHub
let docs: SqlDocPersistence
let publisher: Publisher
let errors: unknown[]
let clock: number

function makePublisher(change: Partial<PublisherOptions> = {}): Publisher {
  return new Publisher({
    repos: w.repos,
    docs,
    index: w.index,
    feed: w.feed,
    github: new GitHub({ token: gh.token, fetch: gh.fetch }),
    workbenchRepo: SITE,
    now: () => new Date((clock += 60_000)),
    onError: error => void errors.push(error),
    ...change,
  })
}

before(async () => {
  db = await testDb()
})

after(async () => {
  await db.close()
})

beforeEach(async () => {
  w = await world(db)
  gh = new FakeGitHub()
  gh.addRepo(MILLWORK, { 'README.md': '# Millwork\n' })
  gh.addRepo(SITE, { 'index.html': '<h1>Joe</h1>\n' }, 'master')
  docs = new SqlDocPersistence(tenantDb(db, CONFIGURED_TENANT))
  errors = []
  clock = Date.parse('2026-12-06T10:00:00.000Z')
  publisher = makePublisher()
})

/** A note of Ana, and its editor: each change of the editor is stored as the app stores it. */
async function note(change: Partial<KbDocument> = {}) {
  const id = randomUUID()
  await w.repos.insertDocument({
    title: 'Release plan',
    kind: 'note',
    project: 'millwork',
    group: 'Plans',
    parent: null,
    status: 'draft',
    ownerId: ANA.id,
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:00.000Z',
    publish: NO_PUBLISH,
    prRepo: null,
    prNumber: null,
    prBranch: null,
    baseHash: null,
    ...change,
    id,
  })
  const ydoc = new Y.Doc()
  const saved: Promise<void>[] = []
  ydoc.on(
    'update',
    (update: Uint8Array) => void saved.push(docs.append(`doc:${id}`, 'body', toBase64(update))),
  )
  const fragment = ydoc.getXmlFragment('default')
  const add = async (type: 'paragraph' | 'heading', text: string) => {
    const element = new Y.XmlElement(type)
    if (type === 'heading') element.setAttribute('level', '2')
    element.insert(0, [new Y.XmlText(text)])
    fragment.push([element])
    await Promise.all(saved)
  }
  return { id, add }
}

async function publish(id: string, user = ANA): Promise<KbDocument> {
  await publisher.start(id, user)
  await publisher.settled()
  const found = await w.repos.document(id)
  assert.ok(found)
  return found
}

/** The publish states that the feed sent to the room `kb`, in order. */
const states = (id: string) =>
  w.feed.published
    .filter(p => p.room === 'kb')
    .flatMap(p => {
      const data = p.document.data
      if (data === null || Array.isArray(data) || data.id !== id) return []
      const publish = data.attributes?.['publish']
      return isObject(publish) ? [publish['state']] : []
    })

const pullOf = (repo: string, number: number) => {
  const pull = gh.pulls.find(p => p.repo === repo && p.number === number)
  assert.ok(pull, `pull ${number}`)
  return pull
}

describe('publish a new note', () => {
  it('makes a branch, writes the Skillsaw page, opens a pull request, and goes from pending to open', async () => {
    const { id, add } = await note()
    await add('paragraph', 'We ship in two steps.')
    await add('heading', 'Steps')
    await add('paragraph', 'First the server, then the app.')

    const started = await publisher.start(id, ANA)
    assert.equal(started.publish.state, 'pending')
    await publisher.settled()
    const done = await w.repos.document(id)
    assert.ok(done)

    const pull = pullOf(MILLWORK, 1)
    assert.equal(pull.base, 'main')
    assert.match(pull.head, /^kb\/notes-2026-12-01-release-plan-[a-z0-9]+$/)
    assert.equal(pull.title, 'Note: Release plan')
    assert.ok(pull.body.includes(SKILLSAW_NOTE))
    assert.ok(pull.body.includes(`\`kb:doc:${id}\``))
    assert.ok(pull.body.includes('Git is the source of truth'))

    const text = gh.fileText(MILLWORK, pull.head, FILE)
    assert.ok(text)
    assert.equal(
      gh.fileText(MILLWORK, 'main', FILE),
      null,
      'the base branch changes only with the merge',
    )
    assert.ok(text.includes('<h1>Release plan</h1>'))
    assert.ok(text.includes('<p class="lead">We ship in two steps.</p>'))
    assert.ok(text.includes('<section id="steps">'))
    assert.ok(text.includes('<p>First the server, then the app.</p>'))
    assert.ok(text.includes('<dd data-meta="owner">Ana Lima</dd>'))
    assert.deepEqual(readNotePage(text).changelog, [
      { date: '2026-12-06', author: 'Ana Lima', change: 'First version.' },
    ])

    assert.deepEqual(done.publish, {
      state: 'open',
      prUrl: `https://github.com/${MILLWORK}/pull/1`,
      key: 'notes/2026-12-01-release-plan',
      hash: sha256(text),
      error: null,
    })
    assert.equal(done.prRepo, MILLWORK)
    assert.equal(done.prNumber, 1)
    assert.equal(done.prBranch, pull.head)
    assert.equal(done.baseHash, null)
    assert.deepEqual(states(id), ['pending', 'open'])
    assert.ok(
      w.feed.published.some(p => p.room === `doc:${id}`),
      'the note room gets the state too',
    )
    assert.deepEqual(errors, [])
  })

  it('keeps a title with a line break in its code span, so a name in it pings nobody', async () => {
    const { id, add } = await note({ title: 'Plan\n\n@octocat' })
    await add('paragraph', 'Text.')
    await publish(id)
    assert.match(pullOf(MILLWORK, 1).body, /from the note `Plan @octocat` \(/)
  })

  it('sends a note of the project workbench to the Workbench repo, in KB_WORKBENCH_DIR', async () => {
    publisher = makePublisher({ workbenchDir: 'ember-workbench/' })
    const { id, add } = await note({ project: 'workbench' })
    await add('paragraph', 'A note on the Workbench.')
    const done = await publish(id)
    assert.equal(done.publish.state, 'open')
    const pull = pullOf(SITE, 1)
    assert.equal(pull.base, 'master')
    assert.ok(gh.fileText(SITE, pull.head, `ember-workbench/${FILE}`))
    assert.equal(gh.pulls.filter(p => p.repo === MILLWORK).length, 0)
  })

  it('uses the login of a person with no name, and Unknown for no owner', async () => {
    await w.repos.upsertUser({ ...CY, name: '' })
    const file = async (ownerId: string) => {
      const { id, add } = await note({ ownerId, title: `Of ${ownerId}` })
      await add('paragraph', 'Text.')
      const done = await publish(id, { ...BO, name: '' })
      const at = `docs/${done.publish.key}/index.html`
      return gh.fileText(MILLWORK, done.prBranch ?? '', at) ?? ''
    }
    const page = await file(CY.id)
    assert.match(page, /<dd data-meta="owner">cy<\/dd>/)
    assert.match(page, /<td>bo<\/td><td>First version\.<\/td>/)
    assert.match(pullOf(MILLWORK, 1).body, /Published by: `bo`/)
    await w.repos.upsertUser({ ...CY, id: 'gh:104', login: '', name: '' })
    assert.match(await file('gh:104'), /<dd data-meta="owner">Unknown<\/dd>/)
  })

  it('keeps the key of the first publish when the title changes', async () => {
    const { id, add } = await note()
    await add('paragraph', 'Text.')
    await publish(id)
    gh.merge(MILLWORK, 1)
    await publisher.checkPulls()
    const merged = await w.repos.document(id)
    assert.ok(merged)
    await w.repos.updateDocument({ ...merged, title: 'Release plan, version two' }, merged)
    const done = await publish(id)
    assert.equal(done.publish.key, 'notes/2026-12-01-release-plan')
    assert.ok(
      gh
        .fileText(MILLWORK, pullOf(MILLWORK, 2).head, FILE)
        ?.includes('<h1>Release plan, version two</h1>'),
    )
  })
})

describe('publish again', () => {
  it('writes to the branch of the open pull request, with a new changelog row', async () => {
    const { id, add } = await note()
    await add('paragraph', 'Version one.')
    const first = await publish(id)
    await add('paragraph', 'More text.')
    const second = await publish(id, BO)

    assert.equal(gh.pulls.length, 1, 'no second pull request')
    const text = gh.fileText(MILLWORK, pullOf(MILLWORK, 1).head, FILE)
    assert.ok(text?.includes('<p>More text.</p>'))
    assert.deepEqual(
      readNotePage(text ?? '').changelog.map(r => [r.author, r.change]),
      [
        ['Ana Lima', 'First version.'],
        ['Bo Lund', 'Changed in Lumberyard.'],
      ],
    )
    assert.equal(second.publish.state, 'open')
    assert.equal(second.publish.prUrl, first.publish.prUrl)
    assert.equal(second.publish.hash, sha256(text ?? ''))
    assert.notEqual(second.publish.hash, first.publish.hash)
  })

  it('after a merge, opens a new pull request that changes the merged file', async () => {
    const { id, add } = await note()
    await add('paragraph', 'Version one.')
    const first = await publish(id)
    gh.merge(MILLWORK, 1)
    await publisher.checkPulls()
    const merged = await w.repos.document(id)
    assert.equal(merged?.publish.state, 'merged')
    assert.equal(merged?.baseHash, first.publish.hash)
    assert.equal(states(id).at(-1), 'merged')

    await add('paragraph', 'Version two.')
    const second = await publish(id)
    assert.equal(second.publish.state, 'open')
    assert.equal(second.publish.prUrl, `https://github.com/${MILLWORK}/pull/2`)
    const text = gh.fileText(MILLWORK, pullOf(MILLWORK, 2).head, FILE) ?? ''
    assert.equal(readNotePage(text).changelog.length, 2)
    assert.equal(
      sha256(gh.fileText(MILLWORK, 'main', FILE) ?? ''),
      first.publish.hash,
      'main keeps version one',
    )
  })

  it('finds a merge that the check did not see yet', async () => {
    const { id, add } = await note()
    await add('paragraph', 'Version one.')
    await publish(id)
    gh.merge(MILLWORK, 1)
    await add('paragraph', 'Version two.')
    const second = await publish(id)
    assert.equal(second.publish.state, 'open')
    assert.equal(second.prNumber, 2)
  })

  it('makes no commit when nothing changed, also with two spaces in the name of the writer', async () => {
    const { id, add } = await note()
    await add('paragraph', 'Text.')
    const writer = { ...ANA, name: 'Ana  Lima' }
    const first = await publish(id, writer)
    assert.equal((await publish(id, writer)).publish.hash, first.publish.hash)
  })

  it('makes no commit when nothing changed', async () => {
    const { id, add } = await note()
    await add('paragraph', 'Text.')
    const first = await publish(id)
    const puts = () => gh.calls.filter(c => c.startsWith('PUT ')).length
    assert.equal(puts(), 1)

    const again = await publish(id)
    assert.equal(puts(), 1)
    assert.deepEqual(again.publish, first.publish)

    gh.merge(MILLWORK, 1)
    const afterMerge = await publish(id)
    assert.equal(puts(), 1)
    assert.equal(afterMerge.publish.state, 'merged')
    assert.equal(gh.pulls.length, 1)
  })
})

describe('the guard: no write over a change in git', () => {
  async function mergedNote() {
    const n = await note()
    await n.add('paragraph', 'Version one.')
    await publish(n.id)
    gh.merge(MILLWORK, 1)
    await publisher.checkPulls()
    await n.add('paragraph', 'Version two.')
    return n
  }

  it('stops when the file on the base branch changed after the last publish, and goes on when git has it back', async () => {
    const { id } = await mergedNote()
    const mergedText = gh.fileText(MILLWORK, 'main', FILE) ?? ''
    const edited = mergedText.replace('Version one.', 'Fixed in git.')
    gh.setFile(MILLWORK, 'main', FILE, edited)

    const failed = await publish(id)
    assert.equal(failed.publish.state, 'failed')
    assert.match(failed.publish.error ?? '', /on main changed after the last publish/)
    assert.equal(gh.pulls.length, 1, 'no new pull request')
    assert.equal(gh.fileText(MILLWORK, 'main', FILE), edited, 'the change in git stays')
    assert.equal(failed.prNumber, 1, 'the last pull request stays known')
    assert.deepEqual(states(id).slice(-2), ['pending', 'failed'])

    gh.setFile(MILLWORK, 'main', FILE, mergedText)
    const done = await publish(id)
    assert.equal(done.publish.state, 'open')
    assert.equal(done.publish.error, null)
    assert.equal(gh.pulls.length, 2)
  })

  it('stops when the file is on the base branch already at the first publish', async () => {
    gh.setFile(MILLWORK, 'main', FILE, '<h1>Someone else</h1>\n')
    const { id, add } = await note()
    await add('paragraph', 'Text.')
    const failed = await publish(id)
    assert.equal(failed.publish.state, 'failed')
    assert.match(failed.publish.error ?? '', /is on main already, and Lumberyard did not write it/)
    assert.equal(gh.pulls.length, 0)
    assert.equal(gh.repos.get(MILLWORK)?.branches.size, 1, 'no branch')
  })

  it('stops when the file was removed from the base branch', async () => {
    const { id } = await mergedNote()
    gh.setFile(MILLWORK, 'main', FILE, null)
    const failed = await publish(id)
    assert.equal(failed.publish.state, 'failed')
    assert.match(failed.publish.error ?? '', /is not on main any more/)
    assert.equal(gh.pulls.length, 1)
  })

  it('stops when someone changed the file on the branch of the open pull request', async () => {
    const { id, add } = await note()
    await add('paragraph', 'Version one.')
    await publish(id)
    const head = pullOf(MILLWORK, 1).head
    const edited = (gh.fileText(MILLWORK, head, FILE) ?? '').replace('Version one.', 'Review fix.')
    gh.setFile(MILLWORK, head, FILE, edited)
    await add('paragraph', 'Version two.')

    const failed = await publish(id)
    assert.equal(failed.publish.state, 'failed')
    assert.match(
      failed.publish.error ?? '',
      new RegExp(`on the branch ${head} changed after the last publish`),
    )
    assert.equal(gh.fileText(MILLWORK, head, FILE), edited)
  })
})

describe('the state of the pull request', () => {
  it('goes to onError when GitHub fails, and the check of the other notes goes on', async () => {
    const [one, two] = [await note({ title: 'One' }), await note({ title: 'Two' })]
    for (const { id, add } of [one, two]) {
      await add('paragraph', 'Text.')
      const { prNumber } = await publish(id)
      Object.assign(pullOf(MILLWORK, prNumber ?? 0), { merged: true, state: 'closed' })
    }
    gh.failures.set(`GET /repos/${MILLWORK}/pulls/1`, 500)
    await publisher.checkPulls()
    assert.equal((await w.repos.document(one.id))?.publish.state, 'open')
    assert.equal((await w.repos.document(two.id))?.publish.state, 'merged')
    assert.equal(errors.length, 1)
  })

  it('is not checked with no GitHub token, or with no number of a pull request', async () => {
    const publish = { ...NO_PUBLISH, state: 'open' as const }
    const { id } = await note({ publish, prRepo: MILLWORK })
    await publisher.checkPulls()
    await makePublisher({ github: null }).checkPulls()
    assert.equal((await w.repos.document(id))?.publish.state, 'open')
    assert.deepEqual(errors, [])
  })

  it('is failed when the pull request is closed with no merge, and a new publish opens a new one', async () => {
    const { id, add } = await note()
    await add('paragraph', 'Text.')
    await publish(id)
    gh.close(MILLWORK, 1)
    await publisher.checkPulls([id])
    const closed = await w.repos.document(id)
    assert.equal(closed?.publish.state, 'failed')
    assert.match(closed?.publish.error ?? '', /pull\/1 was closed with no merge/)

    const again = await publish(id)
    assert.equal(again.publish.state, 'open')
    assert.equal(again.prNumber, 2)
  })

  it('checks only the notes with an open pull request', async () => {
    const { id, add } = await note()
    await add('paragraph', 'Text.')
    await publish(id)
    await publisher.checkPulls(['00000000-0000-4000-8000-000000000000'])
    assert.equal((await w.repos.document(id))?.publish.state, 'open', 'not in the list')
    const calls = gh.calls.length
    await publisher.checkPulls()
    assert.equal(gh.calls.length, calls + 1, 'one call for the one open pull request')
    assert.equal((await w.repos.document(id))?.publish.state, 'open')
  })

  it('does not change a publish that started after the pull request was open', async () => {
    const { id } = await note()
    const read = await w.repos.document(id)
    assert.ok(read)
    await w.repos.updatePublish(id, {
      publish: { state: 'pending', prUrl: null, key: null, hash: null, error: null },
      prRepo: MILLWORK,
      prNumber: 1,
      prBranch: 'kb/x',
      baseHash: null,
    })
    const copy = { ...read, prNumber: 1 }
    assert.equal(await w.repos.settlePull(copy, { ...NO_PUBLISH, state: 'merged' }, null), false)
    assert.equal((await w.repos.document(id))?.publish.state, 'pending')
  })
})

describe('a publish at the same time as another one', () => {
  /** The next read of a note gives this copy. */
  function readOnce(copy: KbDocument): void {
    const read = w.repos.document.bind(w.repos)
    w.repos.document = async () => {
      w.repos.document = read
      return copy
    }
  }

  /** A check of the pull requests that read its notes before, and ends now. */
  async function checkWith(notes: KbDocument[]): Promise<void> {
    const read = w.repos.documents.bind(w.repos)
    w.repos.documents = async () => notes
    await publisher.checkPulls()
    w.repos.documents = read
  }

  it('starts from the note of now, not from the copy that it read', async () => {
    const { id, add } = await note()
    await add('paragraph', 'Text.')
    const copy = await w.repos.document(id)
    assert.ok(copy)
    await publish(id)
    await add('paragraph', 'More text.')
    readOnce(copy)
    const done = await publish(id)
    assert.equal(done.publish.state, 'open')
    assert.equal(done.prNumber, 1)
    assert.equal(gh.pulls.length, 1, 'the note has one pull request')
    assert.match(gh.fileText(MILLWORK, done.prBranch ?? '', FILE) ?? '', /More text\./)
  })

  it('does not get the end of its old pull request', async () => {
    const { id, add } = await note()
    await add('paragraph', 'Text.')
    const first = await publish(id)
    gh.merge(MILLWORK, 1)
    await add('paragraph', 'More text.')
    assert.equal((await publish(id)).prNumber, 2)
    await checkWith([first])
    const now = await w.repos.document(id)
    assert.deepEqual([now?.publish.state, now?.prNumber], ['open', 2])
    gh.merge(MILLWORK, 2)
    await publisher.checkPulls()
    await add('paragraph', 'The end.')
    assert.equal((await publish(id)).publish.state, 'open', 'the next publish works')
  })

  it('does not get the hash of the page before its last change', async () => {
    const { id, add } = await note()
    await add('paragraph', 'Text.')
    const first = await publish(id)
    await add('paragraph', 'More text.')
    const second = await publish(id)
    assert.equal(second.prNumber, 1)
    gh.merge(MILLWORK, 1)
    await checkWith([first])
    await publisher.checkPulls()
    const now = await w.repos.document(id)
    assert.deepEqual([now?.publish.state, now?.baseHash], ['merged', second.publish.hash])
    await add('paragraph', 'The end.')
    assert.equal((await publish(id)).publish.state, 'open', 'the next publish works')
  })
})

describe('a publish that cannot start or fails', () => {
  it('goes to onError when the server cannot save the state', async () => {
    const { id, add } = await note()
    await add('paragraph', 'Text.')
    w.repos.updatePublish = () => Promise.reject(new Error('no database'))
    await publish(id)
    assert.deepEqual(errors.map(String), ['Error: no database'])
  })

  it('answers 503 with no GitHub token, 404 for no note, and 409 while a publish is in progress', async () => {
    const { id, add } = await note()
    await add('paragraph', 'Text.')
    const status = (error: unknown) => (error instanceof PublishError ? error.status : null)

    await assert.rejects(makePublisher({ github: null }).start(id, ANA), e => status(e) === 503)
    assert.equal(makePublisher({ github: null }).enabled, false)
    await assert.rejects(publisher.start(randomUUID(), ANA), e => status(e) === 404)

    await publisher.start(id, ANA)
    await assert.rejects(publisher.start(id, ANA), e => status(e) === 409)
    await publisher.settled()
    assert.equal(gh.pulls.length, 1)
  })

  it('fails a note with no text', async () => {
    const { id } = await note()
    const failed = await publish(id)
    assert.equal(failed.publish.state, 'failed')
    assert.equal(failed.publish.error, 'The note has no text.')
    assert.equal(gh.calls.length, 0)
  })

  it('fails when the project has no repo in the index', async () => {
    const { id, add } = await note({ project: 'nothing' })
    await add('paragraph', 'Text.')
    const failed = await publish(id)
    assert.equal(failed.publish.error, 'The index has no repo for the project nothing.')
  })

  it('fails with the GitHub error, with no token in it, and a new publish goes on', async () => {
    const { id, add } = await note()
    await add('paragraph', 'Text.')
    gh.failures.set(`POST /repos/${MILLWORK}/pulls`, 500)
    const failed = await publish(id)
    assert.equal(failed.publish.state, 'failed')
    assert.equal(failed.publish.error, `GitHub POST /repos/${MILLWORK}/pulls: 500 Fake failure`)
    assert.ok(!JSON.stringify(failed).includes(gh.token))
    assert.equal(errors.length, 1)

    gh.failures.clear()
    const done = await publish(id)
    assert.equal(done.publish.state, 'open')
  })

  it('fails when GitHub refuses the token', async () => {
    publisher = makePublisher({ github: new GitHub({ token: 'wrong', fetch: gh.fetch }) })
    const { id, add } = await note()
    await add('paragraph', 'Text.')
    const failed = await publish(id)
    assert.equal(failed.publish.error, `GitHub GET /repos/${MILLWORK}: 401 Bad credentials`)
    assert.ok(!JSON.stringify(failed).includes('wrong'))
  })
})
