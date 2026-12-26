// The demo of the site (`/lumberyard/demo/`): the app on the in-page fake server, with no sign-in
// and no network. demo/main.ts gives the demo as `window.lumberyardDemo`. The person switch sets
// the user of the fake server, and the page of the demo starts the app again on the same server.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import {
  find,
  findAll,
  setupApplicationContext,
  setupContext,
  teardownContext,
  visit,
} from '@ember/test-helpers'
import type { TestContext } from '@ember/test-helpers'
import type Owner from '@ember/owner'
import { ember } from '@harnessed-ts/ember'
import type DemoService from 'kb/services/demo'
import { selectInPage } from '../helpers/frame.ts'
import { appWidth, audit, boxOf, clearLayout, resetAppWidth } from '../helpers/workspace.ts'
import { InboxPopoverHarness, WorkspaceSidebarHarness } from '../harnesses/app.ts'
import { DemoNoticeHarness } from '../harnesses/demo.ts'
import { PublishPanelHarness } from '../harnesses/notes.ts'
import { PageViewHarness } from '../harnesses/page.ts'
import { FakeBackend } from '../../fake/backend.ts'
import { useFakeBackend } from '../../fake/api.ts'
import { demoOptions, siteDemo } from '../../fake/demo.ts'
import { ANA, CODEGEN } from '../../fake/fixtures.ts'
import { LAYOUT_KEYS } from 'kb/services/layout'

const PR_PAGE = 'pull-request.html'

module('Acceptance | the demo of the site', function (hooks) {
  setupApplicationTest(hooks)
  let backend: FakeBackend | undefined
  hooks.afterEach(async () => {
    await backend?.destroy()
    backend = undefined
  })

  /** The app of the demo on `server`. `restart` gets each call of the person switch. */
  function startDemo(owner: Owner, server: FakeBackend, restart: () => void = () => {}): void {
    useFakeBackend(owner, server)
    ;(owner.lookup('service:demo') as DemoService).demo = siteDemo(server, restart)
  }

  /** A new app on the same fake server, as the page of the demo does after a switch. */
  async function startAgain(context: TestContext, server: FakeBackend): Promise<void> {
    await teardownContext(context)
    await setupContext(context)
    await setupApplicationContext(context)
    startDemo(context.owner, server)
  }

  test('a comment of Ana comes to the inbox of Ben, after the switch to Ben', async function () {
    const server = (backend = new FakeBackend(demoOptions('ana', PR_PAGE)))
    let switched!: () => void
    const restarted = new Promise<void>(resolve => (switched = resolve))
    startDemo(this.owner, server, () => switched())
    await visit(`/ember-workbench/p/${CODEGEN}`)

    const notice = new DemoNoticeHarness(ember())
    await notice.title.should.equal('This is a demo.')
    await notice.description.should.equal(
      'Your comments and notes stay in this browser. A reload starts the demo again.',
    )
    await notice.people.should.deep.equal(['Ana Lima', 'Ben Okafor', 'Cal Reyes'])
    await notice.person.should.equal('ana')

    // Ana comments on the codegen PRD. Ben owns the page.
    const view = new PageViewHarness(ember())
    await view.isReady.should.equal(true)
    await selectInPage('the same contract', { section: 'summary' })
    await view.addComment()
    await view.margin.comment('Which contract is it?')
    await view.margin.thread(0).comments.should.deep.equal(['Which contract is it?'])

    await notice.switchTo('Ben Okafor')
    await restarted
    await startAgain(this, server)
    await visit(`/ember-workbench/p/${CODEGEN}`)

    await new DemoNoticeHarness(ember()).person.should.equal('ben')
    const header = new WorkspaceSidebarHarness(ember())
    await header.inboxButton.unread.should.equal('1')
    await header.openInbox()
    await new InboxPopoverHarness(ember()).inbox.notifications.should.deep.equal([
      'Ana Lima commented on Codegen from one contract',
    ])
  })

  test('a switch waits until the server has the comment of Ana', async function (assert) {
    const server = (backend = new FakeBackend(demoOptions('ana', PR_PAGE)))
    let switches = 0
    let switched!: () => void
    const restarted = new Promise<void>(resolve => (switched = resolve))
    startDemo(this.owner, server, () => {
      switches++
      switched()
    })
    await visit(`/ember-workbench/p/${CODEGEN}`)
    const view = new PageViewHarness(ember())
    await view.isReady.should.equal(true)

    server.network.set(false)
    await selectInPage('the same contract', { section: 'summary' })
    await view.addComment()
    await view.margin.comment('Which contract is it?')
    await view.margin.thread(0).comments.should.deep.equal(['Which contract is it?'])

    const notice = new DemoNoticeHarness(ember())
    await notice.switchTo('Ben Okafor')
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.strictEqual(switches, 0, 'the app does not start again before the comment is sent')
    assert.strictEqual(server.me?.login, 'ana', 'the server user is still Ana')

    server.network.set(true)
    await restarted
    assert.strictEqual(switches, 1)
    assert.strictEqual(server.me?.login, 'ben')
    const comments = server.all('comment')
    assert.deepEqual(
      comments.map(c => c.attributes?.['body']),
      ['Which contract is it?'],
      'the server has the comment of Ana',
    )
  })

  test('a publish ends by itself, and its link goes to a page of the demo', async function () {
    const server = (backend = new FakeBackend(demoOptions('ana', PR_PAGE)))
    startDemo(this.owner, server)
    const id = server.seedDocument({ title: 'Release checklist', owner: ANA })
    await visit(`/ember-workbench/notes/${id}`)

    const panel = new PublishPanelHarness(ember())
    await panel.publish()
    await panel.state.should.equal('open')
    await panel.prUrl.should.equal(PR_PAGE)
  })

  test('the demo opens in the workspace, and on a phone nothing is cut and each text has contrast', async function (assert) {
    const server = (backend = new FakeBackend(demoOptions('ana', PR_PAGE)))
    startDemo(this.owner, server)
    for (const theme of ['light', 'dark']) {
      localStorage.setItem(LAYOUT_KEYS.theme, theme)
      await visit('/ember-workbench')
      assert.ok(find('[data-test-workspace-sidebar]'), 'the sidebar')
      assert.strictEqual(find('.kb-bar'), null, 'no dark bar at the top')
      await appWidth('390px')
      const window = boxOf('.kb-shell')
      const bar = findAll('[data-test-menu-bar] a, [data-test-menu-bar] button')
      assert.strictEqual(bar.length, 3, 'the name, the search and the menu')
      for (const control of findAll('.kb-main a, .kb-main button')) {
        const box = boxOf(control)
        if (!box.width) continue
        const name = control.getAttribute('aria-label') ?? control.textContent?.trim()
        assert.true(
          box.left >= window.left - 1 && box.right <= window.right + 1,
          `${name} is whole`,
        )
      }
      assert.strictEqual((find('.kb-shell') as HTMLElement).scrollWidth, 390, 'no side scroll')
      const small = (await audit()).filter(violation => violation.startsWith('color-contrast'))
      assert.deepEqual(small, [], `${theme}: each text has 4.5:1 or more`)
      await resetAppWidth()
    }
    clearLayout()
  })

  test('the app shows no demo notice', async function () {
    backend = new FakeBackend()
    useFakeBackend(this.owner, backend)
    await visit(`/ember-workbench/p/${CODEGEN}`)

    await new PageViewHarness(ember()).isReady.should.equal(true)
    await new DemoNoticeHarness(ember()).should.be.absent()
  })
})
