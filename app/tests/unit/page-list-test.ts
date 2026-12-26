// The list of the home page (lib/page-list.ts): the filters with their counts, the sections, what a
// row says about its page, and the last change.
import { module, test } from 'qunit'
import { buildTree } from 'kb/lib/kb-index'
import type { KbIndex } from 'kb/lib/kb-index'
import { filterOf, filtersOf, lastChange, oneLine, sectionsOf, summaryOf } from 'kb/lib/page-list'
import { fixtureIndex } from '../../fake/fixtures.ts'

/** The fixture index with a second group in Millwork: the ADR is in it, with no parent. */
function twoGroups(): KbIndex {
  const index = fixtureIndex()
  const [millwork] = index.projects
  const adr = index.pages[1]
  if (!millwork || !adr) throw new Error('The fixture has no Millwork.')
  adr.parent = null
  millwork.groups[0]?.pages.pop()
  millwork.groups.push({ id: 'rules', title: 'Rules', summary: '', pages: [adr.id] })
  return index
}

module('Unit | page list', function () {
  test('a filter with no page is not in the list, and the counts are of all the pages', function (assert) {
    const { pages } = fixtureIndex()
    const names = (list: typeof pages) =>
      filtersOf(list).map(({ filter, count }) => `${filter.label} ${count}`)
    assert.deepEqual(names(pages), ['All 3', 'Drafts 2', 'Accepted 1', 'PRDs 2', 'ADRs 1'])
    assert.deepEqual(names(pages.slice(0, 1)), ['All 1', 'Drafts 1', 'PRDs 1'])
    assert.deepEqual(names([]), [])
    assert.strictEqual(filterOf('gone').id, 'all', 'an unknown filter shows each page')
  })

  test('one group is in the head of its project; more groups have a title each', function (assert) {
    const about = (index: KbIndex) =>
      sectionsOf(buildTree(index), filterOf('all')).map(s => [s.about, s.groups.map(g => g.title)])
    assert.deepEqual(about(fixtureIndex()), [
      ['Codegen, 2 pages', ['']],
      ['Sync, 1 page', ['']],
    ])
    assert.deepEqual(about(twoGroups())[0], ['2 groups, 2 pages', ['Codegen', 'Rules']])
  })

  test('a row says the summary of its page, or the page that it is a part of', function (assert) {
    const [millwork] = sectionsOf(buildTree(fixtureIndex()), filterOf('all'))
    assert.deepEqual(
      millwork?.groups[0]?.rows.map(row => [row.about, row.finished]),
      [
        ['One contract drives the schemas, the enums and the validators', false],
        ['Part of Codegen from one contract', true],
      ],
    )
  })

  test('one sentence has no full stop; more sentences keep each one', function (assert) {
    assert.strictEqual(oneLine('The write queue.'), 'The write queue')
    assert.strictEqual(oneLine('It waits. Then it goes.'), 'It waits. Then it goes.')
    assert.strictEqual(oneLine('Why?'), 'Why?')
  })

  test('the summary counts the pages and their projects', function (assert) {
    const { pages } = fixtureIndex()
    assert.strictEqual(summaryOf(pages), '3 pages in 2 projects')
    assert.strictEqual(summaryOf(pages.slice(2)), '1 page in 1 project')
  })

  test('the last change is the newest day, with the pages that changed on it', function (assert) {
    const { pages } = fixtureIndex()
    assert.deepEqual(lastChange(pages), { date: '2026-11-20', pages: '3 pages' })
    pages[0]?.changes.push({ date: '2026-12-01', author: 'Ana Lima', change: 'Goals' })
    assert.deepEqual(lastChange(pages), { date: '2026-12-01', pages: '1 page' })
    assert.strictEqual(lastChange([]), null)
  })
})
