// The workspace (PRD FR-1, FR-7, NFR-1): the livery tokens, the
// theme, and the axe audit. With the flag off, the app is as before.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { settled, visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { setupKb } from '../helpers/kb.ts'
import { audit, clearLayout, computed } from '../helpers/workspace.ts'

import { PageViewHarness } from '../harnesses/page.ts'
import { ANA, CODEGEN } from '../../fake/fixtures.ts'
import { LAYOUT_KEYS } from 'kb/services/layout'
import type LayoutService from 'kb/services/layout'

const root = () => document.documentElement

module('Acceptance | workspace', function (hooks) {
  setupApplicationTest(hooks)
  hooks.beforeEach(clearLayout)
  hooks.afterEach(clearLayout)

  module('flag on', function (hooks) {
    const kb = setupKb(hooks, { flags: {} })

    test('the page area has the --ly-surface colour (FR-1)', async function (assert) {
      await visit('/ember-workbench')
      assert.strictEqual(root().dataset['kbWorkspace'], '')
      assert.strictEqual(root().dataset['theme'], 'light')
      assert.strictEqual(computed('.kb-main', 'background-color'), 'rgb(255, 255, 255)')
    })

    test('a stored dark choice gives the dark tokens (FR-7)', async function (assert) {
      localStorage.setItem(LAYOUT_KEYS.theme, 'dark')
      await visit('/ember-workbench')
      assert.strictEqual(root().dataset['theme'], 'dark')
      assert.strictEqual(computed('.kb-main', 'background-color'), 'rgb(31, 31, 35)')
    })

    test('axe finds no violation on the home page, in the light and the dark theme (NFR-1)', async function (assert) {
      await visit('/ember-workbench')
      assert.deepEqual(await audit(), [], 'light')
      const layout = this.owner.lookup('service:layout') as LayoutService
      layout.toggleSidebar()
      await settled()
      assert.deepEqual(await audit(), [], 'light, with the sidebar closed')
      layout.toggleSidebar()
      layout.toggleTheme()
      await settled()
      assert.strictEqual(root().dataset['theme'], 'dark')
      assert.deepEqual(await audit(), [], 'dark')
    })

    test('axe finds no violation on a page, with each pane open and closed, in both themes (NFR-1)', async function (assert) {
      await visit(`/ember-workbench/p/${CODEGEN}`)
      await new PageViewHarness(ember()).isReady.should.equal(true)
      const layout = this.owner.lookup('service:layout') as LayoutService
      for (const theme of ['light', 'dark']) {
        if (layout.theme !== theme) layout.toggleTheme()
        await settled()
        assert.deepEqual(await audit(), [], `${theme}, both panes open`)
        layout.toggleSidebar()
        layout.toggleInspector()
        await settled()
        assert.deepEqual(await audit(), [], `${theme}, both panes closed`)
        layout.toggleSidebar()
        layout.toggleInspector()
      }
    })

    test('axe finds no violation on the comments, the notes, a new note and a note, in both themes (NFR-1)', async function (assert) {
      const note = kb.backend.seedDocument({ title: 'Release checklist', owner: ANA })
      const routes = ['comments', 'notes', 'notes/new', `notes/${note}`]
      const layout = this.owner.lookup('service:layout') as LayoutService
      for (const theme of ['light', 'dark']) {
        for (const route of routes) {
          await visit(`/ember-workbench/${route}`)
          if (layout.theme !== theme) layout.toggleTheme()
          await settled()
          assert.deepEqual(await audit(), [], `${theme}: /${route}`)
        }
      }
    })
  })
})
