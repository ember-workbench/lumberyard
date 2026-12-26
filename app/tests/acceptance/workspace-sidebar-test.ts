// The sidebar of the workspace (PRD FR-2, FR-7): it takes the place of the bar, and collapses
// to an icon rail. The tests of the parts of the bar (flags, inbox, teams) run with it too.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { currentURL, find, findAll, settled, visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { setupKb } from '../helpers/kb.ts'
import { boxOf, computed } from '../helpers/workspace.ts'
import { TeamListHarness, TeamMenuHarness, WorkspaceSidebarHarness } from '../harnesses/app.ts'
import { PageViewHarness } from '../harnesses/page.ts'
import { BEN, CODEGEN, ONE_CONTRACT } from '../../fake/fixtures.ts'
import { LAYOUT_KEYS } from 'kb/services/layout'
import type LayoutService from 'kb/services/layout'

const V2 = { 'kb.viewer-v2': true }

module('Acceptance | workspace sidebar', function (hooks) {
  setupApplicationTest(hooks)

  module('signed in', function (hooks) {
    const kb = setupKb(hooks, { flags: V2 })

    test('the sidebar has the links, the user and the sync state, and the app has no bar', async function (assert) {
      await visit('/ember-workbench')
      const side = new WorkspaceSidebarHarness(ember())
      await side.links.should.deep.equal(['Pages', 'Comments', 'Notes'])
      await side.user.should.equal('Ana Lima')
      await side.pagesCount.should.equal('3')
      await side.sync.should.equal('Saved')
      await side.hasInbox.should.equal(true)
      assert.strictEqual(find('[data-test-app-header]'), null, 'the app has no bar')
      assert.strictEqual(
        computed('.kb-sidebar', 'background-color'),
        'rgb(244, 243, 240)',
        'the sidebar has the --ly-paper colour (FR-1)',
      )
    })

    test('the Comments link counts the open threads, and the count is live', async function (assert) {
      const thread = (exact: string, state?: 'resolved') =>
        kb.backend.seedThread({
          page: CODEGEN,
          anchor: { section: 'summary', exact },
          author: BEN,
          comments: [{ author: BEN, body: `About ${exact}` }],
          ...(state ? { state } : {}),
        })
      thread('the same contract')
      thread('the schemas, the enums and the validators')
      thread('Each app writes', 'resolved')
      await visit('/ember-workbench')
      const side = new WorkspaceSidebarHarness(ember())
      await side.commentsCount.should.equal('2 open')
      assert.true(
        kb.backend.requests.includes('GET /api/orgs/ember-workbench/threads?state=open'),
        'the sidebar loads the open threads',
      )
      // Ben starts a thread, then resolves it: the count follows, with no new load.
      const ben = await kb.client(BEN)
      const id = await ben.startThread(
        ONE_CONTRACT,
        {
          section: 'decision',
          exact: 'We keep one contract in the repo.',
          prefix: 'Decision ',
          suffix: ' The client and the server gener',
          pageHash: `sha-${ONE_CONTRACT}-1`,
        },
        'Which repo?',
      )
      await side.commentsCount.should.equal('3 open')
      await ben.setState(id, 'resolved')
      await side.commentsCount.should.equal('2 open')
    })

    test('the Comments link shows no count with no open thread', async function () {
      await visit('/ember-workbench')
      await new WorkspaceSidebarHarness(ember()).commentsCount.should.equal('')
    })

    test('the brand has the app and the team, and it is the team menu', async function () {
      await visit('/ember-workbench')
      const side = new WorkspaceSidebarHarness(ember())
      await side.brandName.should.equal('Lumberyard')
      await side.hasBrandButton('Lumberyard Ember Workbench').should.equal(true)
      await new TeamMenuHarness(ember()).name.should.equal('Ember Workbench')
      await new TeamMenuHarness(ember()).open()
      await new TeamListHarness(ember()).current.should.equal('ember-workbench')
    })

    test('the collapse button makes an icon rail, and its links still work (FR-2)', async function (assert) {
      await visit('/ember-workbench')
      const side = new WorkspaceSidebarHarness(ember())
      await side.expanded.should.equal('true')
      await side.toggle()
      await side.isCollapsed.should.equal(true)
      await side.expanded.should.equal('false')
      await side.go('Comments')
      assert.strictEqual(currentURL(), '/ember-workbench/comments')
    })

    test('a collapsed sidebar stays collapsed on the next visit (FR-2)', async function (assert) {
      await visit('/ember-workbench')
      await new WorkspaceSidebarHarness(ember()).toggle()
      assert.strictEqual(localStorage.getItem(LAYOUT_KEYS.sidebar), 'closed')
      await visit('/ember-workbench/notes')
      await new WorkspaceSidebarHarness(ember()).isCollapsed.should.equal(true)
    })

    test('Ctrl+B collapses and opens the sidebar (FR-2)', async function () {
      await visit('/ember-workbench')
      const side = new WorkspaceSidebarHarness(ember())
      await side.press('Control+b')
      await side.isCollapsed.should.equal(true)
      await side.press('Control+b')
      await side.isCollapsed.should.equal(false)
    })

    test('the sidebar moves in 200 ms or less, and the page in the frame does not load again (NFR-2)', async function (assert) {
      await visit(`/ember-workbench/p/${CODEGEN}`)
      await new PageViewHarness(ember()).isReady.should.equal(true)
      const frame = find('[data-test-page-frame]') as HTMLIFrameElement
      const win = frame.contentWindow as Window & { kbMark?: number }
      win.kbMark = 1
      const side = new WorkspaceSidebarHarness(ember())
      await side.toggle()
      await side.isCollapsed.should.equal(true)
      await side.toggle()
      const now = find('[data-test-page-frame]') as HTMLIFrameElement
      assert.strictEqual(now, frame, 'the same frame')
      assert.strictEqual((now.contentWindow as typeof win).kbMark, 1, 'the same document')
      const duration = parseFloat(computed('.kb-side', 'transition-duration'))
      assert.true(duration <= 0.2, `the transition is ${duration}s`)
    })

    test('Ctrl+period does nothing on the home page, where no inspector is', async function (assert) {
      await visit('/ember-workbench')
      await new WorkspaceSidebarHarness(ember()).press('Control+.')
      assert.strictEqual(localStorage.getItem(LAYOUT_KEYS.inspector), null)
    })

    test('the user menu and the search have names that start with their visible text', async function () {
      await visit('/ember-workbench')
      const side = new WorkspaceSidebarHarness(ember())
      await side.hasNamedButton(/^Search ⌘K/).should.equal(true)
      await side.hasNamedButton(/^(AL )?Account of Ana Lima$/).should.equal(true)
    })

    test('each row of the links has an icon and the same box, with 12px at each side', async function (assert) {
      await visit('/ember-workbench')
      const side = find('.kb-sidebar') as HTMLElement
      const inner = side.clientWidth
      const rows = [
        ...findAll('[data-test-nav]'),
        find('[data-test-inbox-button]') as Element,
      ] as HTMLElement[]
      const names = rows.map(row => row.textContent?.replace(/\s+/g, ' ').trim())
      assert.deepEqual(names, ['Pages 3', 'Comments', 'Notes', 'Inbox'])
      const icons = findAll('.kb-side-nav svg').map(icon => boxOf(icon).left)
      assert.strictEqual(icons.length, 4, 'four icons')
      assert.strictEqual(new Set(icons).size, 1, 'in one column')
      for (const row of rows) {
        assert.strictEqual(row.offsetHeight, 32)
        assert.strictEqual(row.offsetWidth, inner - 24, '12px at each side')
      }
      const first = findAll('.kb-side-label').find(label => label.textContent === 'Pages')
      const text = document.createRange()
      text.selectNodeContents(find('[data-test-inbox-button]') as Element)
      const inbox = [...text.getClientRects()].find(rect => rect.width > 0)
      assert.strictEqual(
        Math.round(inbox?.left ?? 0),
        Math.round(boxOf(first ?? null).left),
        'the text of Inbox is in line with the others',
      )
    })

    test('the row of the open page has 12px at each side, and the kinds are 12px in one column', async function (assert) {
      await visit(`/ember-workbench/p/${ONE_CONTRACT}`)
      const side = find('.kb-sidebar') as HTMLElement
      const row = find('[data-test-tree-link][aria-current="page"]') as HTMLElement
      assert.strictEqual(row.offsetWidth, side.clientWidth - 24)
      const scale = boxOf(side).width / side.offsetWidth
      assert.strictEqual(Math.round((boxOf(row).left - boxOf(side).left) / scale), 12)
      const kinds = findAll('.kb-sidebar .kb-kind') as HTMLElement[]
      assert.deepEqual(
        kinds.map(kind => kind.textContent?.trim()),
        ['PRD', 'ADR', 'PRD'],
      )
      for (const kind of kinds) {
        assert.strictEqual(getComputedStyle(kind).fontSize, '12px')
        assert.strictEqual(kind.offsetWidth, 26)
      }
    })

    test('the sync state is one quiet word, and it speaks up when the app is offline', async function (assert) {
      await visit('/ember-workbench')
      const side = new WorkspaceSidebarHarness(ember())
      await side.sync.should.equal('Saved')
      const word = '[data-test-sync]'
      assert.strictEqual(findAll('.kb-side-foot [role="status"]').length, 1, 'one state')
      assert.strictEqual(find('.kb-side-foot [data-status]'), null, 'no dot')
      assert.strictEqual(computed(word, 'font-size'), '12px')
      assert.strictEqual(computed(word, 'color'), 'rgb(91, 91, 91)', 'the muted colour')
      kb.backend.network.set(false)
      await side.sync.should.equal('Offline')
      assert.strictEqual(computed(word, 'color'), 'rgb(160, 90, 18)', 'the warning colour')
      await side.toggle()
      assert.strictEqual(find('.kb-side-foot .kb-offline')?.textContent, 'Offline', 'on the rail')
      kb.backend.network.set(true)
      await side.toggle()
      await side.sync.should.equal('Saved')
    })

    test('the theme button changes the theme, and the choice stays (FR-7)', async function (assert) {
      await visit('/ember-workbench')
      const side = new WorkspaceSidebarHarness(ember())
      const layout = this.owner.lookup('service:layout') as LayoutService
      const other = layout.theme === 'dark' ? 'light' : 'dark'
      await side.themeLabel.should.equal(`Use the ${other} theme`)
      await side.toggleTheme()
      await settled()
      assert.strictEqual(document.documentElement.dataset['theme'], other)
      assert.strictEqual(localStorage.getItem(LAYOUT_KEYS.theme), other)
    })
  })

  module('signed out', function (hooks) {
    setupKb(hooks, { me: null, flags: V2 })

    test('the sidebar has the sign-in, and no inbox and no user', async function (assert) {
      await visit('/ember-workbench')
      const side = new WorkspaceSidebarHarness(ember())
      await side.canSignIn.should.equal(true)
      await side.hasInbox.should.equal(false)
      await side.user.should.equal('')
      await side.brandName.should.equal('Lumberyard')
      assert.strictEqual(find('[data-test-brand]')?.getAttribute('href'), '/ember-workbench')
    })
  })
})
