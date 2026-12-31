// The inspector of a page in the workspace (PRD FR-6, FR-9): the tabs Comments, Outline and
// Details in the AppShell Aside region, and the links between the threads and their passages.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { currentURL, find, visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { eventually, setupKb } from '../helpers/kb.ts'
import { clickInPage, pageDocument, painted, selectInPage } from '../helpers/frame.ts'
import {
  InspectorHarness,
  MissingPageHarness,
  PageToolbarHarness,
  PageViewHarness,
} from '../harnesses/page.ts'
import { WorkspaceSidebarHarness } from '../harnesses/app.ts'
import { BEN, CODEGEN, ONE_CONTRACT } from '../../fake/fixtures.ts'
import { dateLabel } from 'kb/lib/time'
import { LAYOUT_KEYS } from 'kb/services/layout'

const V2 = {}

async function openPage(): Promise<{ view: PageViewHarness; inspector: InspectorHarness }> {
  await visit(`/ember-workbench/p/${CODEGEN}`)
  const view = new PageViewHarness(ember())
  await view.isReady.should.equal(true)
  return { view, inspector: new InspectorHarness(ember()) }
}

module('Acceptance | workspace inspector', function (hooks) {
  setupApplicationTest(hooks)

  module('comments on', function (hooks) {
    const kb = setupKb(hooks)

    test('the inspector is in the Aside region, with three tabs', async function (assert) {
      const { inspector } = await openPage()
      await inspector.tabs.should.deep.equal(['Comments', 'Outline', 'Details'])
      await inspector.selected.should.equal('comments')
      assert.ok(find('aside[data-jn-app-shell-aside] [data-test-inspector]'), 'in the Aside region')
    })

    test('the right arrow key selects the Outline tab, with the sections of the page (FR-9)', async function (assert) {
      const { inspector } = await openPage()
      await inspector.press('comments', 'ArrowRight')
      await inspector.selected.should.equal('outline')
      await inspector.outline.should.deep.equal([
        'Summary',
        'Goals and non-goals',
        'Proposed design',
      ])
      assert.strictEqual(localStorage.getItem(LAYOUT_KEYS.tab), 'outline', 'the tab stays')
    })

    test('a section of the Outline tab moves the frame to it (FR-9)', async function () {
      const { view, inspector } = await openPage()
      await inspector.select('outline')
      await inspector.goTo('Goals and non-goals')
      await view.frame.went.should.equal('goals')
    })

    test('the Details tab shows the owner, the dates and the related pages (FR-9)', async function () {
      const { inspector } = await openPage()
      await inspector.select('details')
      await inspector.details.should.deep.equal([
        'Owner Ben Okafor',
        'Status Draft',
        `Created ${dateLabel('2026-11-20')}`,
        `Updated ${dateLabel('2026-11-20')}`,
        'Related One contract for the client and the server',
      ])
    })

    test('Cmd+period closes the inspector, and the frame does not load again (FR-9, NFR-2)', async function (assert) {
      const { inspector } = await openPage()
      const frame = find('[data-test-page-frame]') as HTMLIFrameElement
      const win = frame.contentWindow as Window & { kbMark?: number }
      win.kbMark = 1
      await inspector.press('comments', 'Meta+.')
      await inspector.isOpen.should.equal(false)
      await new PageToolbarHarness(ember()).inspectorExpanded.should.equal('false')
      const now = find('[data-test-page-frame]') as HTMLIFrameElement
      assert.strictEqual((now.contentWindow as typeof win).kbMark, 1, 'the same document')
      await new PageToolbarHarness(ember()).toggleInspector()
      await inspector.isOpen.should.equal(true)
    })

    test('a click on a passage opens the Comments tab and marks its thread (FR-6)', async function () {
      kb.backend.seedThread({
        page: CODEGEN,
        anchor: { section: 'summary', exact: 'the schemas, the enums and the validators' },
        author: BEN,
        comments: [{ author: BEN, body: 'All three?' }],
      })
      kb.backend.seedThread({
        page: CODEGEN,
        anchor: { section: 'design', exact: 'one file for each kind of output' },
        author: BEN,
        comments: [{ author: BEN, body: 'One file each?' }],
      })
      const { inspector } = await openPage()
      await inspector.margin.threadCount.should.equal(2)
      await inspector.tabs.should.deep.equal(['Comments 2', 'Outline', 'Details'])
      await inspector.select('outline')
      await clickInPage('kind of output', { section: 'design' })
      await inspector.selected.should.equal('comments')
      await inspector.margin.focused.should.equal('one file for each kind of output')
    })

    test('with no thread, the Comments tab tells how to add one (FR-6)', async function () {
      const { inspector } = await openPage()
      await inspector.margin.empty.should.equal(
        'No open thread. Select text in the page to add a comment.',
      )
    })

    test('a related page of the Details tab opens, with its own inspector', async function (assert) {
      const { inspector } = await openPage()
      await inspector.select('details')
      await inspector.openRelated('One contract for the client and the server')
      await new PageViewHarness(ember()).title.should.equal(
        'One contract for the client and the server',
      )
      assert.strictEqual(currentURL(), `/ember-workbench/p/${ONE_CONTRACT}`)
      await inspector.select('outline')
      await inspector.outline.should.deep.equal(['Context', 'Decision'])
    })

    test('a link of the sidebar leaves the page, and the inspector goes away', async function (assert) {
      await openPage()
      await new WorkspaceSidebarHarness(ember()).go('Comments')
      assert.strictEqual(currentURL(), '/ember-workbench/comments')
      assert.strictEqual(find('[data-test-inspector]'), null)
      assert.strictEqual(find('.kb-aside'), null)
    })

    test('a page id that the index does not have shows no empty side panel', async function (assert) {
      await visit('/ember-workbench/p/millwork/prd/gone')
      await new MissingPageHarness(ember()).text.should.contain(
        'The index has no page millwork/prd/gone',
      )
      const aside = find('.kb-aside')
      assert.true(aside === null || getComputedStyle(aside).display === 'none')
    })

    test('Add comment opens a closed inspector on the Comments tab, with the form', async function () {
      const { view, inspector } = await openPage()
      await new PageToolbarHarness(ember()).toggleInspector()
      await inspector.isOpen.should.equal(false)
      await selectInPage('the same contract', { section: 'summary' })
      await view.addComment()
      await inspector.isOpen.should.equal(true)
      await inspector.selected.should.equal('comments')
      await inspector.margin.hasDraft.should.equal(true)
    })

    test('Add comment goes from the Outline tab to the Comments tab', async function () {
      const { view, inspector } = await openPage()
      await inspector.select('outline')
      await selectInPage('the same contract', { section: 'summary' })
      await view.addComment()
      await inspector.selected.should.equal('comments')
      await inspector.margin.hasDraft.should.equal(true)
    })

    test('a click on a thread in the inspector marks its passage and scrolls to it (FR-6)', async function (assert) {
      kb.backend.seedThread({
        page: CODEGEN,
        anchor: { section: 'design', exact: 'one file for each kind of output' },
        author: BEN,
        comments: [{ author: BEN, body: 'One file each?' }],
      })
      const { inspector } = await openPage()
      await inspector.margin.threadCount.should.equal(1)
      await inspector.margin.thread(0).focus()
      const active = await eventually(
        () => painted('kb-thread-active'),
        v => v.length === 1,
      )
      assert.deepEqual(active, ['one file for each kind of output'])
      const doc = await pageDocument()
      const scrolled = await eventually(
        () => doc.defaultView?.scrollY ?? 0,
        y => y > 0,
      )
      assert.true(scrolled > 0, 'the page scrolls to the passage')
      const rules = doc.adoptedStyleSheets
        .flatMap(sheet => [...sheet.cssRules].map(rule => rule.cssText))
        .join('\n')
      assert.true(rules.includes('kb-thread-active'), 'the frame has the highlight styles')
      assert.false(/251,? 146,? 60/.test(rules), 'the highlights use the livery tokens')
    })

    test('Ctrl+period works when the focus is in the page of the frame (FR-9)', async function () {
      const { inspector } = await openPage()
      const doc = await pageDocument()
      const win = doc.defaultView as Window & typeof globalThis
      doc.body.dispatchEvent(
        new win.KeyboardEvent('keydown', {
          key: '.',
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      )
      await inspector.isOpen.should.equal(false)
    })

    test('Ctrl+period does nothing on a page id that the index does not have', async function (assert) {
      await visit('/ember-workbench/p/millwork/prd/gone')
      await new WorkspaceSidebarHarness(ember()).press('Control+.')
      assert.strictEqual(localStorage.getItem(LAYOUT_KEYS.inspector), null)
    })

    test('a comment that is not sent stays when the reader changes the tab', async function () {
      const { view, inspector } = await openPage()
      await selectInPage('the same contract', { section: 'summary' })
      await view.addComment()
      await inspector.margin.type('Half of a comment')
      await inspector.select('details')
      await inspector.select('comments')
      await inspector.margin.draft.should.equal('Half of a comment')
    })
  })

  module('comments off', function (hooks) {
    setupKb(hooks, { flags: { ...V2, 'kb.comments': false } })

    test('the inspector has no Comments tab', async function () {
      const { inspector } = await openPage()
      await inspector.tabs.should.deep.equal(['Outline', 'Details'])
      await inspector.selected.should.equal('outline')
    })

    test('the toolbar button still closes and opens the inspector (FR-9)', async function () {
      const { inspector } = await openPage()
      const toolbar = new PageToolbarHarness(ember())
      await toolbar.toggleInspector()
      await inspector.isOpen.should.equal(false)
      await toolbar.toggleInspector()
      await inspector.isOpen.should.equal(true)
    })
  })
})
