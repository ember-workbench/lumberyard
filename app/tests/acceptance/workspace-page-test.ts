// A page in the workspace (PRD FR-5): a toolbar in place of the head of the page. The app does
// not repeat the title and the meta that the page shows.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { findAll, visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { setupKb } from '../helpers/kb.ts'
import { PageToolbarHarness, PageViewHarness } from '../harnesses/page.ts'
import { CODEGEN } from '../../fake/fixtures.ts'

/** The elements of the app (not of the frame) whose own text is `text`. */
const inApp = (text: string) =>
  findAll('*').filter(
    element => element.children.length === 0 && element.textContent?.trim() === text,
  )

module('Acceptance | workspace page', function (hooks) {
  setupApplicationTest(hooks)
  setupKb(hooks, { flags: {} })

  test('the title shows only in the last breadcrumb item, and the toolbar links the published page (FR-5)', async function (assert) {
    await visit(`/ember-workbench/p/${CODEGEN}`)
    const view = new PageViewHarness(ember())
    await view.isReady.should.equal(true)
    const toolbar = new PageToolbarHarness(ember())
    await toolbar.crumbs.should.deep.equal(['Millwork', 'Codegen', 'Codegen from one contract'])
    await view.title.should.equal('Codegen from one contract')
    assert.strictEqual(inApp('Codegen from one contract').length, 2, 'the crumb and the tree row')
    await toolbar.badges.should.deep.equal(['PRD', 'Draft'])
    await toolbar.published.should.deep.equal({
      text: 'Open the published page',
      href: 'https://example.com/millwork/docs/prd/2026-11-20-codegen/index.html',
    })
  })

  test('the inspector button closes and opens the side panel', async function () {
    await visit(`/ember-workbench/p/${CODEGEN}`)
    const toolbar = new PageToolbarHarness(ember())
    await toolbar.inspectorExpanded.should.equal('true')
    await toolbar.toggleInspector()
    await toolbar.inspectorExpanded.should.equal('false')
    await toolbar.toggleInspector()
    await toolbar.inspectorExpanded.should.equal('true')
  })
})
