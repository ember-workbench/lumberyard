// A page in the frame: the embed messages of Skillsaw between the app and the page.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { currentURL, settled, visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { setupKb } from '../helpers/kb.ts'
import { clearLayout } from '../helpers/workspace.ts'
import { MissingPageHarness, PageViewHarness } from '../harnesses/page.ts'
import { CODEGEN, ONE_CONTRACT } from '../../fake/fixtures.ts'
import { LAYOUT_KEYS } from 'kb/services/layout'
import type LayoutService from 'kb/services/layout'

module('Acceptance | page', function (hooks) {
  setupApplicationTest(hooks)
  const kb = setupKb(hooks)

  test('the app answers ready with its theme, then goes to the section of the URL', async function (assert) {
    await visit(`/ember-workbench/p/${CODEGEN}?section=design`)
    const view = new PageViewHarness(ember())
    await view.title.should.equal('Codegen from one contract')
    await view.isReady.should.equal(true)
    await view.frame.theme.should.equal('light')
    await view.frame.went.should.equal('design')
    assert.true(
      kb.backend.requests.includes('GET /api/orgs/ember-workbench/index'),
      'the index came from the server',
    )
  })

  test('a link to a section of the same page changes the section of the URL', async function (assert) {
    await visit(`/ember-workbench/p/${ONE_CONTRACT}`)
    const view = new PageViewHarness(ember())
    await view.isReady.should.equal(true)
    await view.frame.clickLink('the decision')
    await view.title.should.equal('One contract for the client and the server')
    assert.strictEqual(currentURL(), `/ember-workbench/p/${ONE_CONTRACT}?section=decision`)
  })

  test('a link to another page of the index opens it in the app', async function (assert) {
    await visit(`/ember-workbench/p/${ONE_CONTRACT}`)
    const view = new PageViewHarness(ember())
    await view.isReady.should.equal(true)
    await view.frame.clickLink('the codegen PRD')
    await view.title.should.equal('Codegen from one contract')
    await view.pageId.should.equal(CODEGEN)
    assert.strictEqual(currentURL(), `/ember-workbench/p/${CODEGEN}`)
  })

  test('a link to a page that the index does not have shows a notice', async function () {
    await visit(`/ember-workbench/p/${ONE_CONTRACT}`)
    const view = new PageViewHarness(ember())
    await view.isReady.should.equal(true)
    await view.frame.clickLink('an old page')
    await view.notice.should.contain('No page of the knowledge base has the link')
  })

  test('a page opens another site in a new tab, and no address of the app', async function (assert) {
    await visit(`/ember-workbench/p/${ONE_CONTRACT}`)
    await new PageViewHarness(ember()).isReady.should.equal(true)
    const page = document.querySelector<HTMLIFrameElement>('[data-test-page-frame]')
    const opened: unknown[] = []
    const { open } = window
    window.open = url => {
      opened.push(url)
      return null
    }
    try {
      for (const href of [`${location.origin}/api/me`, 'https://example.com/a'])
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { skillsawKb: 1, type: 'open', href },
            source: page?.contentWindow ?? null,
          }),
        )
    } finally {
      window.open = open
    }
    assert.deepEqual(opened, ['https://example.com/a'])
  })

  test('the notice of a bad link goes away at the next link that works', async function () {
    await visit(`/ember-workbench/p/${ONE_CONTRACT}`)
    const view = new PageViewHarness(ember())
    await view.isReady.should.equal(true)
    await view.frame.clickLink('an old page')
    await view.notice.should.contain('No page of the knowledge base has the link')
    await view.frame.clickLink('the decision')
    await view.notice.should.equal('')
  })

  test('a page id that the index does not have shows the missing page', async function () {
    await visit('/ember-workbench/p/millwork/prd/nope')
    await new MissingPageHarness(ember()).text.should.contain(
      'The index has no page millwork/prd/nope',
    )
  })

  module('in the workspace', function (hooks) {
    hooks.beforeEach(clearLayout)
    hooks.afterEach(clearLayout)
    setupKb(hooks)

    test('the page in the frame gets the dark theme that the reader chose', async function () {
      localStorage.setItem(LAYOUT_KEYS.theme, 'dark')
      await visit(`/ember-workbench/p/${CODEGEN}`)
      const view = new PageViewHarness(ember())
      await view.isReady.should.equal(true)
      await view.frame.theme.should.equal('dark')
    })

    test('the page in the frame follows a change of the theme', async function (assert) {
      localStorage.setItem(LAYOUT_KEYS.theme, 'light')
      await visit(`/ember-workbench/p/${CODEGEN}`)
      const view = new PageViewHarness(ember())
      await view.isReady.should.equal(true)
      await view.frame.theme.should.equal('light')
      const layout = this.owner.lookup('service:layout') as LayoutService
      layout.toggleTheme()
      await settled()
      assert.strictEqual(layout.theme, 'dark')
      await view.frame.theme.should.equal('dark')
      layout.toggleTheme()
      await settled()
      await view.frame.theme.should.equal('light')
    })
  })
})
