// The index of each installed tenant (PRD FR-4, WI-4), with two tenants on one server: Acme Labs
// and Globex. Each has a repo `billing-api`, so their page ids are the same: each tenant must
// see its own pages only. The fake GitHub has the repos, their commits and their tarballs.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, beforeEach, describe, it } from 'node:test'
import type { Kb } from '../src/app.ts'
import { createKb } from '../src/app.ts'
import type { Config } from '../src/config.ts'
import { tenantDb } from '../src/db.ts'
import type { Db } from '../src/db.ts'
import { GitHubApp } from '../src/github-app.ts'
import type { KbIndex } from '../src/index-source.ts'
import { noTree } from '../src/repo-index.ts'
import { EMPTY_REPO, NOT_READ, TenantIndexer } from '../src/tenant-index.ts'
import type { TenantIndexerOptions } from '../src/tenant-index.ts'
import { TenantStore } from '../src/tenants.ts'
import type { Tenant } from '../src/tenants.ts'
import type { KbUser } from '../src/types.ts'
import { signatureOf } from '../src/webhook.ts'
import { APP_KEY, FakeAppGitHub } from './fake-github-app.ts'
import { testDb } from './helpers.ts'
import { WEBHOOK_SECRET, sessionOf, testKb } from './kb.ts'
import { pageHtml } from './skillsaw-pages.ts'
import { ANA, BO, CY, anchorOf, commentOp, okData, threadOp } from './world.ts'

const ORIGIN = 'http://kb.test'
const APP_ENV = {
  GITHUB_APP_ID: '12345',
  GITHUB_APP_PRIVATE_KEY: APP_KEY.pem.replace(/\n/g, '\\n'),
  GITHUB_APP_SLUG: 'lumberyard',
}

const ACME = { id: 501, account: { id: 9001, login: 'Acme-Labs', type: 'Organization' } }
const GLOBEX = { id: 601, account: { id: 9002, login: 'Globex', type: 'Organization' } }
const ACME_BILLING = {
  id: 21,
  name: 'billing-api',
  full_name: 'Acme-Labs/billing-api',
  private: true,
}
const ACME_WIDGETS = { id: 22, name: 'widgets', full_name: 'Acme-Labs/widgets', private: true }
const GLOBEX_BILLING = {
  id: 31,
  name: 'billing-api',
  full_name: 'Globex/billing-api',
  private: true,
}

const PRD = 'billing-api/prd/2026-10-05-invoices'
const ADR = 'billing-api/adr/0001-ledger'
const TREE = JSON.stringify({
  title: 'Billing API',
  owner: 'Ana',
  groups: [{ id: 'core', title: 'Core' }],
  place: { 'prd/2026-10-05-invoices': { group: 'core' } },
  published: {},
})

/** The files of a billing repo, with a PRD of this title and an ADR under it. */
const billingFiles = (title: string) => ({
  'README.md': '# Billing\n',
  'docs/tree.json': TREE,
  'docs/prd/2026-10-05-invoices/index.html': pageHtml({
    title,
    created: '2026-10-05',
    lead: `${title}: the plan.`,
  }),
  'docs/prd/2026-10-05-invoices/flow.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  'docs/adr/0001-ledger/index.html': pageHtml({
    title: 'A ledger',
    created: '2026-10-07',
    cites: ['../../prd/2026-10-05-invoices/index.html'],
  }),
  'docs/assets/site.css': 'body { color: black }',
  'src/index.ts': 'export {}\n',
})

let db: Db
let gh: FakeAppGitHub
let kb: Kb
let config: Config
let errors: unknown[]

before(async () => {
  db = await testDb()
})

after(async () => {
  await db.close()
})

beforeEach(async () => {
  gh = new FakeAppGitHub()
  // Each repo is private: a person reads it only with a permission.
  gh.defaultPermission = 'none'
  gh.push('Acme-Labs/billing-api', billingFiles('Acme invoices'))
  gh.push('Acme-Labs/widgets', { 'README.md': '# Widgets\n' })
  gh.push('Globex/billing-api', billingFiles('Globex invoices'))
  ;({ kb, config, errors } = await testKb(db, APP_ENV, { fetch: gh.fetch }))
})

/** A delivery of GitHub, signed with the secret of the test server. */
async function deliver(event: string, payload: unknown, server: Kb = kb) {
  const body = JSON.stringify(payload)
  const response = await server.app.request(`${ORIGIN}/api/github/webhook`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-github-event': event,
      'x-github-delivery': randomUUID(),
      'x-hub-signature-256': signatureOf(WEBHOOK_SECRET, body),
    },
    body,
  })
  return ((await response.json()) as { status?: string }).status
}

const sender = (user: KbUser) => ({ id: Number(user.id.slice(3)), login: user.login })

/** Installs the app on Acme Labs (owner Ana) and on Globex (owner Bo), and waits for the reads. */
async function installBoth() {
  assert.equal(
    await deliver('installation', {
      action: 'created',
      installation: ACME,
      repositories: [ACME_BILLING, ACME_WIDGETS],
      sender: sender(ANA),
    }),
    'installed',
  )
  assert.equal(
    await deliver('installation', {
      action: 'created',
      installation: GLOBEX,
      repositories: [GLOBEX_BILLING],
      sender: sender(BO),
    }),
    'installed',
  )
  await kb.indexer?.idle()
}

const get = (path: string, user: KbUser | null) =>
  kb.app.request(`${ORIGIN}${path}`, { headers: user ? { cookie: sessionOf(user) } : {} })

async function indexOf(org: string, user: KbUser): Promise<KbIndex> {
  const response = await get(`/api/orgs/${org}/index`, user)
  assert.equal(response.status, 200, `the index of ${org}`)
  return (await response.json()) as KbIndex
}

const push = (installation: { id: number }, repo: { id: number }, ref = 'refs/heads/main') =>
  deliver('push', {
    ref,
    installation: { id: installation.id },
    repository: { ...repo, default_branch: 'main' },
  })

const tarballs = () => gh.calls.filter(call => call.includes('/tarball/')).length

describe('the indexer', () => {
  const FILE = [...PRD.split('/'), 'flow.svg']
  let store: TenantStore
  let acme: Tenant
  let seen: unknown[]
  let logs: string[]

  const indexer = (change: Partial<TenantIndexerOptions> = {}) =>
    new TenantIndexer({
      db,
      store,
      app: new GitHubApp({
        appId: '12345',
        privateKey: APP_KEY.pem,
        slug: null,
        fetch: gh.fetch,
      }),
      log: line => void logs.push(line),
      onError: error => void seen.push(error),
      ...change,
    })
  const built = async () => {
    const { rows } = await db.query<{ repo: string }>(
      'select repo from tenant_repos where built is not null order by repo',
    )
    return rows.map(r => r.repo)
  }
  const contents = () => gh.calls.filter(c => c.endsWith('/flow.svg')).length

  beforeEach(async () => {
    store = new TenantStore(db)
    acme = await store.upsertInstalled({
      installationId: 501,
      accountId: 9001,
      account: 'Acme-Labs',
      accountType: 'Organization',
    })
    await store.setRepos(acme.id, [
      { repo: 'Acme-Labs/billing-api', repoId: 21, private: true },
      { repo: 'Acme-Labs/widgets', repoId: 22, private: true },
    ])
    seen = []
    logs = []
  })

  it('reads only the repos that it is asked for, and joins the requests that wait', async () => {
    const some = indexer()
    await some.refresh(acme, [22])
    assert.deepEqual(await built(), ['Acme-Labs/widgets'])
    const runs = [some.refresh(acme, [22]), some.refresh(acme, [21]), some.refresh(acme, [21])]
    assert.equal(runs[0], runs[1], 'the first one waits still')
    await Promise.all(runs)
    await some.idle()
    assert.deepEqual(await built(), ['Acme-Labs/billing-api', 'Acme-Labs/widgets'])
    assert.equal((await some.index(acme)).pages.length, 2)
    assert.deepEqual(seen, [])
  })

  it('reads nothing with no GitHub App, and nothing for a tenant with no active install', async () => {
    const none = indexer({ app: null })
    await none.refresh(acme)
    await none.catchUp()
    const some = indexer()
    await some.refresh({ ...acme, id: 'gh-1' })
    await store.setState(acme.id, 'suspended')
    await some.refresh(acme)
    await store.setState(acme.id, 'active')
    await db.query('update tenants set installation_id = null where id = $1', [acme.id])
    await some.refresh(acme)
    assert.deepEqual(await built(), [])
    assert.deepEqual(gh.calls, [])
    assert.deepEqual(seen, [])
  })

  it('gives each error to onError: a refresh and a catch-up do not reject', async () => {
    const down: Db = { ...db, query: () => Promise.reject(new Error('no database')) }
    const some = indexer({ db: down })
    await some.catchUp()
    await some.idle()
    assert.deepEqual(seen.map(String), ['Error: no database'])
    const failing = indexer({ onIndexed: () => Promise.reject(new Error('no index')) })
    seen = []
    await failing.refresh(acme)
    assert.deepEqual(seen.map(String), ['Error: no index'])
    const { rows } = await db.query<{ index_lease: unknown }>(
      'select index_lease from tenants where id = $1',
      [acme.id],
    )
    assert.equal(rows[0]?.index_lease, null, 'the lease is free')
  })

  it('keeps links.json of a repo', async () => {
    gh.push('Acme-Labs/billing-api', { 'docs/links.json': '{"version":1,"issues":{}}' })
    await indexer().refresh(acme)
    const { rows } = await db.query<{ links: unknown }>(
      'select links from tenant_repos where repo_id = 21',
    )
    assert.deepEqual(rows[0]?.links, { version: 1, issues: {} })
  })

  it('keeps the asset files, also a missing one, and drops the oldest', async () => {
    const some = indexer({ cacheSize: 2 })
    await some.refresh(acme)
    const pages = some.pagesOf(acme)
    assert.equal(await pages.file(FILE), null, 'no file before the index')
    await pages.index()
    assert.ok(await pages.file(FILE))
    assert.ok(await pages.file(FILE))
    assert.equal(contents(), 1)
    const gone = [...PRD.split('/'), 'gone.svg']
    assert.equal(await pages.file(gone), null)
    assert.equal(await pages.file(gone), null)
    assert.equal(gh.calls.filter(c => c.endsWith('/gone.svg')).length, 1)
    await pages.file([...PRD.split('/'), 'other.svg'])
    await pages.file(FILE)
    assert.equal(contents(), 2, 'the oldest went')
    assert.equal(await pages.file(['nothing', 'x.svg']), null)
    assert.equal(await pages.html('nothing'), null)
  })

  it('gives no file with no app or no install, or when GitHub fails, and asks again', async () => {
    const some = indexer()
    await some.refresh(acme)
    const none = indexer({ app: null }).pagesOf(acme)
    await none.index()
    assert.equal(await none.file(FILE), null)
    const pages = some.pagesOf(acme)
    await pages.index()
    const path = '/repos/Acme-Labs/billing-api/contents/docs/prd/2026-10-05-invoices/flow.svg'
    gh.failing.add(path)
    assert.equal(await pages.file(FILE), null)
    assert.equal(seen.length, 1)
    gh.failing.clear()
    await db.query('update tenants set installation_id = null where id = $1', [acme.id])
    assert.equal(await pages.file(FILE), null)
    await db.query('update tenants set installation_id = 501 where id = $1', [acme.id])
    assert.ok(await pages.file(FILE))
  })
})

describe('the index of an installed tenant', () => {
  it('reads each repo of the install: its groups and pages, or why it has none', async () => {
    await installBoth()
    const index = await indexOf('acme-labs', ANA)
    assert.equal(index.name, 'Acme-Labs')
    assert.deepEqual(
      index.projects.map(p => [p.slug, p.name, p.problem, p.groups.map(g => g.title)]),
      [
        ['billing-api', 'Billing API', '', ['Core']],
        ['widgets', 'widgets', noTree('docs/tree.json'), []],
      ],
    )
    assert.deepEqual(
      index.pages.map(p => [p.id, p.title, p.parent]),
      [
        [PRD, 'Acme invoices', null],
        [ADR, 'A ledger', PRD],
      ],
    )
    assert.equal(
      index.pages[0]?.url,
      'https://github.com/Acme-Labs/billing-api/blob/HEAD/docs/prd/2026-10-05-invoices/index.html',
    )
    assert.deepEqual(errors, [])
  })

  it('serves the pages from the database, with the files route as their base', async () => {
    await installBoth()
    const calls = gh.calls.length
    const response = await get(`/api/orgs/acme-labs/pages/${PRD}`, ANA)
    assert.equal(response.status, 200)
    const html = await response.text()
    assert.match(html, /<h1>Acme invoices<\/h1>/)
    // Relative to the URL of the page, so it also works behind the prefix of a host app.
    assert.match(
      html,
      /<base href="\.\.\/\.\.\/\.\.\/files\/~[^/]+\/billing-api\/prd\/2026-10-05-invoices\/">/,
    )
    assert.equal(gh.calls.length, calls, 'a page comes from the database, not from GitHub')
  })

  it('gives the files of a page from GitHub at the commit of the index', async () => {
    await installBoth()
    const svg = await get(
      '/api/orgs/acme-labs/files/billing-api/prd/2026-10-05-invoices/flow.svg',
      ANA,
    )
    assert.equal(svg.status, 200)
    assert.equal(svg.headers.get('content-type'), 'image/svg+xml')
    assert.equal(await svg.text(), '<svg xmlns="http://www.w3.org/2000/svg"/>')
    // The team is private. The page gets its files with no cookie, through the link in its base.
    const pageUrl = `/api/orgs/acme-labs/pages/${PRD}`
    const html = await (await get(pageUrl, ANA)).text()
    const base = /<base href="([^"]*)">/.exec(html)?.[1] ?? ''
    const linked = new URL('flow.svg', new URL(base, `http://kb.test${pageUrl}`)).pathname
    assert.equal((await get(linked, null)).status, 200)
    assert.equal((await get(linked.replace(/~[^/]+\//, ''), null)).status, 404, 'with no link')
    // `../../assets/site.css` of a page: the folder above the docs folders.
    const css = await get('/api/orgs/acme-labs/files/billing-api/assets/site.css', ANA)
    assert.equal(css.status, 200)
    assert.equal(await css.text(), 'body { color: black }')
    const reads = gh.calls.filter(call => call.includes('/contents/docs/')).length
    await get('/api/orgs/acme-labs/files/billing-api/assets/site.css', ANA)
    assert.equal(
      gh.calls.filter(call => call.includes('/contents/docs/')).length,
      reads,
      'the second read comes from the cache',
    )
    for (const path of [
      'billing-api/assets/missing.css',
      'billing-api/prd/2026-10-05-invoices/index.ts',
      'billing-api/.git/config',
      'widgets/README.md',
      'other/x.css',
    ])
      assert.equal(
        (await get(`/api/orgs/acme-labs/files/${path}`, ANA)).status,
        404,
        `no file ${path}`,
      )
    // The download of the tarball has its own token: the app token does not go there.
    assert.ok(gh.downloads.length > 0)
    assert.ok(gh.downloads.every(headers => headers.get('authorization') === null))
  })

  it('opens with the link of a page only the files of its team and its project', async () => {
    gh.push('Acme-Labs/widgets', billingFiles('Widgets'))
    await installBoth()
    const FLOW = 'prd/2026-10-05-invoices/flow.svg'
    /** The link in the base of the invoices page of a project. */
    const linkOf = async (org: string, project: string, user: KbUser) => {
      const page = await get(`/api/orgs/${org}/pages/${project}/prd/2026-10-05-invoices`, user)
      assert.equal(page.status, 200, `${org} ${project}`)
      return /<base href="[^"]*(~[^/"]+)\//.exec(await page.text())?.[1] ?? ''
    }
    const status = async (org: string, link: string, project: string) =>
      (await get(`/api/orgs/${org}/files/${link}/${project}/${FLOW}`, null)).status

    const billing = await linkOf('acme-labs', 'billing-api', ANA)
    const widgets = await linkOf('acme-labs', 'widgets', ANA)
    const globex = await linkOf('globex', 'billing-api', BO)
    // Each file is there, and opens with its own link.
    assert.equal(await status('acme-labs', billing, 'billing-api'), 200)
    assert.equal(await status('acme-labs', widgets, 'widgets'), 200)
    assert.equal(await status('globex', globex, 'billing-api'), 200)

    assert.equal(await status('acme-labs', billing, 'widgets'), 404, 'another project')
    assert.equal(await status('acme-labs', widgets, 'billing-api'), 404, 'another project')
    // The two teams have a project of the same name.
    assert.equal(await status('globex', billing, 'billing-api'), 404, 'another team')
    assert.equal(await status('acme-labs', globex, 'billing-api'), 404, 'another team')
  })

  it('reads a repo again after a push to its default branch', async () => {
    await installBoth()
    const before = (await indexOf('acme-labs', ANA)).pages.find(p => p.id === PRD)
    gh.push('Acme-Labs/billing-api', {
      'docs/prd/2026-10-05-invoices/index.html': pageHtml({
        title: 'Acme invoices, take two',
        created: '2026-10-05',
      }),
    })
    assert.equal(await push(ACME, ACME_BILLING), 'indexing')
    await kb.indexer?.idle()
    const now = (await indexOf('acme-labs', ANA)).pages.find(p => p.id === PRD)
    assert.equal(now?.title, 'Acme invoices, take two')
    assert.notEqual(now?.sha256, before?.sha256)
    const page = await (await get(`/api/orgs/acme-labs/pages/${PRD}`, ANA)).text()
    assert.match(page, /take two/)
    // The files route reads the files at the new commit.
    const svg = await get(
      '/api/orgs/acme-labs/files/billing-api/prd/2026-10-05-invoices/flow.svg',
      ANA,
    )
    assert.equal(svg.status, 200)
  })

  it('checks the anchors of the threads of a page that a push changes', async () => {
    await installBoth()
    const context = await kb.tenants.get('acme-labs')
    assert.ok(context)
    const sha256 = (await indexOf('acme-labs', ANA)).pages.find(p => p.id === PRD)?.sha256
    const write = (op: ReturnType<typeof threadOp>) =>
      context.writes.handle({
        user: ANA,
        session: 's-1',
        id: randomUUID(),
        room: `page:${PRD}`,
        op,
      })
    const id = randomUUID()
    const anchor = anchorOf('Acme invoices: the plan.', null, sha256)
    okData(await write(threadOp(id, { page: PRD, anchor: { ...anchor } })))
    okData(await write(commentOp(randomUUID(), id, { body: 'Which plan?' })))
    assert.equal((await context.repos.threads({ page: PRD }))[0]?.state, 'open')
    // The new page has no lead: the text of the thread is gone.
    gh.push('Acme-Labs/billing-api', {
      'docs/prd/2026-10-05-invoices/index.html': pageHtml({ title: 'Acme invoices' }),
    })
    await push(ACME, ACME_BILLING)
    await kb.indexer?.idle()
    const [thread] = await context.repos.threads({ page: PRD })
    assert.equal(thread?.state, 'outdated')
  })

  it('does not read a repo again for another branch, another repo or the same commit', async () => {
    await installBoth()
    const read = tarballs()
    assert.equal(await push(ACME, ACME_BILLING, 'refs/heads/feature'), 'ignored')
    assert.equal(await push(ACME, { id: 99 }), 'ignored')
    assert.equal(await push(ACME, ACME_BILLING), 'indexing')
    await kb.indexer?.idle()
    assert.equal(tarballs(), read, 'the commit did not change')
  })

  it('keeps the pages of each tenant apart', async () => {
    await installBoth()
    assert.equal(
      (await indexOf('globex', BO)).pages.find(p => p.id === PRD)?.title,
      'Globex invoices',
    )
    assert.equal(
      (await indexOf('acme-labs', ANA)).pages.find(p => p.id === PRD)?.title,
      'Acme invoices',
    )
    const globex = await (await get(`/api/orgs/globex/pages/${PRD}`, BO)).text()
    assert.match(globex, /<h1>Globex invoices<\/h1>/)
    // Each repo is private: a person with no role in a tenant does not see it.
    assert.equal((await get('/api/orgs/globex/index', ANA)).status, 404)
    assert.equal((await get(`/api/orgs/acme-labs/pages/${PRD}`, BO)).status, 404)
    assert.equal((await get(`/api/orgs/acme-labs/pages/${PRD}`, CY)).status, 404)
    // Row-level security: the database of one tenant has its own pages only.
    for (const [id, title] of [
      ['gh-9001', 'Acme invoices'],
      ['gh-9002', 'Globex invoices'],
    ] as const) {
      const { rows } = await tenantDb(db, id).query<{ key: string; html: string }>(
        'select key, html from pages order by key',
      )
      assert.deepEqual(
        rows.map(r => r.key),
        [ADR, PRD],
      )
      assert.ok(rows.find(r => r.key === PRD)?.html.includes(`<h1>${title}</h1>`))
    }
  })

  it('drops a repo that leaves the install, with its pages', async () => {
    await installBoth()
    assert.equal(
      await deliver('installation_repositories', {
        action: 'removed',
        installation: ACME,
        repositories_added: [],
        repositories_removed: [ACME_BILLING],
      }),
      'repos',
    )
    await kb.indexer?.idle()
    const index = await indexOf('acme-labs', ANA)
    assert.deepEqual(
      index.projects.map(p => p.slug),
      ['widgets'],
    )
    assert.deepEqual(index.pages, [])
    const { rows } = await tenantDb(db, 'gh-9001').query('select key from pages')
    assert.deepEqual(rows, [])
    assert.equal((await get(`/api/orgs/acme-labs/pages/${PRD}`, ANA)).status, 404)
  })

  it('reads a repo that the install adds', async () => {
    await installBoth()
    gh.push('Acme-Labs/handbook', {
      'docs/tree.json': '{"title":"Handbook"}',
      'docs/walkthroughs/start/index.html': pageHtml({ title: 'Start here' }),
    })
    const handbook = { id: 23, name: 'handbook', full_name: 'Acme-Labs/handbook', private: true }
    await deliver('installation_repositories', {
      action: 'added',
      installation: ACME,
      repositories_added: [handbook],
      repositories_removed: [],
    })
    await kb.indexer?.idle()
    const index = await indexOf('acme-labs', ANA)
    assert.deepEqual(
      index.projects.map(p => p.slug),
      ['billing-api', 'handbook', 'widgets'],
    )
    assert.equal(index.pages.find(p => p.id === 'handbook/walkthrough/start')?.title, 'Start here')
  })

  it('says why for an empty repo, a bad tree.json and a repo with no access', async () => {
    gh.repos.set('Acme-Labs/empty', [])
    gh.push('Acme-Labs/broken', { 'docs/tree.json': '{"groups":"x"}' })
    const repos = [
      { id: 41, name: 'empty', full_name: 'Acme-Labs/empty', private: true },
      { id: 42, name: 'broken', full_name: 'Acme-Labs/broken', private: true },
      { id: 43, name: 'gone', full_name: 'Acme-Labs/gone', private: true },
    ]
    await deliver('installation', {
      action: 'created',
      installation: ACME,
      repositories: repos,
      sender: sender(ANA),
    })
    await kb.indexer?.idle()
    const problems = Object.fromEntries(
      (await indexOf('acme-labs', ANA)).projects.map(p => [p.slug, p.problem]),
    )
    assert.deepEqual(problems, {
      broken: 'docs/tree.json: groups must be a list of { id, title }',
      empty: EMPTY_REPO,
      gone: 'Lumberyard cannot read the repo: GitHub refused the commit (404).',
    })
  })

  it('reads a page with a NUL character', async () => {
    const html = pageHtml({ title: 'Nul' }).replace('</main>', '<p>a\0b</p></main>')
    gh.push('Acme-Labs/billing-api', { 'docs/adr/0002-nul/index.html': html })
    await installBoth()
    assert.deepEqual(errors, [])
    const { rows } = await db.query<{ html: string }>('select html from pages where key = $1', [
      'billing-api/adr/0002-nul',
    ])
    assert.match(rows[0]?.html ?? '', /<p>ab<\/p>/)
  })

  it('reads the other repos when the server cannot keep the index of one', async () => {
    // Postgres JSON takes no half of a surrogate pair.
    const tree = TREE.replace('Billing API', '\\ud83d')
    gh.push('Acme-Labs/billing-api', { 'docs/tree.json': tree })
    await installBoth()
    assert.equal(errors.length, 1)
    const { projects } = await indexOf('acme-labs', ANA)
    assert.deepEqual(
      projects.map(p => [p.slug, p.problem]),
      [
        ['billing-api', NOT_READ],
        ['widgets', noTree('docs/tree.json')],
      ],
    )
  })

  it('keeps the last index when GitHub fails, and reads the repo at the next start', async () => {
    gh.failing.add(
      '/repos/Acme-Labs/billing-api/tarball/' + gh.repos.get('Acme-Labs/billing-api')?.at(-1)?.sha,
    )
    await deliver('installation', {
      action: 'created',
      installation: ACME,
      repositories: [ACME_BILLING],
      sender: sender(ANA),
    })
    await kb.indexer?.idle()
    assert.equal(errors.length, 1, 'the error goes to onError')
    assert.equal((await indexOf('acme-labs', ANA)).projects[0]?.problem, NOT_READ)
    // A new start reads each repo that has no index.
    gh.failing.clear()
    const again = await createKb({
      config,
      db,
      fetch: gh.fetch,
      log: () => {},
      onError: e => void errors.push(e),
    })
    await again.indexer?.idle()
    const response = await again.app.request(`${ORIGIN}/api/orgs/acme-labs/index`, {
      headers: { cookie: sessionOf(ANA) },
    })
    const index = (await response.json()) as KbIndex
    assert.equal(index.projects[0]?.problem, '')
    assert.equal(index.pages.length, 2)
    await again.close()
    // A failure after a good read keeps the good index.
    const sha = gh.push('Acme-Labs/billing-api', { 'docs/tree.json': '{' })
    gh.failing.add(`/repos/Acme-Labs/billing-api/tarball/${sha}`)
    await push(ACME, ACME_BILLING)
    await kb.indexer?.idle()
    assert.equal(errors.length, 2)
    assert.equal((await indexOf('acme-labs', ANA)).pages.length, 2)
  })

  it('reads a tenant on one instance at a time, and the catch-up reads what it skipped', async () => {
    await installBoth()
    const before = tarballs()
    // Another instance reads Acme Labs now: it holds the lease of the tenant (ADR-0007).
    await db.query(
      "update tenants set index_lease = now() + interval '15 minutes' where id = 'gh-9001'",
    )
    gh.push('Acme-Labs/billing-api', billingFiles('Acme invoices 2'))
    assert.equal(await push(ACME, ACME_BILLING), 'indexing')
    await kb.indexer?.idle()
    assert.equal(tarballs(), before, 'this instance skips the tenant')
    assert.equal(
      (await indexOf('acme-labs', ANA)).pages.find(p => p.id === PRD)?.title,
      'Acme invoices',
    )
    // The catch-up reads the repo that a push wants, when the lease is free.
    await kb.indexer?.catchUp()
    await kb.indexer?.idle()
    assert.equal(tarballs(), before, 'the lease is still valid')
    await db.query("update tenants set index_lease = now() - interval '1 second'")
    await kb.indexer?.catchUp()
    await kb.indexer?.idle()
    assert.equal(tarballs(), before + 1, 'only the wanted repo')
    assert.equal(
      (await indexOf('acme-labs', ANA)).pages.find(p => p.id === PRD)?.title,
      'Acme invoices 2',
    )
    const { rows } = await db.query<{ index_lease: string | null }>(
      "select index_lease from tenants where id = 'gh-9001'",
    )
    assert.equal(rows[0]?.index_lease, null, 'the read frees the lease')
    // Each repo is read: the catch-up has nothing to do.
    await kb.indexer?.catchUp()
    await kb.indexer?.idle()
    assert.equal(tarballs(), before + 1)
  })

  it('keeps the livery of each repo, and the first repo by name gives the livery (FR-11)', async () => {
    const config = (accent: string) =>
      JSON.stringify({ livery: { name: 'Acme Labs', accent, accentDark: '#8fb0ff' } })
    gh.push('Acme-Labs/widgets', { '.skillsaw/config.json': config('#2f5bd3') })
    gh.push('Acme-Labs/billing-api', { '.skillsaw/config.json': config('#8a5a2b') })
    await installBoth()
    const response = await get('/api/orgs/acme-labs/livery', ANA)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      data: {
        type: 'livery',
        id: 'acme-labs',
        attributes: {
          name: 'Acme Labs',
          mark: 'AL',
          accent: '#8a5a2b',
          accentDark: '#8fb0ff',
          paper: '#f4f3f0',
          logoUrl: null,
          source: 'repo',
          sourceRepo: 'Acme-Labs/billing-api',
        },
      },
    })
  })

  it('serves the logo of a repo livery by its hash, with the CSP of a team logo (FR-11, NFR-5)', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M0 0h32v32H0z"/></svg>'
    gh.push('Acme-Labs/billing-api', {
      '.skillsaw/config.json': JSON.stringify({
        livery: { name: 'Acme Labs', accent: '#8a5a2b', logo: 'brand/logo.svg' },
      }),
      'brand/logo.svg': svg,
    })
    await installBoth()
    const response = await get('/api/orgs/acme-labs/livery', ANA)
    const { attributes } = (
      (await response.json()) as { data: { attributes: Record<string, unknown> } }
    ).data
    const hash = createHash('sha256').update(svg).digest('hex')
    assert.equal(attributes['logoUrl'], `/api/orgs/acme-labs/livery/logo/${hash}`)
    const logo = await get(`/api/orgs/acme-labs/livery/logo/${hash}`, ANA)
    assert.equal(logo.status, 200)
    assert.equal(logo.headers.get('content-type'), 'image/svg+xml')
    assert.equal(
      logo.headers.get('content-security-policy'),
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    )
    assert.equal(logo.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(await logo.text(), svg)
    const stranger = await get(`/api/orgs/acme-labs/livery/logo/${hash}`, null)
    assert.equal(stranger.status, 404, 'a private team hides its logo')
  })

  it('gives no logo for a repo logo that the check refuses, or that is not in the repo', async () => {
    gh.push('Acme-Labs/billing-api', {
      '.skillsaw/config.json': JSON.stringify({ livery: { accent: '#8a5a2b', logo: 'logo.svg' } }),
      'logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    })
    gh.push('Acme-Labs/widgets', {
      '.skillsaw/config.json': JSON.stringify({ livery: { accent: '#2f5bd3', logo: 'gone.png' } }),
    })
    await installBoth()
    const response = await get('/api/orgs/acme-labs/livery', ANA)
    const { attributes } = (
      (await response.json()) as { data: { attributes: Record<string, unknown> } }
    ).data
    assert.equal(attributes['sourceRepo'], 'Acme-Labs/billing-api')
    assert.equal(attributes['logoUrl'], null)
    const { rows } = await db.query<{ n: number }>(
      'select count(*)::int as n from tenant_repos where livery_logo is not null',
    )
    assert.equal(rows[0]?.n, 0)
  })

  it('reads once more a repo that was read before the check of its logo, at the same commit', async () => {
    gh.push('Acme-Labs/billing-api', {
      '.skillsaw/config.json': JSON.stringify({ livery: { accent: '#8a5a2b', logo: 'logo.svg' } }),
      'logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h4v4H0z"/></svg>',
    })
    await installBoth()
    await db.query(
      `update tenant_repos set built = built #- '{livery,logoHash}' #- '{livery,logoType}', livery_logo = null`,
    )
    const read = tarballs()
    assert.equal(await push(ACME, ACME_BILLING), 'indexing')
    await kb.indexer?.idle()
    assert.equal(tarballs(), read + 1, 'the old row has no checked logo')
    const { rows } = await db.query<{ hash: string | null; bytes: number | null }>(
      `select built->'livery'->>'logoHash' as hash, octet_length(livery_logo) as bytes
       from tenant_repos where repo = 'Acme-Labs/billing-api'`,
    )
    assert.match(rows[0]?.hash ?? '', /^[0-9a-f]{64}$/)
    assert.ok((rows[0]?.bytes ?? 0) > 0)
    await push(ACME, ACME_BILLING)
    await kb.indexer?.idle()
    assert.equal(tarballs(), read + 1, 'the row has a checked logo now')
  })

  it('reads once more a repo that was read before the livery, at the same commit', async () => {
    gh.push('Acme-Labs/billing-api', {
      '.skillsaw/config.json': JSON.stringify({ livery: { accent: '#8a5a2b' } }),
    })
    await installBoth()
    await db.query(`update tenant_repos set built = built - 'livery'`)
    const read = tarballs()
    assert.equal(await push(ACME, ACME_BILLING), 'indexing')
    await kb.indexer?.idle()
    assert.equal(tarballs(), read + 1, 'the old row has no livery')
    const { rows } = await db.query<{ livery: unknown }>(
      `select built->'livery' as livery from tenant_repos where repo = 'Acme-Labs/billing-api'`,
    )
    assert.deepEqual(rows[0]?.livery, { accent: '#8a5a2b' })
    await push(ACME, ACME_BILLING)
    await kb.indexer?.idle()
    assert.equal(tarballs(), read + 1, 'the row has a livery now')
  })

  it('does not index the configured tenant from its repos', async () => {
    const workbench = {
      id: 701,
      account: { id: 9003, login: 'ember-workbench', type: 'Organization' },
    }
    await deliver('installation', {
      action: 'created',
      installation: workbench,
      repositories: [{ id: 51, full_name: 'ember-workbench/site', private: false }],
      sender: sender(ANA),
    })
    assert.equal(await push(workbench, { id: 51 }), 'ignored')
    await kb.indexer?.idle()
    assert.ok(!gh.calls.some(call => call.includes('/tarball/')))
    const response = await get('/api/orgs/ember-workbench/index', ANA)
    assert.equal(((await response.json()) as KbIndex).projects[0]?.slug, 'millwork')
  })
})
