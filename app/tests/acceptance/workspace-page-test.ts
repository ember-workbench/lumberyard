// A page in the workspace (PRD FR-5): a toolbar in place of the head of the page. The app does
// not repeat the title and the meta that the page shows.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { findAll, settled, visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { setupKb } from '../helpers/kb.ts'
import { appWidth, boxOf, resetAppWidth } from '../helpers/workspace.ts'
import { PageToolbarHarness, PageViewHarness } from '../harnesses/page.ts'
import { CODEGEN } from '../../fake/fixtures.ts'

/** The elements of the app (not of the frame) whose own text is `text`. */
const inApp = (text: string) =>
  findAll('*').filter(
    element => element.children.length === 0 && element.textContent?.trim() === text,
  )

module('Acceptance | workspace page', function (hooks) {
  setupApplicationTest(hooks)
  setupKb(hooks)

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

  test('the toolbar of the page and the tabs of the side panel have one line under them', async function (assert) {
    await visit(`/ember-workbench/p/${CODEGEN}`)
    await appWidth('1440px')
    const toolbar = boxOf('[data-test-page-toolbar]')
    const tabs = boxOf('.kb-inspector-tabs')
    assert.strictEqual(Math.round(tabs.top), Math.round(toolbar.top))
    assert.strictEqual(Math.round(tabs.bottom), Math.round(toolbar.bottom))
    await resetAppWidth()
  })

  test('on a phone, each control of the toolbar, of the side panel and of a new note is 44px', async function (assert) {
    /** The controls on the screen that are too small. There must be `count` or more on it. */
    const small = (selector: string, count: number) => {
      const shown = (findAll(selector) as HTMLElement[]).filter(element => element.offsetHeight > 0)
      assert.true(shown.length >= count, `${selector}: ${shown.length} controls`)
      return shown
        .filter(element => element.offsetHeight < 44)
        .map(element => `${element.textContent?.trim()}: ${element.offsetHeight}`)
    }
    await visit(`/ember-workbench/p/${CODEGEN}`)
    await appWidth('390px')
    assert.deepEqual(small('.kb-toolbar a, .kb-toolbar button', 1), [], 'the toolbar')
    await new PageToolbarHarness(ember()).toggleInspector()
    await settled()
    assert.deepEqual(small('.kb-inspector [role="tab"], .kb-inspector button', 3), [], 'the panel')
    await visit('/ember-workbench/notes/new')
    assert.deepEqual(small('.kb-page input, .kb-page select, .kb-page button', 5), [], 'the form')
    await resetAppWidth()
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
