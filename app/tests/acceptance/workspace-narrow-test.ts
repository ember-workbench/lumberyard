// The workspace less than 768px wide (PRD FR-2, NFR-3): the sidebar and the inspector are drawers
// over the page, Esc closes them, and the app has no horizontal scroll at 320px.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import {
  click,
  currentURL,
  find,
  findAll,
  settled,
  triggerKeyEvent,
  visit,
} from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { setupKb } from '../helpers/kb.ts'
import { appWidth, audit, boxOf, resetAppWidth } from '../helpers/workspace.ts'
import { WorkspaceHarness, WorkspaceSidebarHarness } from '../harnesses/app.ts'
import { PageToolbarHarness, PageViewHarness } from '../harnesses/page.ts'
import { CODEGEN } from '../../fake/fixtures.ts'
import { selectInPage } from '../helpers/frame.ts'
import { InspectorHarness } from '../harnesses/page.ts'
import { LAYOUT_KEYS } from 'kb/services/layout'

/** The elements of the app (not the frame) that scroll to the side. */
function sideScroll(): string[] {
  return ['.kb-shell', '.kb-main', '.kb-page', '.kb-reader', '.kb-toolbar'].filter(selector => {
    const element = find(selector)
    return element !== null && element.scrollWidth > element.clientWidth + 1
  })
}

module('Acceptance | workspace, narrow', function (hooks) {
  setupApplicationTest(hooks)
  const kb = setupKb(hooks, { flags: { 'kb.viewer-v2': true } })
  hooks.afterEach(resetAppWidth)

  test('the bar of a phone has the name, the search and the menu, each 44px or more', async function (assert) {
    await visit('/ember-workbench')
    await appWidth('390px')
    const bar = find('[data-test-menu-bar]') as HTMLElement
    assert.strictEqual(bar.offsetHeight, 56)
    const controls = [...bar.querySelectorAll<HTMLElement>('a, button')]
    assert.deepEqual(
      controls.map(control => control.getAttribute('aria-label') ?? control.textContent?.trim()),
      ['Lumberyard', 'Search', 'Menu'],
    )
    const window = boxOf(bar)
    for (const control of controls) {
      const box = boxOf(control)
      assert.true(control.offsetWidth >= 44 && control.offsetHeight >= 44, 'the size')
      assert.true(box.left >= window.left && box.right <= window.right, 'in the window')
    }
  })

  test('the search of the bar opens the palette in the window, and so does the search of the drawer', async function (assert) {
    await visit('/ember-workbench')
    await appWidth('390px')
    const shell = new WorkspaceHarness(ember())
    const palette = '[data-test-scribe-palette]'
    // The palette is on the screen when a click on its field hits it.
    const shows = () => {
      const field = find(`${palette} input`)
      const box = boxOf(field)
      return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) === field
    }
    await shell.openSearch()
    assert.true(shows(), 'from the bar')
    assert.true(document.activeElement?.matches(`${palette} input`), 'the focus is in it')
    await triggerKeyEvent(`${palette} input`, 'keydown', 'Escape')
    assert.strictEqual(find(palette), null, 'Esc closes it')
    await shell.openMenu()
    await shell.drawer.should.equal('sidebar')
    await settled()
    await click('[data-test-palette-open]')
    await shell.drawer.should.equal(null)
    await settled()
    assert.true(shows(), 'from the drawer')
    assert.true(document.activeElement?.matches(`${palette} input`), 'the focus stays in it')
    assert.strictEqual(find('[inert]'), null, 'nothing is inert')
  })

  test('the bar says when the app is offline, and nothing when it is not', async function () {
    await visit('/ember-workbench')
    await appWidth('390px')
    const shell = new WorkspaceHarness(ember())
    await shell.barOffline.should.equal('')
    kb.backend.network.set(false)
    await shell.barOffline.should.equal('Offline')
    kb.backend.network.set(true)
    await shell.barOffline.should.equal('')
  })

  test('each row of the drawer is 44px or more', async function (assert) {
    await visit('/ember-workbench')
    await appWidth('390px')
    await new WorkspaceHarness(ember()).openMenu()
    await settled()
    const controls = findAll('.kb-sidebar a, .kb-sidebar button') as HTMLElement[]
    assert.true(controls.length > 10, `${controls.length} controls`)
    for (const control of controls)
      assert.true(
        control.offsetHeight >= 44,
        `${control.textContent?.trim()}: ${control.offsetHeight}`,
      )
  })

  test('the sidebar opens as a drawer over the page, and Esc closes it (FR-2)', async function () {
    await visit('/ember-workbench')
    await appWidth('320px')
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
    await appWidth('320px')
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
    await appWidth('320px')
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
    await appWidth('320px')
    const shell = new WorkspaceHarness(ember())
    await shell.press('Control+.')
    await shell.drawer.should.equal(null)
    assert.strictEqual(find('[inert]'), null, 'the page is not inert')
  })

  test('Add comment opens the inspector drawer on the Comments tab', async function () {
    await visit(`/ember-workbench/p/${CODEGEN}`)
    await appWidth('320px')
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
    await appWidth('320px')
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
    await appWidth('320px')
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
    await appWidth('320px')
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
    await appWidth('320px')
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
    await appWidth('320px')
    assert.deepEqual(sideScroll(), [], 'the home page')
    await visit(`/ember-workbench/p/${CODEGEN}`)
    await new PageViewHarness(ember()).isReady.should.equal(true)
    assert.deepEqual(sideScroll(), [], 'a page')
  })

  test('axe finds no violation with a drawer open (NFR-1)', async function (assert) {
    await visit(`/ember-workbench/p/${CODEGEN}`)
    await appWidth('320px')
    const shell = new WorkspaceHarness(ember())
    await shell.openMenu()
    await shell.drawer.should.equal('sidebar')
    await settled()
    assert.deepEqual(await audit(), [])
  })
})
