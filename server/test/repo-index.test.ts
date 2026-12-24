// The index of one repo (PRD FR-4, WI-4): the config of Skillsaw, the files to keep, the pages,
// and the tree of `skillsaw tree` (groups, place, cited parents and the order).
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { describe, it } from 'node:test'
import { RepoError, configOf, keepOf, noTree, repoIndex, shortSummary } from '../src/repo-index.ts'
import type { RepoIndex } from '../src/repo-index.ts'
import { pageHtml } from './skillsaw-pages.ts'
import type { PageSpec } from './skillsaw-pages.ts'

const REF = { repo: 'Acme-Labs/billing-api', project: 'billing-api' }
const BLOB = 'https://github.com/Acme-Labs/billing-api/blob/HEAD'

const INVOICES = 'one-pager/2026-10-01-invoices'
const REFUNDS = 'one-pager/2026-09-01-refunds'
const PRD = 'prd/2026-10-05-invoices'
const LEDGER = 'adr/0001-ledger'
const QUEUE = 'adr/0002-queue'
const TOUR = 'walkthrough/2026-11-01-tour'
const TRIAGE = 'triage/run-1'
const QUALITY = 'quality/2026-11-02'

const TREE = {
  title: 'Billing API',
  owner: 'Ana',
  groups: [
    { id: 'core', title: 'Core', summary: 'The core of billing.' },
    { id: 'empty', title: 'Empty' },
  ],
  place: {
    [INVOICES]: { group: 'core', order: 1 },
    [REFUNDS]: { group: 'core', order: 2 },
    [QUEUE]: { parent: REFUNDS },
  },
  published: {
    [PRD]: { url: 'https://claude.ai/artifact/prd-1', hash: 'x' },
    tree: { url: 'https://claude.ai/artifact/tree-1', hash: 'y' },
  },
}

const PAGES: Record<string, PageSpec> = {
  'docs/one-pagers/2026-10-01-invoices/index.html': {
    title: 'Invoices',
    created: '2026-10-01',
    lead: 'An invoice each month, e.g. on the first day. More text here.',
  },
  'docs/one-pagers/2026-09-01-refunds/index.html': { title: 'Refunds', created: '2026-09-01' },
  'docs/prd/2026-10-05-invoices/index.html': {
    title: 'Invoices PRD',
    status: 'In review',
    state: 'review',
    owner: 'Bo',
    created: '2026-10-05',
    cites: ['../../one-pagers/2026-10-01-invoices/index.html'],
    sections: [
      ['summary', 'Summary'],
      ['goals', 'Goals'],
    ],
    changes: [['2026-10-05', 'Bo', 'First version']],
  },
  'docs/adr/0001-ledger/index.html': {
    title: 'ADR-0001: A ledger',
    created: '2026-10-07',
    cites: ['../../prd/2026-10-05-invoices/'],
  },
  'docs/adr/0002-queue/index.html': {
    title: 'ADR-0002: A queue',
    created: '2026-10-08',
    cites: ['../../prd/2026-10-05-invoices/index.html'],
  },
  'docs/walkthroughs/2026-11-01-tour/index.html': {
    title: 'A tour',
    created: '2026-11-01',
    cites: ['../../adr/0001-ledger/index.html', 'https://example.com/x'],
  },
  'docs/triage/run-1/index.html': {
    title: 'Triage 1',
    created: '2026-11-05',
    project: 'https://linear.app/acme/project/payments-platform-0a1b2c3d4e5f',
  },
  'docs/quality/2026-11-02/index.html': {
    title: 'Quality',
    changes: [
      ['2026-11-03', 'Bo', 'Second'],
      ['2026-11-02', 'Bo', 'First'],
    ],
  },
  'docs/adr/not-a-page/index.html': { title: 'Notes', noStatus: true },
}

function filesOf(
  pages: Record<string, PageSpec>,
  extra: Record<string, string> = {},
): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>()
  for (const [path, spec] of Object.entries(pages)) files.set(path, Buffer.from(pageHtml(spec)))
  for (const [path, text] of Object.entries(extra)) files.set(path, Buffer.from(text))
  return files
}

const billing = (extra: Record<string, string> = {}, config = configOf(null)): RepoIndex =>
  repoIndex(REF, config, filesOf(PAGES, { 'docs/tree.json': JSON.stringify(TREE), ...extra }))

/** The tree as text: one line for each page, with two spaces for each level. */
function outline(index: RepoIndex): string[] {
  const lines: string[] = []
  const depth = (id: string): number => {
    const parent = index.pages.find(p => p.id === id)?.parent
    return parent ? 1 + depth(parent) : 0
  }
  for (const group of index.project.groups) {
    lines.push(`# ${group.title}`)
    for (const id of group.pages)
      lines.push(`${'  '.repeat(depth(id))}${id.slice(REF.project.length + 1)}`)
  }
  return lines
}

describe('the config of a repo', () => {
  it('has the folders of Skillsaw with no config', () => {
    const config = configOf(null)
    assert.equal(config.docs.adr, 'docs/adr')
    assert.equal(config.docs['one-pager'], 'docs/one-pagers')
    assert.equal(config.docs['design-review'], 'docs/design-reviews')
    assert.equal(config.tree, 'docs')
    assert.equal(config.pagesUrl, '')
  })

  it('puts a kind with no folder next to the given ones, and the tree above them', () => {
    const config = configOf(
      JSON.stringify({
        docs: { adr: 'site/decisions', prd: './site/prd/' },
        tracker: { pagesUrl: 'https://acme.github.io/billing/' },
      }),
    )
    assert.equal(config.docs.adr, 'site/decisions')
    assert.equal(config.docs.prd, 'site/prd')
    assert.equal(config.docs['one-pager'], 'site/one-pagers')
    assert.equal(config.tree, 'site')
    assert.equal(config.pagesUrl, 'https://acme.github.io/billing')
    assert.equal(configOf('{"docs":{"tree":"kb"}}').tree, 'kb')
  })

  it('refuses bad JSON and a folder out of the repo', () => {
    assert.throws(() => configOf('nope'), RepoError)
    assert.throws(() => configOf('[]'), /not an object/)
    assert.throws(
      () => configOf('{"docs":{"adr":"../other"}}'),
      (error: unknown) =>
        error instanceof RepoError &&
        error.message === '.skillsaw/config.json: docs.adr must be a path inside the repo',
    )
    assert.throws(() => configOf('{"docs":{"tree":"/etc"}}'), RepoError)
  })

  it('reads the livery block, and drops each colour that is not #rrggbb (FR-11)', () => {
    assert.equal(configOf(null).livery, null)
    assert.equal(configOf('{"docs":{}}').livery, null)
    assert.deepEqual(
      configOf(
        JSON.stringify({
          livery: {
            name: '  Acme Labs ',
            accent: '#2F5BD3',
            accentDark: '#8fb0ff',
            logo: 'assets/logo.svg',
            paper: '#f2f4f8',
          },
        }),
      ).livery,
      { name: 'Acme Labs', accent: '#2f5bd3', accentDark: '#8fb0ff', logo: 'assets/logo.svg' },
    )
    assert.deepEqual(
      configOf(
        JSON.stringify({
          livery: { name: 'Acme', accent: 'red', accentDark: '#8fb0f', logo: '../x.svg' },
        }),
      ).livery,
      { name: 'Acme' },
    )
    assert.deepEqual(configOf('{"livery":{"accent":"#123456"}}').livery, { accent: '#123456' })
  })

  it('has no livery when the block has no good value, and cuts a long name to 40 characters', () => {
    assert.equal(configOf('{"livery":{"accent":"blue","name":"  "}}').livery, null)
    assert.equal(configOf('{"livery":"#8a5a2b"}').livery, null)
    for (const name of ['\\u202eAcme', 'Ac\\u200bme', 'Acme\\u0085', '\\ufeffAcme'])
      assert.equal(configOf(`{"livery":{"name":"${name}"}}`).livery, null, name)
    assert.deepEqual(configOf('{"livery":{"name":"A\\u0000B","accent":"#123456"}}').livery, {
      accent: '#123456',
    })
    assert.equal(
      configOf(JSON.stringify({ livery: { name: 'x'.repeat(60) } })).livery?.name,
      'x'.repeat(40),
    )
  })

  it('keeps the logo file of the livery too (FR-11)', () => {
    const keep = keepOf(configOf('{"livery":{"logo":"brand/logo.svg"}}'))
    assert.equal(keep('brand/logo.svg'), true)
    assert.equal(keep('brand/other.svg'), false)
  })

  it('keeps only the pages, tree.json, links.json and the tree page', () => {
    const keep = keepOf(configOf(null))
    for (const path of [
      'docs/tree.json',
      'docs/links.json',
      'docs/index.html',
      'docs/adr/0001-x/index.html',
      'docs/one-pagers/a/index.html',
    ])
      assert.equal(keep(path), true, path)
    for (const path of [
      'docs/adr/index.html',
      'docs/adr/0001-x/style.css',
      'docs/adr/a/b/index.html',
      'src/index.html',
      'README.md',
    ])
      assert.equal(keep(path), false, path)
  })
})

describe('the index of a repo', () => {
  it('lays out the tree of skillsaw tree: groups, place, cited parents and the order', () => {
    const index = billing()
    assert.deepEqual(outline(index), [
      '# Core',
      INVOICES,
      `  ${PRD}`,
      `    ${LEDGER}`,
      `      ${TOUR}`,
      REFUNDS,
      `  ${QUEUE}`,
      '# Payments platform',
      TRIAGE,
      '# Not placed',
      QUALITY,
    ])
    assert.deepEqual(
      index.project.groups.map(g => [g.id, g.summary]),
      [
        ['core', 'The core of billing.'],
        ['project-payments-platform', ''],
        ['', ''],
      ],
      'an empty group is not there',
    )
    assert.equal(index.pages.find(p => p.key === TRIAGE)?.group, 'Payments platform')
  })

  it('reads the fields of each page', () => {
    const index = billing()
    const prd = index.pages.find(p => p.key === PRD)
    const path = 'docs/prd/2026-10-05-invoices/index.html'
    const bytes = Buffer.from(pageHtml(PAGES[path] as PageSpec))
    assert.deepEqual(prd, {
      id: `billing-api/${PRD}`,
      project: 'billing-api',
      key: PRD,
      kind: 'prd',
      title: 'Invoices PRD',
      status: 'In review',
      state: 'review',
      owner: 'Bo',
      summary: 'The Summary.',
      date: '2026-10-05',
      url: 'https://claude.ai/artifact/prd-1',
      parent: `billing-api/${INVOICES}`,
      group: 'Core',
      sections: [
        { id: 'summary', title: 'Summary' },
        { id: 'goals', title: 'Goals' },
        { id: 'changelog', title: 'Changelog' },
      ],
      sha256: createHash('sha256').update(bytes).digest('hex'),
      changes: [{ date: '2026-10-05', author: 'Bo', change: 'First version' }],
    })
    assert.equal(index.sources.get(`billing-api/${PRD}`)?.path, path)
    assert.equal(index.sources.get(`billing-api/${PRD}`)?.html, bytes.toString())
    const invoices = index.pages.find(p => p.key === INVOICES)
    assert.equal(invoices?.summary, 'An invoice each month, e.g. on the first day.')
    assert.equal(invoices?.url, `${BLOB}/docs/one-pagers/2026-10-01-invoices/index.html`)
    assert.equal(index.pages.find(p => p.key === QUALITY)?.date, '')
    assert.equal(index.pages.length, 8, 'a page with no status is not a Skillsaw page')
  })

  it('gives the project its name, its links and links.json', () => {
    const links = { version: 1, tracker: null, issues: {}, items: {}, pages: {} }
    const index = billing({ 'docs/links.json': JSON.stringify(links) })
    assert.deepEqual(
      { ...index.project, groups: undefined },
      {
        slug: 'billing-api',
        repo: 'Acme-Labs/billing-api',
        name: 'Billing API',
        docs: 'https://github.com/Acme-Labs/billing-api/tree/HEAD/docs',
        pagesUrl: '',
        kb: 'https://claude.ai/artifact/tree-1',
        problem: '',
        groups: undefined,
      },
    )
    assert.deepEqual(index.links, links)
    assert.equal(billing({ 'docs/links.json': '{"version":2}' }).links, null)
  })

  it('encodes the name of a page folder in its URL', () => {
    const files = filesOf(
      { 'docs/adr/0003-c#/index.html': { title: 'C#' } },
      { 'docs/tree.json': JSON.stringify(TREE) },
    )
    const urlOf = (config: ReturnType<typeof configOf>) =>
      repoIndex(REF, config, files).pages[0]?.url
    assert.equal(urlOf(configOf(null)), `${BLOB}/docs/adr/0003-c%23/index.html`)
    const pagesUrl = 'https://acme.example/kb'
    assert.equal(
      urlOf(configOf(JSON.stringify({ tracker: { pagesUrl } }))),
      `${pagesUrl}/docs/adr/0003-c%23/index.html`,
    )
  })

  it('links the pages under tracker.pagesUrl', () => {
    const config = configOf('{"tracker":{"pagesUrl":"https://acme.github.io/billing/"}}')
    const tree = { ...TREE, published: {} }
    const index = repoIndex(
      REF,
      config,
      filesOf(PAGES, {
        'docs/tree.json': JSON.stringify(tree),
        'docs/index.html': '<meta name="skillsaw:tree" content="1">',
      }),
    )
    assert.equal(
      index.pages.find(p => p.key === PRD)?.url,
      'https://acme.github.io/billing/docs/prd/2026-10-05-invoices/index.html',
    )
    assert.equal(index.project.kb, 'https://acme.github.io/billing/docs/index.html')
    assert.equal(index.project.pagesUrl, 'https://acme.github.io/billing')
  })

  it('breaks a loop of manual parents at its last manual link', () => {
    const tree = {
      ...TREE,
      place: { [LEDGER]: { parent: QUEUE }, [QUEUE]: { parent: LEDGER } },
    }
    const pages = {
      'docs/adr/0001-ledger/index.html': { title: 'Ledger', created: '2026-10-07' },
      'docs/adr/0002-queue/index.html': { title: 'Queue', created: '2026-10-08' },
    }
    const index = repoIndex(
      REF,
      configOf(null),
      filesOf(pages, { 'docs/tree.json': JSON.stringify(tree) }),
    )
    assert.deepEqual(outline(index), ['# Not placed', QUEUE, `  ${LEDGER}`])
  })

  it('has no pages and says why with no tree.json', () => {
    const index = repoIndex(REF, configOf(null), filesOf(PAGES))
    assert.equal(index.pages.length, 0)
    assert.equal(index.project.name, 'billing-api')
    assert.equal(index.project.problem, noTree('docs/tree.json'))
    assert.equal(
      index.project.problem,
      'The repo has no Skillsaw knowledge base: there is no docs/tree.json.',
    )
  })

  it('refuses a bad tree.json', () => {
    assert.throws(
      () => billing({ 'docs/tree.json': '{"groups":"x"}' }),
      (error: unknown) =>
        error instanceof RepoError &&
        error.message === 'docs/tree.json: groups must be a list of { id, title }',
    )
    assert.throws(() => billing({ 'docs/tree.json': '{' }), /docs\/tree.json is not valid JSON/)
  })
})

describe('the summary of a page', () => {
  it('is the first sentence, with at most 200 characters', () => {
    assert.equal(shortSummary('Use e.g. a queue. Then more.'), 'Use e.g. a queue.')
    assert.equal(shortSummary('  One   line\n with  spaces  '), 'One line with spaces')
    const long = shortSummary(`${'word '.repeat(60)}end.`)
    assert.ok(long.length <= 200 && long.endsWith('…'), long)
  })
})
