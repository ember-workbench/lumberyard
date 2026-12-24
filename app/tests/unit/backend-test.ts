// The fake server (fake/backend.ts), as the tests, the stories and the demo use it: who can use
// each HTTP route, and which writes it refuses.
import { module, test } from 'qunit'
import type { JsonObject, Resource } from '@dovetail-ts/protocol'
import { docRoom, kbRoom, pageRoom, uuid } from 'kb/lib/records'
import type { KbUser } from 'kb/services/session'
import { FakeBackend } from '../../fake/backend.ts'
import type { FakeBackendOptions } from '../../fake/backend.ts'
import { ANA, BEN, CAL, CODEGEN, OFFLINE, ONE_CONTRACT } from '../../fake/fixtures.ts'
import { Wire } from '../helpers/wire.ts'

const TEAM = '/api/orgs/ember-workbench'
const DAN: KbUser = { id: 'gh:104', login: 'dan', name: 'Dan Moss', avatarUrl: '' }
const USERS = [ANA, BEN, CAL, DAN]
/** Ana is an owner, Ben an editor, Cal a member, and Dan has no role. */
const ROLES: FakeBackendOptions = {
  users: USERS,
  owners: ['ana'],
  editors: ['ben'],
  members: ['cal'],
  teams: [
    { org: 'acme', name: 'Acme', roles: { ana: 'owner' } },
    { org: 'open', name: 'Open', roles: {}, public: true },
  ],
}

const ANCHOR = {
  section: 'summary',
  exact: 'the same contract',
  prefix: '',
  suffix: '',
  pageHash: `sha-${CODEGEN}-1`,
}

const ref = (type: string, id: string) => ({ data: { type, id } })
const upsert = (data: Resource) => ({ op: 'upsert' as const, document: { data } })
const attributesOf = (record: Resource | undefined) => record?.attributes ?? {}

module('Unit | the fake server', function (hooks) {
  const stops: (() => unknown)[] = []
  hooks.afterEach(async () => {
    for (const stop of stops.splice(0).reverse()) await stop()
  })

  function server(options: FakeBackendOptions = ROLES): FakeBackend {
    const backend = new FakeBackend(options)
    stops.push(() => backend.destroy())
    return backend
  }

  /** The status and the first error of a request, as `403 Only an editor can publish.`. */
  async function ask(
    backend: FakeBackend,
    request: string,
    me: KbUser | null = ANA,
    body?: unknown,
  ): Promise<string> {
    const [method = 'GET', path = ''] = request.split(' ')
    const init = body === undefined ? { method } : { method, body: JSON.stringify(body) }
    const response = await backend.fetch(path, init, me)
    if (response.status === 204) return '204'
    if (!response.headers.get('content-type')?.includes('json')) return `${response.status} html`
    const answer = (await response.json()) as { errors?: { detail: string }[] }
    return `${response.status} ${answer.errors?.[0]?.detail ?? 'ok'}`
  }

  /** `write(user, room, data)` gives `ok`, or the status and the error. */
  async function writer(backend: FakeBackend, user: KbUser) {
    const wire = await Wire.open(backend, user)
    stops.push(() => wire.close())
    return async (room: string, data: Resource): Promise<string> => {
      const answer = await wire.write(room, upsert(data))
      if (answer.type === 'reject') return `${answer.status} ${answer.errors[0]?.detail ?? ''}`
      return answer.type === 'ack' ? 'ok' : `${answer.code} ${answer.message}`
    }
  }

  const thread = (id: string, attributes: JsonObject = {}): Resource => ({
    type: 'comment-thread',
    id,
    attributes: { page: CODEGEN, anchor: ANCHOR, ...attributes },
  })
  const comment = (id: string, threadId: string, attributes: JsonObject): Resource => ({
    type: 'comment',
    id,
    attributes,
    relationships: { thread: ref('comment-thread', threadId) },
  })

  test('each route of a team is for the people that the contract names', async function (assert) {
    const backend = server()
    const note = backend.seedDocument({ title: 'Plan', owner: BEN })
    const signIn = '401 Sign in.'
    const cases: [string, string, string, string, string][] = [
      // The request, then the answer for Ana (owner), Cal (member), Dan (no role) and nobody.
      ['/index', '200 ok', '200 ok', '200 ok', '200 ok'],
      ['/flags', '200 ok', '200 ok', '200 ok', '200 ok'],
      ['/livery', '200 ok', '200 ok', '200 ok', '200 ok'],
      [`/pages/${CODEGEN}`, '200 html', '200 html', '200 html', '200 html'],
      ['/pages/no/page', '404 Not found.', '404 Not found.', '404 Not found.', '404 Not found.'],
      ['/threads', '200 ok', '200 ok', '403 Only the team reads them.', signIn],
      ['/documents', '200 ok', '200 ok', '403 Only the team reads them.', signIn],
      [`/documents/${note}`, '200 ok', '200 ok', '403 Only the team reads them.', signIn],
      [
        '/documents/none',
        '404 Not found.',
        '404 Not found.',
        '403 Only the team reads them.',
        signIn,
      ],
      [
        '/storage',
        '200 ok',
        '403 Only an owner can change the storage.',
        '403 Only an owner can change the storage.',
        signIn,
      ],
      [
        '/livery/logo',
        `404 The fake server has no route GET ${TEAM}/livery/logo.`,
        '403 Only an owner can change the livery.',
        '403 Only an owner can change the livery.',
        signIn,
      ],
    ]
    for (const [path, ...answers] of cases)
      for (const [i, me] of [ANA, CAL, DAN, null].entries())
        assert.strictEqual(
          await ask(backend, `GET ${TEAM}${path}`, me),
          answers[i],
          `${me?.login ?? 'nobody'} ${path}`,
        )
    assert.strictEqual(
      await ask(backend, `POST ${TEAM}/index`),
      `404 The fake server has no route POST ${TEAM}/index.`,
    )
    assert.strictEqual(
      await ask(backend, `POST ${TEAM}/livery`),
      `404 The fake server has no route POST ${TEAM}/livery.`,
    )
    assert.strictEqual(await ask(backend, `GET /api/orgs/%/index`), '404 Not found.')
  })

  test('another team has no pages, and a private one is not there for others', async function (assert) {
    const backend = server()
    assert.strictEqual(await ask(backend, 'GET /api/orgs/none/index'), '404 Not found.')
    assert.strictEqual(await ask(backend, 'GET /api/orgs/acme/index', BEN), '404 Not found.')
    for (const path of ['index', 'threads', 'documents', 'livery', 'flags'])
      assert.strictEqual(await ask(backend, `GET /api/orgs/acme/${path}`), '200 ok', path)
    assert.strictEqual(await ask(backend, 'GET /api/orgs/open/index', null), '200 ok')
    const index = await (await backend.fetch('/api/orgs/acme/index')).json()
    assert.strictEqual(index.name, 'Acme')
    assert.deepEqual(index.pages, [])
    assert.strictEqual(await ask(backend, `GET /api/orgs/acme/pages/${CODEGEN}`), '404 Not found.')
    const note = backend.seedDocument({ title: 'Plan', owner: ANA })
    assert.strictEqual(await ask(backend, `GET /api/orgs/acme/documents/${note}`), '404 Not found.')
    assert.strictEqual(
      await ask(backend, 'GET /api/orgs/acme/storage'),
      '403 Only an owner can change the storage.',
    )
    assert.strictEqual(
      await ask(backend, 'DELETE /api/orgs/acme/livery'),
      '403 Only an owner can change the livery.',
    )
    assert.strictEqual(
      await ask(backend, `POST /api/orgs/acme/documents/${note}/publish`),
      '404 Not found.',
      'a note of the configured team is not in another team',
    )
  })

  test('the routes with no team', async function (assert) {
    const backend = server({ ...ROLES, me: BEN })
    const me = await (await backend.fetch('/api/me')).json()
    assert.deepEqual(
      [me.data.id, me.meta.editor, me.meta.tenants.map((t: { org: string }) => t.org)],
      [BEN.id, true, ['ember-workbench']],
    )
    const cal = await (await backend.fetch('/api/me', {}, CAL)).json()
    assert.false(cal.meta.editor)
    for (const path of ['/api/me', '/api/token', '/dovetail/notifications'])
      assert.strictEqual(await ask(backend, `GET ${path}`, null), '401 Sign in.', path)
    assert.strictEqual(
      await ask(backend, 'POST /dovetail/notifications/read-all', null),
      '401 Sign in.',
    )
    assert.strictEqual(await ask(backend, 'POST /dovetail/notifications/read-all'), '200 ok')
    assert.strictEqual(await ask(backend, 'GET /dovetail/notifications?filter=unread'), '200 ok')
    assert.strictEqual(
      await ask(backend, 'POST /api/me'),
      '404 The fake server has no route POST /api/me.',
    )
    assert.strictEqual(await ask(backend, 'POST /auth/dev', null, { login: 'eve' }), '200 ok')
    assert.deepEqual(backend.me, { id: 'gh:dev-eve', login: 'eve', name: 'eve', avatarUrl: '' })
    assert.strictEqual(await ask(backend, 'POST /auth/dev', null, { login: 'ana' }), '200 ok')
    assert.strictEqual(backend.me, ANA)
    assert.strictEqual(await ask(backend, 'POST /auth/logout'), '204')
    assert.strictEqual(backend.me, null)
    backend.devLogin = false
    assert.strictEqual(await ask(backend, 'POST /auth/dev', null, {}), '404 Not found.')
  })

  test('the storage refuses what the server refuses', async function (assert) {
    const backend = server()
    const put = (body: unknown) => ask(backend, `PUT ${TEAM}/storage/database`, ANA, body)
    const patch = (body: unknown) => ask(backend, `PATCH ${TEAM}/storage`, ANA, body)
    assert.strictEqual(await patch({ record: 'x' }), '422 record is postgres or claude.')
    assert.strictEqual(
      await put({ provider: 'neon' }),
      '422 The Neon and Supabase logins come later. Give a URL.',
    )
    assert.strictEqual(await put({}), '422 provider is url or hosted.')
    assert.strictEqual(await put({ provider: 'url' }), '422 The URL is not a Postgres URL.')
    assert.strictEqual(await ask(backend, `DELETE ${TEAM}/storage`), '405 Not allowed.')
    const bad = await backend.fetch(`${TEAM}/storage`, { method: 'PATCH', body: '{' })
    assert.strictEqual(bad.status, 422, 'a body that is not JSON')
    backend.storage = { ...backend.storage, fixedRecord: true, databases: false }
    assert.strictEqual(
      await patch({ record: 'claude' }),
      '409 KB_RECORD sets the record setting of this deploy.',
    )
    assert.strictEqual(
      await put({ provider: 'hosted' }),
      '503 Set KB_DATABASE_KEY to link a team database.',
    )
  })

  test('an owner and an editor publish a note, one time', async function (assert) {
    const backend = server()
    const note = backend.seedDocument({ title: 'Plan', owner: ANA })
    const path = `POST ${TEAM}/documents/${note}/publish`
    assert.strictEqual(await ask(backend, path, null), '401 Sign in.')
    assert.strictEqual(await ask(backend, path, CAL), '403 Only an editor can publish.')
    assert.strictEqual(
      await ask(backend, `POST ${TEAM}/documents/none/publish`, BEN),
      '404 Not found.',
    )
    backend.publishBlocked = 'No token.'
    assert.strictEqual(await ask(backend, path, BEN), '503 No token.')
    backend.publishBlocked = null
    assert.strictEqual(await ask(backend, path, ANA), '202 ok', 'an owner that is not an editor')
    assert.strictEqual(await ask(backend, path, BEN), '409 A publish of this note is in progress.')
    assert.deepEqual(backend.publishes, [note])
    backend.finishPublish(note, 'failed')
    assert.deepEqual(attributesOf(backend.get('document', note))['publish'], {
      state: 'failed',
      prUrl: null,
      key: 'notes/2026-12-06-note',
      hash: null,
      error: 'The pull request could not be made.',
    })
    assert.throws(() => backend.finishPublish('none', 'open'), /No note none/)
  })

  test('a thread: the checks of its anchor, and the change of its state', async function (assert) {
    const backend = server()
    const ben = await writer(backend, BEN)
    const room = pageRoom(CODEGEN)
    const anchor = (part: JsonObject) => thread(uuid(), { anchor: { ...ANCHOR, ...part } })
    const section = '422 The section is the id of a section of the page, or null.'
    const context = '422 The prefix and the suffix have at most 32 characters.'
    const cases: [string, string, Resource][] = [
      ['422 A thread goes to the room of its page.', kbRoom(), thread(uuid())],
      ['422 The page of a thread is the page of its room.', pageRoom(OFFLINE), thread(uuid())],
      ['422 A thread needs its anchor.', room, thread(uuid(), { anchor: null })],
      ['422 A thread needs its anchor.', room, thread(uuid(), { anchor: [] })],
      [section, room, anchor({ section: '' })],
      [section, room, anchor({ section: 7 })],
      [section, room, anchor({ section: 's'.repeat(257) })],
      ['422 The exact text has 1 to 1000 characters.', room, anchor({ exact: '' })],
      ['422 The exact text has 1 to 1000 characters.', room, anchor({ exact: 'e'.repeat(1001) })],
      [context, room, anchor({ prefix: 'p'.repeat(33) })],
      [context, room, anchor({ suffix: 7 })],
      ['422 The pageHash is the sha256 of the page.', room, anchor({ pageHash: 'h'.repeat(129) })],
      [
        '422 No page no/page in the index.',
        pageRoom('no/page'),
        thread(uuid(), { page: 'no/page' }),
      ],
      ['ok', room, anchor({ section: null })],
    ]
    for (const [answer, to, data] of cases) assert.strictEqual(await ben(to, data), answer)

    const id = uuid()
    const state = () => attributesOf(backend.get('comment-thread', id))
    assert.strictEqual(await ben(room, thread(id)), 'ok')
    assert.strictEqual(state()['state'], 'open')
    assert.strictEqual(await ben(room, thread(id, { state: 'x' })), '422 The state is not known.')
    assert.strictEqual(
      await ben(pageRoom(OFFLINE), thread(id, { state: 'resolved' })),
      '422 The thread is on another page.',
    )
    assert.strictEqual(await ben(room, thread(id, { state: 'outdated' })), 'ok')
    assert.strictEqual(state()['state'], 'open', 'only the server sets outdated')
    assert.strictEqual(await ben(room, thread(id, { state: 'resolved' })), 'ok')
    assert.strictEqual(state()['state'], 'resolved')
    assert.ok(state()['resolvedAt'])
    assert.strictEqual(await ben(room, thread(id, { state: 'open' })), 'ok')
    assert.deepEqual([state()['state'], state()['resolvedAt']], ['open', null])

    const old = uuid()
    const gone = { ...ANCHOR, exact: 'not in the page', pageHash: 'old' }
    assert.strictEqual(await ben(room, thread(old, { anchor: gone })), 'ok')
    assert.strictEqual(attributesOf(backend.get('comment-thread', old))['state'], 'outdated')
    await ben(room, thread(old, { state: 'resolved' }))
    await ben(room, thread(old, { state: 'open' }))
    assert.strictEqual(
      attributesOf(backend.get('comment-thread', old))['state'],
      'outdated',
      'a reopen of a thread whose text is gone',
    )
  })

  test('a comment: its length, its author, and who gets a notification', async function (assert) {
    const backend = server()
    const [ana, ben] = [await writer(backend, ANA), await writer(backend, BEN)]
    const room = pageRoom(ONE_CONTRACT)
    const id = backend.seedThread({
      page: ONE_CONTRACT,
      anchor: { section: 'decision', exact: 'We keep one contract in the repo.' },
      author: BEN,
      comments: [],
    })
    const [first, second] = [uuid(), uuid()]
    const length = '422 A comment has 1 to 10000 characters.'
    assert.strictEqual(
      await ben(room, comment(first, 'none', { body: 'x' })),
      '422 The thread of the comment is not there.',
    )
    assert.strictEqual(
      await ben(pageRoom(CODEGEN), comment(first, id, { body: 'x' })),
      '422 The thread is on another page.',
    )
    for (const body of [' ', 7, 'x'.repeat(10001), '🎉'.repeat(10001)])
      assert.strictEqual(await ben(room, comment(first, id, { body })), length)
    assert.strictEqual(await ben(room, comment(first, id, { body: '🎉'.repeat(10000) })), 'ok')
    assert.strictEqual(await ana(room, comment(second, id, { body: 'Yes.' })), 'ok')
    assert.strictEqual(
      await ana(room, comment(first, id, { body: 'No.' })),
      '403 Only the author can change a comment.',
    )
    assert.strictEqual(await ben(room, comment(first, id, { body: '' })), length)
    assert.strictEqual(await ben(room, comment(first, id, { body: 'Which?' })), 'ok')
    assert.ok(attributesOf(backend.get('comment', first))['editedAt'])
    assert.strictEqual(await ben(room, comment(first, id, { deleted: true })), 'ok')
    assert.strictEqual(attributesOf(backend.get('comment', first))['body'], '')
    assert.strictEqual(
      await ben(room, comment(first, id, { body: 'Back' })),
      '422 The comment is deleted.',
    )

    const inbox = async (user: KbUser) =>
      (
        await backend.live.server.notifications.list(user.id, { filter: 'all', limit: 20 })
      ).data.map(item => [item.attributes?.['verb'], item.attributes?.['excerpt']])
    // Ana owns the page: she gets the first comment, cut at a whole character. Ben gets the reply.
    assert.deepEqual(await inbox(ANA), [['commented', `${'🎉'.repeat(139)}…`]])
    assert.deepEqual(await inbox(BEN), [['replied', 'Yes.']])
  })

  test('a note: its room, its title and its status', async function (assert) {
    const backend = server()
    const ben = await writer(backend, BEN)
    const id = uuid()
    const note = (attributes: JsonObject): Resource => ({ type: 'document', id, attributes })
    const good = { title: 'Plan', status: 'draft' }
    const title = '422 A title has 1 to 200 characters.'
    assert.strictEqual(await ben(kbRoom(), note(good)), '422 A note goes to its own room.')
    for (const bad of [' ', 7, 't'.repeat(201), '🎉'.repeat(201)])
      assert.strictEqual(await ben(docRoom(id), note({ ...good, title: bad })), title)
    assert.strictEqual(
      await ben(docRoom(id), note({ ...good, status: 'x' })),
      '422 The status is not known.',
    )
    assert.strictEqual(await ben(docRoom(id), note({ ...good, title: '🎉'.repeat(200) })), 'ok')
    const made = attributesOf(backend.get('document', id))
    assert.deepEqual([made['project'], made['group'], made['parent']], ['workbench', '', null])
    const ana = await writer(backend, ANA)
    const more = { title: 'B', status: 'current', project: 'p', group: 'g', parent: CODEGEN }
    assert.strictEqual(await ana(docRoom(id), note(more)), 'ok')
    const changed = backend.get('document', id)
    assert.deepEqual(
      { ...attributesOf(changed), updatedAt: '' },
      { ...made, ...more, updatedAt: '' },
    )
    assert.deepEqual(changed?.relationships?.['owner'], ref('user', BEN.id), 'the owner stays')
  })

  test('a comment event tells the owner and the writers before it', async function (assert) {
    const backend = server()
    const [ana, ben] = [await writer(backend, ANA), await writer(backend, BEN)]
    const id = backend.seedDocument({ title: 'Plan', owner: ANA })
    const event = (attributes: JsonObject): Resource => ({
      type: 'comment-event',
      id: uuid(),
      attributes: { document: id, kind: 'commented', ...attributes },
    })
    const none = docRoom('none')
    assert.strictEqual(
      await ben(docRoom(id), event({ document: 'none' })),
      '422 A comment event goes to the room of its note.',
    )
    assert.strictEqual(
      await ben(docRoom(id), event({ kind: 'x' })),
      '422 The kind of the event is not known.',
    )
    assert.strictEqual(await ben(none, event({ document: 'none' })), '422 The note is not there.')
    assert.strictEqual(await ben(docRoom(id), event({})), 'ok')
    assert.strictEqual(await ana(docRoom(id), event({ kind: 'replied' })), 'ok')
    const count = (user: KbUser) => backend.live.server.notifications.unreadCount(user.id)
    assert.deepEqual([await count(ANA), await count(BEN), await count(CAL)], [1, 1, 0])
  })

  test('a write with no known record, a delete, and a room that the user cannot use', async function (assert) {
    const backend = server()
    const ben = await writer(backend, BEN)
    assert.strictEqual(
      await ben(kbRoom(), { type: 'user', id: 'x' }),
      '422 The knowledge base has no record type user.',
    )
    const wire = await Wire.open(backend, BEN)
    stops.push(() => wire.close())
    const removed = await wire.write(kbRoom(), { op: 'delete', ref: { type: 'comment', id: 'x' } })
    const list = await wire.write(kbRoom(), { op: 'upsert', document: { data: [] } })
    assert.deepEqual(
      [removed, list].map(a => (a.type === 'reject' ? a.errors[0]?.detail : 'ok')),
      ['The knowledge base keeps each record: change it.', 'A write has one record.'],
    )
  })
})
