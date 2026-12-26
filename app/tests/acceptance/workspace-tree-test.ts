// The page tree in the sidebar of the workspace (PRD FR-3, FR-4, FR-8): sticky project and group
// headers that do not cover a focused row, the active page, a disclosure for each project, and a
// home page with no tree of its own.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { currentURL, find, findAll, visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { setupKb } from '../helpers/kb.ts'
import { PageTreeHarness } from '../harnesses/home.ts'
import { PageViewHarness } from '../harnesses/page.ts'
import { CODEGEN, ONE_CONTRACT, fixtureIndex } from '../../fake/fixtures.ts'
import type { KbIndex } from 'kb/lib/kb-index'

const box = (element: Element | null) => {
  if (!element) throw new Error('No element.')
  return element.getBoundingClientRect()
}

/** The fixture index with the ADR in a second group of Millwork. */
function twoGroups(): KbIndex {
  const index = fixtureIndex()
  const [millwork] = index.projects
  const adr = index.pages.find(page => page.id === ONE_CONTRACT)
  if (!millwork || !adr) throw new Error('The fixture has no ADR.')
  adr.parent = null
  const codegen = millwork.groups[0]
  if (codegen) codegen.pages = [CODEGEN]
  millwork.groups.push({ id: 'rules', title: 'Rules', summary: '', pages: [ONE_CONTRACT] })
  return index
}

module('Acceptance | workspace tree', function (hooks) {
  setupApplicationTest(hooks)
  setupKb(hooks, () => ({ index: twoGroups() }))

  test('the active page has aria-current="page" and is in view (FR-4)', async function (assert) {
    await visit(`/ember-workbench/p/${CODEGEN}`)
    const tree = new PageTreeHarness(ember())
    await tree.active.should.equal('Codegen from one contract')
    const row = box(find('[data-test-tree-link][aria-current="page"]'))
    const pane = box(find('.kb-side-body'))
    assert.true(row.top >= pane.top && row.bottom <= pane.bottom, 'the row is in view')
  })

  test('a page of the tree opens in the page view', async function (assert) {
    await visit('/ember-workbench')
    await new PageTreeHarness(ember()).open('One contract for the client and the server')
    const view = new PageViewHarness(ember())
    await view.title.should.equal('One contract for the client and the server')
    assert.strictEqual(currentURL(), `/ember-workbench/p/${ONE_CONTRACT}`)
  })

  test('the disclosure button of a project hides its pages (FR-4)', async function () {
    await visit('/ember-workbench')
    const tree = new PageTreeHarness(ember())
    await tree.expanded('millwork').should.equal('true')
    await tree.toggle('millwork')
    await tree.expanded('millwork').should.equal('false')
    await tree.shows('Codegen from one contract').should.equal(false)
    await tree.shows('Offline writes that always arrive').should.equal(true)
    await tree.toggle('millwork')
    await tree.shows('Codegen from one contract').should.equal(true)
  })

  test('a project with one group shows no title of the group, and one with more shows each', async function () {
    await visit('/ember-workbench')
    const tree = new PageTreeHarness(ember())
    await tree.projects.should.deep.equal(['Millwork', 'Dovetail'])
    await tree.groups.should.deep.equal(['Codegen', 'Rules'])
  })

  test('the project and group headers are sticky, and do not cover a focused row (FR-3)', async function (assert) {
    await visit('/ember-workbench')
    const pane = find('.kb-side-body') as HTMLElement
    pane.style.height = '110px'
    pane.style.flex = 'none'
    pane.scrollTop = pane.scrollHeight
    assert.strictEqual(
      getComputedStyle(find('.kb-tree-project-name') as Element).position,
      'sticky',
    )
    assert.strictEqual(getComputedStyle(find('.kb-tree-group-title') as Element).position, 'sticky')
    // Shift+Tab from below comes back to the first page of Millwork: the browser scrolls it up.
    const link = findAll('[data-test-tree-link]')[0] as HTMLElement
    link.focus()
    const row = box(link)
    const group = box(findAll('.kb-tree-group-title')[0] ?? null)
    assert.true(
      row.top >= group.bottom - 1,
      `the row (${row.top}) is under the headers (${group.bottom})`,
    )
  })

  test('the home page has no tree of its own (FR-8)', async function (assert) {
    await visit('/ember-workbench')
    assert.strictEqual(findAll('[data-test-tree]').length, 1, 'one tree')
    assert.ok(find('.kb-sidebar [data-test-tree]'), 'in the sidebar')
  })
})
