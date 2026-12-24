// What the notes show while they load, and when a load or a save does not go through.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { find, visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { BoardHarness } from '@ember-lattice/test-support'
import type NotesService from 'kb/services/notes'
import { eventually, setupKb } from '../helpers/kb.ts'
import type { FakeBackend } from '../../fake/backend.ts'
import { NoteHarness, NotesListHarness } from '../harnesses/notes.ts'
import { ANA } from '../../fake/fixtures.ts'

/** The text of an element, with one space for each run of white space, or ''. */
const textOf = (selector: string) => (find(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim()

const shows = (selector: string) =>
  eventually(
    () => textOf(selector),
    text => text !== '',
  )

/** The next requests to a path with this end wait for the answer that the test gives. */
function hold(backend: FakeBackend, end: string): (answer?: Response) => void {
  const { promise, resolve } = Promise.withResolvers<Response | undefined>()
  const fetch = backend.fetch.bind(backend)
  backend.fetch = async (path, init) =>
    (path.endsWith(end) ? await promise : undefined) ?? fetch(path, init)
  return answer => resolve(answer)
}

const refused = () =>
  Response.json({ errors: [{ detail: 'The server is busy.' }] }, { status: 503 })

module('Acceptance | notes, errors', function (hooks) {
  setupApplicationTest(hooks)
  const kb = setupKb(hooks)

  test('the list says that it loads, then why it did not', async function (assert) {
    const answer = hold(kb.backend, '/documents')
    await visit('/ember-workbench/notes')
    assert.strictEqual(textOf('[data-test-notes-loading]'), 'Loading the notes…')
    answer(refused())
    assert.strictEqual(
      await shows('[data-test-notes-error]'),
      'The notes did not load: The server is busy.',
    )
  })

  test('the list with no note says so', async function () {
    await visit('/ember-workbench/notes')
    await new NotesListHarness(ember()).isEmpty.should.equal(true)
  })

  test('a move on the board that does not save shows the error, and the card stays', async function (assert) {
    const id = kb.backend.seedDocument({ title: 'Release checklist', owner: ANA })
    await visit('/ember-workbench/notes')
    const list = new NotesListHarness(ember())
    await list.showBoard()
    const board = BoardHarness.named(ember(), 'Notes by status')
    await board.cardsIn('draft').should.deep.equal([id])
    const notes = this.owner.lookup('service:notes') as NotesService
    notes.save = () => Promise.reject(new Error('The queue is full.'))
    await board.drag(id, 'current', 0)
    assert.strictEqual(
      await shows('[data-test-notes-move-error]'),
      'The move did not save: The queue is full.',
    )
    await board.cardsIn('draft').should.deep.equal([id])
  })

  test('a note says that it loads, then why it did not', async function (assert) {
    const answer = hold(kb.backend, '/documents/n1')
    await visit('/ember-workbench/notes/n1')
    assert.strictEqual(textOf('[data-test-note-loading]'), 'Loading the note…')
    answer(refused())
    assert.strictEqual(
      await shows('[data-test-note-error]'),
      'The note did not load: The server is busy.',
    )
  })

  test('details that do not save keep the form, with the error', async function (assert) {
    const id = kb.backend.seedDocument({ title: 'Release checklist', owner: ANA })
    await visit(`/ember-workbench/notes/${id}`)
    const note = new NoteHarness(ember())
    const details = await note.editDetails()
    const notes = this.owner.lookup('service:notes') as NotesService
    notes.save = () => Promise.reject(new Error('The queue is full.'))
    await details.title('The release checklist')
    await details.submit()
    assert.strictEqual(await shows('[data-test-note-save-error]'), 'The queue is full.')
    assert.ok(find('[data-test-note-details]'), 'the form stays')
    await note.title.should.equal('Release checklist')
  })
})
