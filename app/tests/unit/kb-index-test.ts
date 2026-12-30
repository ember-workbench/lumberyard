import { module, test } from 'qunit'
import { OTHER_GROUP, buildTree, pageIdAt, searchDocs } from 'kb/lib/kb-index'
import { CODEGEN, OFFLINE, ONE_CONTRACT, fixtureIndex } from '../../fake/fixtures.ts'

module('Unit | kb-index', function () {
  test('the tree has the projects, their groups, and each child under its parent', function (assert) {
    const tree = buildTree(fixtureIndex())
    assert.deepEqual(
      tree.map(p => p.project.slug),
      ['millwork', 'dovetail'],
    )
    const millwork = tree[0]
    assert.deepEqual(
      millwork?.groups.map(g => g.title),
      ['Codegen'],
    )
    const roots = millwork?.groups[0]?.pages ?? []
    assert.deepEqual(
      roots.map(node => node.page.id),
      [CODEGEN],
      'the ADR is not a root',
    )
    assert.deepEqual(
      roots[0]?.children.map(node => node.page.id),
      [ONE_CONTRACT],
    )
    assert.strictEqual(millwork?.count, 2)
  })

  test('a page that no group lists goes to the other pages', function (assert) {
    const index = fixtureIndex()
    const dovetail = index.projects[1]
    if (dovetail) dovetail.groups = []
    const tree = buildTree(index)
    assert.deepEqual(
      tree[1]?.groups.map(g => [g.id, g.title]),
      [[OTHER_GROUP, 'Pages']],
    )
    assert.deepEqual(
      tree[1]?.groups[0]?.pages.map(n => n.page.id),
      [OFFLINE],
    )
  })

  test('a group shows each page of its project one time, and no other page', function (assert) {
    const index = fixtureIndex()
    const [millwork] = index.projects
    const codegen = index.pages.find(p => p.id === CODEGEN)
    if (!millwork || !codegen) throw new Error('The fixture has no Millwork.')
    codegen.parent = CODEGEN
    millwork.groups = [
      { id: 'a', title: 'First', summary: 'S', pages: [CODEGEN, 'gone/prd/x', OFFLINE, CODEGEN] },
      { id: 'b', title: 'Second', summary: '', pages: [CODEGEN] },
    ]
    const extra = { ...codegen, id: 'millwork/prd/extra', parent: 'dovetail/prd/none' }
    index.pages.push(extra)
    const tree = buildTree(index)[0]
    assert.deepEqual(
      tree?.groups.map(g => [g.id, g.title, g.summary, g.pages.map(n => n.page.id)]),
      [
        ['a', 'First', 'S', [CODEGEN]],
        [OTHER_GROUP, 'Other pages', '', ['millwork/prd/extra']],
      ],
      'a page that is its own parent is a root; the empty group does not show',
    )
    assert.strictEqual(tree?.count, 3)
  })

  test('the search has a document for each page and each section', function (assert) {
    const docs = searchDocs(fixtureIndex())
    const queue = docs.find(doc => doc.id === `${OFFLINE}#queue`)
    assert.deepEqual(queue, {
      id: `${OFFLINE}#queue`,
      page: OFFLINE,
      section: 'queue',
      title: 'The write queue',
      pageTitle: 'Offline writes that always arrive',
      project: 'Dovetail',
      kind: 'prd',
      summary: '',
    })
    assert.strictEqual(docs.filter(doc => doc.section === '').length, 3)
  })

  test('a link of a page goes to the page that it names', function (assert) {
    const index = fixtureIndex()
    assert.strictEqual(pageIdAt(index, `/api/pages/${OFFLINE}`), OFFLINE, 'a path of the server')
    assert.strictEqual(
      pageIdAt(index, `/api/lumberyard/api/orgs/acme/pages/${OFFLINE}`),
      OFFLINE,
      'a path of the server behind the prefix of a host app',
    )
    assert.strictEqual(
      pageIdAt(index, '../../prd/2026-11-20-codegen/index.html', ONE_CONTRACT),
      CODEGEN,
      'a relative link',
    )
    assert.strictEqual(
      pageIdAt(
        index,
        'https://example.com/dovetail/docs/prd/2026-10-01-offline-sync/index.html#queue',
      ),
      OFFLINE,
      'the public URL of a page',
    )
    assert.strictEqual(pageIdAt(index, 'https://other.example/'), null, 'another site')
    assert.strictEqual(pageIdAt(index, '/api/pages/nope/adr/1'), null, 'no such page')
    const start = performance.now()
    assert.strictEqual(pageIdAt(index, `${'/api/pages/x'.repeat(20_000)}%0A`), null)
    assert.true(performance.now() - start < 500, 'a long link does not stop the tab')
  })

  test('a link that is not a URL, or has a bad escape, does not stop the search', function (assert) {
    const index = fixtureIndex()
    assert.strictEqual(pageIdAt(index, 'http://'), null)
    assert.strictEqual(pageIdAt(index, '/docs/%E0%A4%A/index.html'), null)
    const [first] = index.pages
    if (first) first.url = 'http://['
    assert.strictEqual(
      pageIdAt(index, 'https://example.com/dovetail/docs/prd/2026-10-01-offline-sync/'),
      OFFLINE,
      'a page with a bad URL is left out',
    )
  })

  test('a key that two projects have goes to the project of the page of the link', function (assert) {
    const index = fixtureIndex()
    const offline = index.pages.find(p => p.id === OFFLINE)
    const codegen = index.pages.find(p => p.id === CODEGEN)
    if (!offline || !codegen) throw new Error('The fixture has no page.')
    offline.key = codegen.key
    const link = `/x/${codegen.key}/index.html`
    assert.strictEqual(pageIdAt(index, link, OFFLINE), OFFLINE)
    assert.strictEqual(pageIdAt(index, link, ONE_CONTRACT), CODEGEN)
    assert.strictEqual(pageIdAt(index, link), CODEGEN, 'with no page, the first one')
    assert.strictEqual(pageIdAt(index, `/${codegen.key}`), CODEGEN)
    assert.strictEqual(pageIdAt(index, `/api/orgs/acme/pages/${OFFLINE}`), OFFLINE)
  })

  test('the public URL of a page with a space or an accent in its folder is found', function (assert) {
    const index = fixtureIndex()
    const page = index.pages.find(p => p.id === OFFLINE)
    if (page) page.url = 'https://example.com/docs/Écrire hors ligne/index.html'
    for (const link of [
      'https://example.com/docs/Écrire hors ligne/',
      'https://example.com/docs/%C3%89crire%20hors%20ligne/index.html#queue',
    ])
      assert.strictEqual(pageIdAt(index, link), OFFLINE, link)
  })
})
