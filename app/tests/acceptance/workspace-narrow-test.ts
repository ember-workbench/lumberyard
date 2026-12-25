// The workspace less than 768px wide (PRD FR-2, NFR-3): the sidebar and the inspector are drawers
// over the page, Esc closes them, and the app has no horizontal scroll at 320px.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { currentURL, find, findAll, settled, visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { setupKb } from '../helpers/kb.ts'
import { audit } from '../helpers/workspace.ts'
import { WorkspaceHarness, WorkspaceSidebarHarness } from '../harnesses/app.ts'
import { PageToolbarHarness, PageViewHarness } from '../harnesses/page.ts'
import { CODEGEN } from '../../fake/fixtures.ts'
import { selectInPage } from '../helpers/frame.ts'
import { InspectorHarness } from '../harnesses/page.ts'
import { LAYOUT_KEYS } from 'kb/services/layout'

const app = () => document.querySelector('#ember-testing') as HTMLElement

/** The elements of the app (not the frame) that scroll to the side. */
function sideScroll(): string[] {
  return ['.kb-shell', '.kb-main', '.kb-page', '.kb-reader', '.kb-toolbar'].filter(selector => {
    const element = find(selector)
    return element !== null && element.scrollWidth > element.clientWidth + 1
  })
}

/** The width of the window of the app. The shell watches its own width. */
async function width(px: string): Promise<void> {
  app().style.width = px
  // A ResizeObserver tells the change after the next frame.
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  await settled()
}

module('Acceptance | workspace, narrow', function (hooks) {
  setupApplicationTest(hooks)
  setupKb(hooks, { flags: { 'kb.viewer-v2': true } })
  hooks.afterEach(() => {
    app().style.width = ''
  })

  test('the sidebar opens as a drawer over the page, and Esc closes it (FR-2)', async function () {
    await visit('/ember-workbench')
    await width('320px')
    const shell = new WorkspaceHarness(ember())
    await shell.isNarrow.should.equal(true)
    await shell.drawer.should.equal(null)
    await shell.openMenu()
    await shell.drawer.should.equal('sidebar')
    await new WorkspaceSidebarHarness(ember()).isCollapsed.should.equal(false)
    await shell.escape()
    await shell.drawer.should.equal(null)
  })

  test('the focus goes into the drawer, the page under it is inert, and Esc gives the focus back', async function (assert) {
    await visit('/ember-workbench')
    await width('320px')
    const shell = new WorkspaceHarness(ember())
    await shell.openMenu()
    await shell.drawer.should.equal('sidebar')
    await settled()
    assert.true(document.activeElement?.matches('[data-test-sidebar-toggle]'), 'in the drawer')
    assert.true(find('.kb-main')?.hasAttribute('inert'), 'the page is inert')
    await new WorkspaceSidebarHarness(ember()).press('Escape')
    await shell.drawer.should.equal(null)
    await settled()
    assert.false(find('.kb-main')?.hasAttribute('inert'), 'the page is not inert')
    assert.true(document.activeElement?.matches('[data-test-menu]'), 'back on the menu button')
  })

  test('the open drawer is a modal dialog: the rest of the app is inert, and Shift+Tab stays in it', async function (assert) {
    await visit('/ember-workbench')
    await width('320px')
    const shell = new WorkspaceHarness(ember())
    await shell.openMenu()
    await shell.drawer.should.equal('sidebar')
    await settled()
    const drawer = find('#kb-sidebar') as HTMLElement
    const dialog = find('[data-test-workspace-sidebar]') as HTMLElement
    assert.strictEqual(dialog.getAttribute('role'), 'dialog')
    assert.strictEqual(dialog.getAttribute('aria-modal'), 'true')
    assert.ok(dialog.getAttribute('aria-label'), 'the dialog has a name')
    for (const selector of ['.kb-main', '[data-jn-app-shell-skip-link]'])
      for (const element of findAll(selector))
        assert.true(element.closest('[inert]') !== null, `${selector} is inert`)
    await new WorkspaceSidebarHarness(ember()).pressOnFirst('Shift+Tab')
    assert.true(drawer.contains(document.activeElement), 'the focus stays in the drawer')
    await shell.escape()
    await shell.drawer.should.equal(null)
    await settled()
    assert.strictEqual(find('[inert]'), null, 'nothing is inert after the drawer closes')
    assert.strictEqual(dialog.getAttribute('role'), null)
  })

  test('Ctrl+period does nothing where no inspector is', async function (assert) {
    await visit('/ember-workbench')
    await width('320px')
    const shell = new WorkspaceHarness(ember())
    await shell.press('Control+.')
    await shell.drawer.should.equal(null)
    assert.strictEqual(find('[inert]'), null, 'the page is not inert')
  })

  test('Add comment opens the inspector drawer on the Comments tab', async function () {
    await visit(`/ember-workbench/p/${CODEGEN}`)
    await width('320px')
    const view = new PageViewHarness(ember())
    await view.isReady.should.equal(true)
    await selectInPage('the same contract', { section: 'summary' })
    await view.addComment()
    await new WorkspaceHarness(ember()).drawer.should.equal('inspector')
    const inspector = new InspectorHarness(ember())
    await inspector.selected.should.equal('comments')
    await inspector.margin.hasDraft.should.equal(true)
  })

  test('the inspector drawer puts the focus on the selected tab', async function (assert) {
    await visit(`/ember-workbench/p/${CODEGEN}`)
    await width('320px')
    await new PageToolbarHarness(ember()).toggleInspector()
    await new WorkspaceHarness(ember()).drawer.should.equal('inspector')
    await settled()
    assert.true(
      document.activeElement?.matches('[role="tab"][aria-selected="true"]') ?? false,
      'the selected tab has the focus',
    )
  })

  test('the drawer of the inspector closes when the user leaves the page', async function (assert) {
    await visit(`/ember-workbench/p/${CODEGEN}`)
    await width('320px')
    const shell = new WorkspaceHarness(ember())
    await new PageToolbarHarness(ember()).toggleInspector()
    await shell.drawer.should.equal('inspector')
    await settled()
    // The Back button of the browser: a change of route with no click in the app.
    await visit('/ember-workbench')
    await shell.drawer.should.equal(null)
    await settled()
    assert.strictEqual(find('[inert]'), null, 'nothing is inert on the next screen')
  })

  test('a link of the drawer closes it, and the backdrop closes it', async function (assert) {
    await visit('/ember-workbench')
    await width('320px')
    const shell = new WorkspaceHarness(ember())
    await shell.openMenu()
    await new WorkspaceSidebarHarness(ember()).go('Comments')
    assert.strictEqual(currentURL(), '/ember-workbench/comments')
    await shell.drawer.should.equal(null)
    await shell.openMenu()
    await shell.clickBackdrop()
    await shell.drawer.should.equal(null)
  })

  test('the inspector opens as a drawer, and the stored state does not change', async function (assert) {
    await visit(`/ember-workbench/p/${CODEGEN}`)
    await width('320px')
    await new PageViewHarness(ember()).isReady.should.equal(true)
    const shell = new WorkspaceHarness(ember())
    await shell.drawer.should.equal(null)
    await new PageToolbarHarness(ember()).toggleInspector()
    await shell.drawer.should.equal('inspector')
    await shell.escape()
    await shell.drawer.should.equal(null)
    assert.strictEqual(localStorage.getItem(LAYOUT_KEYS.inspector), null, 'a drawer is not stored')
  })

  test('at 320px, the home page and a page have no horizontal scroll (NFR-3)', async function (assert) {
    await visit('/ember-workbench')
    await width('320px')
    assert.deepEqual(sideScroll(), [], 'the home page')
    await visit(`/ember-workbench/p/${CODEGEN}`)
    await new PageViewHarness(ember()).isReady.should.equal(true)
    assert.deepEqual(sideScroll(), [], 'a page')
  })

  test('axe finds no violation with a drawer open (NFR-1)', async function (assert) {
    await visit(`/ember-workbench/p/${CODEGEN}`)
    await width('320px')
    const shell = new WorkspaceHarness(ember())
    await shell.openMenu()
    await shell.drawer.should.equal('sidebar')
    await settled()
    assert.deepEqual(await audit(), [])
  })
})
