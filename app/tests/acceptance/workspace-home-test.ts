// The home page of the workspace: the index of the pages in the main column, with one filter; the
// recent changes and the open comments at the side; and no search field of its own (the search is
// in the sidebar).
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { currentURL, find, findAll, visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { setupKb } from '../helpers/kb.ts'
import { appWidth, audit, boxOf, computed, resetAppWidth } from '../helpers/workspace.ts'
import { PagesIndexHarness, PageTreeHarness, RecentChangesHarness } from '../harnesses/home.ts'
import { BEN, CODEGEN, ONE_CONTRACT, fixtureIndex } from '../../fake/fixtures.ts'
import { dateLabel } from 'kb/lib/time'
import { LAYOUT_KEYS } from 'kb/services/layout'

const V2 = { 'kb.viewer-v2': true }

// `Nov 20`, or `Nov 20, 2026` when the test runs in a later year.
const DAY = dateLabel('2026-11-20')

const TITLES = [
  'Codegen from one contract',
  'One contract for the client and the server',
  'Offline writes that always arrive',
]

module('Acceptance | workspace home', function (hooks) {
  setupApplicationTest(hooks)
  hooks.afterEach(resetAppWidth)

  module('signed in', function (hooks) {
    const kb = setupKb(hooks, { flags: V2 })

    test('the index is the page: each page has a row in the main column, in view', async function (assert) {
      await visit('/ember-workbench')
      await appWidth('1440px')
      const index = new PagesIndexHarness(ember())
      await index.title.should.equal('Pages')
      await index.summary.should.equal('3 pages in 2 projects')
      await index.sections.should.deep.equal(['Millwork Codegen, 2 pages', 'Dovetail Sync, 1 page'])
      await index.pages.should.deep.equal(TITLES)

      const main = boxOf('.kb-main')
      const rows = findAll('.kb-main [data-test-page-row]')
      assert.strictEqual(rows.length, 3, 'three rows in the main column')
      for (const row of rows) {
        const box = boxOf(row)
        assert.true(box.top >= main.top && box.bottom <= main.bottom, 'the row is in the window')
        assert.true(box.width > main.width / 2, 'the row is the widest part of the main column')
        assert.strictEqual((row as HTMLElement).offsetHeight, 73, '72px and a line of 1px')
      }
      // A long summary stays on one line, with an ellipsis: the height does not follow the font.
      const about = find('[data-test-page-row-about]') as HTMLElement
      about.textContent = `${about.textContent} `.repeat(4)
      assert.true(about.scrollWidth > about.clientWidth, 'the summary is longer than its column')
      assert.strictEqual((rows[0] as HTMLElement).offsetHeight, 73, 'the row keeps its height')
    })

    test('a row has the board end, the title, what the page is about, the kind, the status and the owner', async function (assert) {
      await visit('/ember-workbench')
      await appWidth('1440px')
      const index = new PagesIndexHarness(ember())
      await index
        .row(0)
        .should.equal(
          'Codegen from one contract One contract drives the schemas, the enums and the validators PRD Draft Ben Okafor',
        )
      await index
        .row(1)
        .should.equal(
          'One contract for the client and the server Part of Codegen from one contract ADR Accepted Ana Lima',
        )
      // The icon is at the left of the title and the description, and it spans the two lines.
      const row = findAll('[data-test-page-row]')[0] as HTMLElement
      const end = boxOf(row.querySelector('svg'))
      const title = boxOf(row.querySelector('[data-test-page-row-title]'))
      const about = boxOf(row.querySelector('[data-test-page-row-about]'))
      assert.true(end.right <= title.left, 'the board end is beside the title')
      assert.true(end.top < title.bottom && end.bottom > about.top, 'it spans the two lines')
      const ends = findAll('[data-test-page-row] svg').map(svg => svg.getAttribute('data-finished'))
      assert.deepEqual(ends, ['false', 'true', 'false'], 'an accepted page has the dark end')
    })

    test('the recent changes and the open comments are at the side of the index', async function (assert) {
      await visit('/ember-workbench')
      await appWidth('1440px')
      await new RecentChangesHarness(ember()).changes.should.deep.equal([
        `Codegen from one contract First version, Ben Okafor, ${DAY}`,
        `Offline writes that always arrive First version, Ben Okafor, ${DAY}`,
        `One contract for the client and the server First version, Ben Okafor, ${DAY}`,
      ])
      const list = boxOf('[data-test-pages-index]')
      const side = boxOf('[data-test-home-side]')
      assert.true(side.left >= list.right - 1, 'the side is at the right of the index')
      assert.strictEqual((find('[data-test-home-side]') as HTMLElement).offsetWidth, 280)
      await new PagesIndexHarness(ember()).openComments.should.equal(
        'None. Select text in any page to start one.',
      )
    })

    test('the side lists the open threads, and a thread opens in its page', async function (assert) {
      const thread = kb.backend.seedThread({
        page: CODEGEN,
        anchor: { section: 'summary', exact: 'the same contract' },
        author: BEN,
        comments: [{ author: BEN, body: 'Which one?' }],
      })
      await visit('/ember-workbench')
      const index = new PagesIndexHarness(ember())
      await index.openComments.should.equal(
        '“the same contract” Codegen from one contract, Ben Okafor',
      )
      await index.openThread(0)
      assert.strictEqual(currentURL(), `/ember-workbench/p/${CODEGEN}?thread=${thread}`)
    })

    test('the home page has no search field: the one search is in the sidebar', async function (assert) {
      await visit('/ember-workbench')
      assert.strictEqual(findAll('.kb-main input').length, 0, 'no field in the main column')
      assert.strictEqual(findAll('[data-test-palette-open]').length, 1, 'one search button')
      assert.ok(find('.kb-sidebar [data-test-palette-open]'), 'in the sidebar')
      await new PageTreeHarness(ember()).pages.should.include(`↳ ${TITLES[1]}`)
      assert.strictEqual(findAll('[data-test-tree]').length, 1, 'the tree is in the sidebar only')
    })

    test('a filter shows its pages, and says that it is on', async function (assert) {
      await visit('/ember-workbench')
      const index = new PagesIndexHarness(ember())
      await index.filters.should.deep.equal(['All 3', 'Drafts 2', 'Accepted 1', 'PRDs 2', 'ADRs 1'])
      await index.activeFilter.should.equal('All 3')
      await index.setFilter('Accepted 1')
      await index.activeFilter.should.equal('Accepted 1')
      await index.pages.should.deep.equal([TITLES[1]])
      await index.sections.should.deep.equal(['Millwork Codegen, 1 page'])
      await index.setFilter('PRDs 2')
      await index.pages.should.deep.equal([TITLES[0], TITLES[2]])
      await index.setFilter('All 3')
      await index.pages.should.deep.equal(TITLES)
      await index.open(1)
      assert.strictEqual(currentURL(), `/ember-workbench/p/${ONE_CONTRACT}`)
    })

    test('New note opens the form of a note', async function (assert) {
      await visit('/ember-workbench')
      await new PagesIndexHarness(ember()).newNote()
      assert.strictEqual(currentURL(), '/ember-workbench/notes/new')
    })

    test('on a phone, the index has the full width, the last change is a line at the end, and each control is 44px', async function (assert) {
      await visit('/ember-workbench')
      await appWidth('390px')
      const index = new PagesIndexHarness(ember())
      await index.pages.should.deep.equal(TITLES)
      await index.lastChange.should.equal(`3 pages changed on ${DAY}`)
      const line = boxOf('[data-test-last-change]')
      assert.true(line.bottom <= boxOf('.kb-main').bottom + 1, 'the line is in the window')
      assert.strictEqual(computed('[data-test-home-side]', 'display'), 'none', 'no side')
      const home = find('[data-test-home]') as HTMLElement
      assert.true(home.scrollWidth <= 390, `the page is ${home.scrollWidth}px wide`)
      const shown = findAll('.kb-home-v2 a, .kb-home-v2 button').filter(
        element => element.getClientRects().length > 0,
      ) as HTMLElement[]
      // The link of a row is as big as the row: a tap on the corner of the row hits it.
      const target = (element: HTMLElement) => element.closest<HTMLElement>('.kb-row') ?? element
      for (const link of shown.filter(element => element.matches('.kb-row-link'))) {
        const row = boxOf(target(link))
        assert.strictEqual(document.elementFromPoint(row.left + 4, row.bottom - 4), link)
      }
      assert.deepEqual(
        shown.filter(element => target(element).offsetHeight < 44).map(e => e.textContent),
        [],
        'each control is 44px or more',
      )
      assert.deepEqual(
        shown
          .filter(element => element.matches('[aria-pressed]'))
          .map(element => element.textContent?.replace(/\s+/g, ' ').trim()),
        ['All 3', 'Drafts 2', 'Accepted 1'],
      )
    })

    test('axe finds no violation on a phone and with a filter on, in both themes', async function (assert) {
      for (const theme of ['light', 'dark']) {
        localStorage.setItem(LAYOUT_KEYS.theme, theme)
        await visit('/ember-workbench')
        await new PagesIndexHarness(ember()).setFilter('Drafts 2')
        assert.deepEqual(await audit(), [], theme)
        await appWidth('390px')
        assert.deepEqual(await audit(), [], `${theme}, on a phone`)
        await resetAppWidth()
      }
    })
  })

  module('signed out', function (hooks) {
    setupKb(hooks, { me: null, flags: V2 })

    test('the index shows, with no New note and no comments', async function (assert) {
      await visit('/ember-workbench')
      await new PagesIndexHarness(ember()).pages.should.deep.equal(TITLES)
      assert.strictEqual(find('[data-test-home-new-note]'), null)
      assert.strictEqual(find('[data-test-home-comments]'), null)
    })
  })

  module('a team with no pages', function (hooks) {
    setupKb(hooks, { flags: V2, index: { ...fixtureIndex(), projects: [], pages: [] } })

    test('the page says that there are no pages yet, and shows no filter', async function (assert) {
      await visit('/ember-workbench')
      await new PagesIndexHarness(ember()).emptyTitle.should.equal('No pages yet')
      assert.strictEqual(find('[data-test-page-filter]'), null)
    })
  })
})
