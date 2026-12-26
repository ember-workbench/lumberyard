// The two empty messages of the notes in the workspace: no note yet, with New note, and no match,
// with Clear the filter.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { currentURL, find, findAll, visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { setupKb } from '../helpers/kb.ts'
import { appWidth, audit, resetAppWidth } from '../helpers/workspace.ts'
import { NotesListHarness } from '../harnesses/notes.ts'
import { ANA } from '../../fake/fixtures.ts'

const V2 = { 'kb.viewer-v2': true }

module('Acceptance | notes, empty', function (hooks) {
  setupApplicationTest(hooks)

  module('an editor', function (hooks) {
    const kb = setupKb(hooks, { flags: V2 })

    test('with no note, the list says so and offers New note, and no filter is there', async function (assert) {
      await visit('/ember-workbench/notes')
      const list = new NotesListHarness(ember())
      await list.emptyTitle.should.equal('No notes yet')
      await list.hasFilters.should.equal(false)
      assert.strictEqual(
        find('[data-test-empty-text]')?.textContent,
        'Write one with the others, then publish it to git as a page.',
      )
      const buttons = findAll('.kb-main .kb-button-link').filter(b => b.getClientRects().length)
      assert.strictEqual(buttons.length, 1, 'one New note in the window')
      assert.deepEqual(await audit(), [])
      await list.writeFirst()
      assert.strictEqual(currentURL(), '/ember-workbench/notes/new')
    })

    test('with no match, the list names the filter, and Clear the filter shows the notes', async function (assert) {
      const id = kb.backend.seedDocument({ title: 'Release checklist', owner: ANA })
      await visit('/ember-workbench/notes')
      const list = new NotesListHarness(ember())
      await list.noteIds.should.deep.equal([id])
      await list.filterText('ledger')
      await list.emptyTitle.should.equal('No notes match “ledger”')
      assert.strictEqual(find('[data-test-notes-first]'), null, 'New note is not the answer')
      assert.deepEqual(await audit(), [])
      await list.filterStatus('current')
      await list.emptyTitle.should.equal('No notes match “ledger” with the status Current')
      await list.filterText('')
      await list.emptyTitle.should.equal('No notes with the status Current')
      await list.showBoard()
      await list.emptyTitle.should.equal('No notes with the status Current')
      await appWidth('390px')
      for (const control of findAll('.kb-page input, .kb-page select, .kb-page button'))
        assert.true(
          (control as HTMLElement).offsetHeight >= 44,
          `${control.outerHTML.slice(0, 60)}`,
        )
      await resetAppWidth()
      await list.clearFilter()
      await list.noteIds.should.deep.equal([id])
      await list.emptyTitle.should.equal('')
    })
  })

  module('a member', function (hooks) {
    setupKb(hooks, { flags: V2, editors: [], members: ['ana'] })

    test('a person who cannot write gets no New note', async function (assert) {
      await visit('/ember-workbench/notes')
      await new NotesListHarness(ember()).emptyTitle.should.equal('No notes yet')
      assert.strictEqual(find('[data-test-notes-first]'), null)
    })
  })
})
