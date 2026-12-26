// `/comments`: the threads of all the pages in a Lattice grid, with the state and text filters,
// the sort of a column, the live changes of the `kb` room, and the link to a thread.
import { module, test } from 'qunit'
import { pageRoom } from 'kb/lib/records'
import { setupApplicationTest } from 'ember-qunit'
import { currentURL, find, visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { GridHarness } from '@ember-lattice/test-support'
import { setupKb } from '../helpers/kb.ts'
import { appWidth, audit, boxOf, resetAppWidth } from '../helpers/workspace.ts'
import { OpenCommentsHarness } from '../harnesses/app.ts'
import { ANA, BEN, CODEGEN, OFFLINE } from '../../fake/fixtures.ts'

module('Acceptance | open comments', function (hooks) {
  setupApplicationTest(hooks)
  const kb = setupKb(hooks)

  /** Three threads: open on Codegen, resolved on Codegen, outdated on Offline (the newest). */
  function seed() {
    const open = kb.backend.seedThread({
      page: CODEGEN,
      anchor: { section: 'goals', exact: 'The generated files are committed.' },
      author: BEN,
      comments: [{ author: BEN, body: 'Do we commit them?' }],
    })
    const resolved = kb.backend.seedThread({
      page: CODEGEN,
      anchor: { section: 'summary', exact: 'the schemas, the enums and the validators' },
      author: ANA,
      comments: [{ author: ANA, body: 'All three?' }],
      state: 'resolved',
    })
    const outdated = kb.backend.seedThread({
      page: OFFLINE,
      anchor: { section: 'queue', exact: 'a sentence that the page lost' },
      author: ANA,
      comments: [{ author: ANA, body: 'Still true?' }],
    })
    return { open, resolved, outdated }
  }

  async function openList() {
    await visit('/ember-workbench/comments')
    return { list: new OpenCommentsHarness(ember()), grid: GridHarness.named(ember(), 'Comments') }
  }

  test('the grid shows the threads that are not resolved, the newest first', async function (assert) {
    const { open, outdated } = seed()
    const { list, grid } = await openList()
    await grid.rowCount.should.equal(2)
    await list.total.should.equal('2 threads')
    await list.threadIds.should.deep.equal([outdated, open])
    assert.strictEqual(await grid.cell(0, 'page').text(), 'Offline writes that always arrive')
    assert.strictEqual(await grid.cell(0, 'section').text(), 'The write queue')
    assert.strictEqual(await grid.cell(0, 'state').text(), 'Outdated')
    assert.strictEqual(await grid.cell(1, 'page').text(), 'Codegen from one contract')
    assert.strictEqual(await grid.cell(1, 'quote').text(), 'The generated files are committed.')
    assert.strictEqual(await grid.cell(1, 'author').text(), 'Ben Okafor')
    assert.strictEqual(await grid.cell(1, 'state').text(), 'Open')
  })

  test('the filters show a state, or the threads that have a text', async function () {
    const { resolved, outdated } = seed()
    const { list, grid } = await openList()
    await list.filterState('resolved')
    await list.threadIds.should.deep.equal([resolved])
    await list.filterState('all')
    await grid.rowCount.should.equal(3)
    await list.filterText('offline')
    await list.threadIds.should.deep.equal([outdated])
    await list.filterText('nothing like this')
    await list.isEmpty.should.equal(true)
    await list.emptyTitle.should.equal('No threads match “nothing like this”')
    await list.clearFilter()
    await grid.rowCount.should.equal(3)
  })

  test('with no thread, the list says how to start one, and no filter is there', async function (assert) {
    const { list } = await openList()
    await list.emptyTitle.should.equal('No comments yet')
    assert.strictEqual(find('[data-test-comments-query]'), null)
    for (const width of ['1440px', '390px']) {
      await appWidth(width)
      const icon = boxOf('[data-test-empty-icon]')
      const [title, text] = [boxOf('[data-test-empty-title]'), boxOf('[data-test-empty-text]')]
      assert.true(icon.right <= title.left && icon.right <= text.left, 'the icon is at the left')
      assert.true(icon.top < title.bottom && icon.bottom > text.top, 'it spans the two lines')
      assert.deepEqual(await audit(), [], width)
    }
    await resetAppWidth()
  })

  test('with resolved threads only, the list names its filter, and Clear the filter shows them', async function () {
    const { open, outdated } = seed()
    const ben = await kb.client(BEN)
    await ben.setState(open, 'resolved')
    await ben.setState(outdated, 'resolved')
    const { list, grid } = await openList()
    await list.emptyTitle.should.equal('No threads with the state Not resolved')
    await list.clearFilter()
    await grid.rowCount.should.equal(3)
  })

  test('a header sorts its column', async function () {
    const { open, outdated } = seed()
    const { list, grid } = await openList()
    await grid.header('Page').toggleSort()
    await grid.header('Page').sort.should.equal('ascending')
    await list.threadIds.should.deep.equal([open, outdated])
    await grid.header('Page').toggleSort()
    await list.threadIds.should.deep.equal([outdated, open])
  })

  test('the list is live: a thread that another user resolves goes', async function () {
    const { open, outdated } = seed()
    const ben = await kb.client(BEN)
    ben.subscribe(pageRoom(CODEGEN))
    const { list } = await openList()
    await list.threadIds.should.deep.equal([outdated, open])
    await ben.setState(open, 'resolved')
    await list.threadIds.should.deep.equal([outdated])
    await list.total.should.equal('1 thread')
  })

  test('the link of a row opens the thread in its page', async function (assert) {
    const { open, outdated } = seed()
    const { list } = await openList()
    await list.threadIds.should.deep.equal([outdated, open])
    await list.open(1)
    assert.strictEqual(currentURL(), `/ember-workbench/p/${CODEGEN}?thread=${open}`)
  })
})
