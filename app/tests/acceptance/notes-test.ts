// The notes: the list (grid and board), a new note, the details, two people who write one note at
// the same time, and the comment threads of its text with their comment events.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { currentURL, findAll, visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import type { Resource } from '@dovetail-ts/protocol'
import { BoardHarness, GridHarness } from '@ember-lattice/test-support'
import { eventually, setupKb } from '../helpers/kb.ts'
import { appWidth, boxOf, resetAppWidth } from '../helpers/workspace.ts'
import { selectInEditor } from '../helpers/editor.ts'
import { NewNoteHarness, NoteHarness, NotesListHarness } from '../harnesses/notes.ts'
import { ANA, BEN, CODEGEN } from '../../fake/fixtures.ts'

const attribute = (record: Resource | undefined, name: string) => record?.attributes?.[name]

function relation(record: Resource | undefined, name: string): string | null {
  const data = record?.relationships?.[name]?.data
  return data && !Array.isArray(data) ? data.id : null
}

module('Acceptance | notes', function (hooks) {
  setupApplicationTest(hooks)
  const kb = setupKb(hooks)

  test('the grid shows the notes, the last changed first, with the filters', async function (assert) {
    const checklist = kb.backend.seedDocument({
      title: 'Release checklist',
      owner: ANA,
      project: 'millwork',
    })
    const questions = kb.backend.seedDocument({
      title: 'Sync questions',
      owner: BEN,
      project: 'dovetail',
      status: 'in-review',
    })
    await visit('/ember-workbench/notes')
    const list = new NotesListHarness(ember())
    const grid = GridHarness.named(ember(), 'Notes')
    await grid.rowCount.should.equal(2)
    await list.total.should.equal('2 notes')
    await list.noteIds.should.deep.equal([questions, checklist])
    assert.strictEqual(await grid.cell(0, 'title').text(), 'Sync questions')
    assert.strictEqual(await grid.cell(0, 'project').text(), 'Dovetail')
    assert.strictEqual(await grid.cell(0, 'status').text(), 'In review')
    assert.strictEqual(await grid.cell(0, 'owner').text(), 'Ben Okafor')
    assert.strictEqual(await grid.cell(0, 'publish').text(), 'Not published')

    await list.filterStatus('draft')
    await list.noteIds.should.deep.equal([checklist])
    await list.filterStatus('all')
    await list.filterText('sync')
    await list.noteIds.should.deep.equal([questions])
    await list.filterText('nothing like this')
    await list.isEmpty.should.equal(true)

    await list.filterText('')
    await list.open(1)
    assert.strictEqual(currentURL(), `/ember-workbench/notes/${checklist}`)
  })

  test('on a phone, the grid has the title and the status in the window, the last changed first', async function (assert) {
    const first = kb.backend.seedDocument({ title: 'Release checklist', owner: ANA })
    const last = kb.backend.seedDocument({ title: 'Sync questions', owner: BEN })
    await visit('/ember-workbench/notes')
    await appWidth('390px')
    const list = new NotesListHarness(ember())
    await list.noteIds.should.deep.equal([last, first])
    const box = boxOf('.kb-grid-box')
    const cells = findAll('.kb-grid-box [role="columnheader"], .kb-grid-box [role="gridcell"]')
    assert.deepEqual(
      findAll('.kb-grid-box [role="columnheader"]').map(h => h.textContent?.trim()),
      ['Title', 'Status'],
    )
    for (const cell of cells) assert.true(boxOf(cell).right <= box.right + 1, 'the cell is whole')
    // The box of a link has all its text, also the part that the cell cuts.
    for (const link of findAll('[data-test-notes-open]')) {
      const cell = boxOf(link.closest('[role="gridcell"]'))
      assert.true(boxOf(link).right <= cell.right, `${link.textContent?.trim()} is whole`)
    }
    await resetAppWidth()
  })

  test('the board shows the notes by status, and a move changes the status', async function (assert) {
    const checklist = kb.backend.seedDocument({ title: 'Release checklist', owner: ANA })
    const questions = kb.backend.seedDocument({
      title: 'Sync questions',
      owner: BEN,
      status: 'in-review',
    })
    await visit('/ember-workbench/notes')
    const list = new NotesListHarness(ember())
    await list.showBoard()
    const board = BoardHarness.named(ember(), 'Notes by status')
    await board.lanes.should.deep.equal(['draft', 'in-review', 'current', 'superseded'])
    await board.cardsIn('draft').should.deep.equal([checklist])
    await board.cardsIn('in-review').should.deep.equal([questions])

    await board.drag(checklist, 'current', 0)
    await board.cardsIn('current').should.deep.equal([checklist])
    const saved = await eventually(
      () => attribute(kb.backend.get('document', checklist), 'status'),
      status => status === 'current',
    )
    assert.strictEqual(saved, 'current', 'the server has the new status')
  })

  test('a new note: the form checks the title, then the note opens', async function (assert) {
    await visit('/ember-workbench/notes/new')
    const form = new NewNoteHarness(ember())
    await form.submit()
    const errors = await form.errors()
    assert.true(errors.length > 0, 'a note needs a title')
    assert.strictEqual(currentURL(), '/ember-workbench/notes/new')

    await form.title('Release checklist')
    await form.project('Millwork')
    await form.group('Codegen')
    await form.parent('Codegen from one contract')
    await form.submit()

    const note = new NoteHarness(ember())
    await note.title.should.equal('Release checklist')
    const id = currentURL().replace('/ember-workbench/notes/', '')
    assert.notStrictEqual(id, 'new')
    await note.where.should.equal('Millwork · Codegen · under Codegen from one contract')
    await note.status.should.equal('Draft')
    await note.owner.should.equal('Ana Lima')
    await note.publishState.should.equal('Not published')

    const record = await eventually(
      () => kb.backend.get('document', id),
      found => found !== undefined,
    )
    assert.deepEqual(
      ['title', 'kind', 'project', 'group', 'parent', 'status'].map(name =>
        attribute(record, name),
      ),
      ['Release checklist', 'note', 'millwork', 'codegen', CODEGEN, 'draft'],
      'the server has the note',
    )
    assert.false(
      kb.backend.requests.includes(`GET /api/orgs/ember-workbench/documents/${id}`),
      'the note is in the store: no GET that can only get a 404 before the write arrives',
    )

    await visit('/ember-workbench/notes')
    await new NotesListHarness(ember()).titles.should.deep.equal(['Release checklist'])
  })

  test('the details of a note change: the title and the status', async function (assert) {
    const id = kb.backend.seedDocument({ title: 'Release checklist', owner: BEN })
    await visit(`/ember-workbench/notes/${id}`)
    const note = new NoteHarness(ember())
    await note.owner.should.equal('Ben Okafor')
    const details = await note.editDetails()
    await details.title('The release checklist')
    await details.status('Current')
    await details.submit()
    await note.title.should.equal('The release checklist')
    await note.status.should.equal('Current')
    const record = await eventually(
      () => kb.backend.get('document', id),
      found => attribute(found, 'title') === 'The release checklist',
    )
    assert.strictEqual(attribute(record, 'status'), 'current')
    assert.strictEqual(relation(record, 'owner'), BEN.id, 'the owner stays')
    await note.owner.should.equal('Ben Okafor')
  })

  test('a note that the server does not have', async function () {
    await visit('/ember-workbench/notes/no-such-note')
    await new NoteHarness(ember()).isMissing.should.equal(true)
  })

  test('two people write the note at the same time', async function (assert) {
    const id = kb.backend.seedDocument({ title: 'Sync questions', owner: ANA })
    const ben = await kb.client(BEN)
    const benNote = await ben.note(id)
    await visit(`/ember-workbench/notes/${id}`)
    const note = new NoteHarness(ember())
    await note.title.should.equal('Sync questions')
    await note.people.should.include('Ben Okafor')

    await note.editor.type('Ana writes the first line.')
    const text = await eventually(
      () => benNote.text(),
      seen => seen.includes('Ana writes the first line.'),
    )
    assert.strictEqual(text, 'Ana writes the first line.', 'Ben has the text of Ana')

    benNote.type(' Ben adds to it.')
    await note.editor.content.should.equal('Ana writes the first line. Ben adds to it.')

    benNote.presence.typing()
    await note.typing.should.equal('Ben Okafor is typing')
  })

  test('a thread on the text of a note, with a comment event for each step', async function (assert) {
    const id = kb.backend.seedDocument({ title: 'Sync questions', owner: BEN })
    const ben = await kb.client(BEN)
    const benNote = await ben.note(id)
    benNote.type('The queue keeps each write until the server has it.')
    await visit(`/ember-workbench/notes/${id}`)
    const note = new NoteHarness(ember())
    await note.editor.content.should.equal('The queue keeps each write until the server has it.')

    // With no selection, the panel asks for one.
    await note.comment('Which queue?')
    await note.threadsError.should.equal('Select text in the note first.')

    await selectInEditor('each write')
    await note.comment('Which queue?')
    await note.threadCount.should.equal('1 open thread')
    await note.threads.comments.should.deep.equal(['Which queue?'])
    await note.threads.authors.should.deep.equal(['Ana Lima'])

    // The server gets a comment event, and tells Ben (the owner).
    const events = await eventually(
      () => kb.backend.all('comment-event'),
      list => list.length === 1,
    )
    assert.deepEqual(
      [attribute(events[0], 'document'), attribute(events[0], 'kind')],
      [id, 'commented'],
      'the comment event of the thread',
    )
    const benUnread = await eventually(
      () => kb.backend.live.server.notifications.unreadCount(BEN.id),
      n => n === 1,
    )
    assert.strictEqual(benUnread, 1, 'the owner has a notification')

    // Ben has the thread in his editor, and replies.
    const threads = await eventually(
      () => benNote.threads(),
      list => list.length === 1,
    )
    const thread = threads[0]
    assert.strictEqual(thread?.comments[0]?.body, 'Which queue?')
    assert.strictEqual(attribute(events[0], 'threadId'), thread?.id, 'the event names the thread')
    await benNote.reply(thread?.id ?? '', 'The write queue.')
    await note.threads.comments.should.deep.equal(['Which queue?', 'The write queue.'])
    await note.threads.authors.should.deep.equal(['Ana Lima', 'Ben Okafor'])
    const anaUnread = await eventually(
      () => kb.backend.live.server.notifications.unreadCount(ANA.id),
      n => n === 1,
    )
    assert.strictEqual(anaUnread, 1, 'Ana (an earlier author) has the reply')

    // Ana resolves it; Ben sees it resolved.
    await note.threads.resolve()
    await note.threads.state.should.equal('resolved')
    await note.threadCount.should.equal('0 open threads')
    const kinds = await eventually(
      () => kb.backend.all('comment-event').map(event => attribute(event, 'kind')),
      list => list.length === 3,
    )
    assert.deepEqual(kinds, ['commented', 'replied', 'resolved'])
    const resolved = await eventually(
      () => benNote.threads()[0]?.resolved,
      done => done === true,
    )
    assert.true(resolved, 'Ben sees the thread resolved')

    await note.threads.reopen()
    await note.threads.state.should.equal('open')
  })
})
