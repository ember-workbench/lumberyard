// A page has scripts of its author, so it runs in an origin of its own (CONTRACT.md, "The page in
// the frame"): the sandbox of the answer, our script in the page, and the signed links of its files.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { Signer } from '../src/auth.ts'
import type { Db } from '../src/db.ts'
import { FileLinks } from '../src/file-links.ts'
import { pageText } from '../src/page-text.ts'
import { CONFIGURED_TENANT } from '../src/tenant-hub.ts'
import { testDb } from './helpers.ts'
import { SECRET, testKb } from './kb.ts'
import { PRD, fixtureCopy } from './world.ts'

const ORIGIN = 'http://kb.test'
const HOUR = 3_600_000
const signer = new Signer('a secret of the test with 32 characters')

describe('the links of the files of a page', () => {
  const at = (now: number) => new FileLinks(signer, () => now)

  it('opens the files of one project of one team', () => {
    const links = at(0)
    const part = links.part('t1', 'millwork')
    assert.match(part, /^~[\w-]+\.[\w-]+$/, 'one part of a URL')
    assert.equal(links.opens(part, 't1', 'millwork'), true)
    assert.equal(links.opens(part, 't2', 'millwork'), false)
    assert.equal(links.opens(part, 't1', 'other'), false)
    assert.equal(links.opens(`${part}x`, 't1', 'millwork'), false)
    assert.equal(links.opens('~', 't1', 'millwork'), false)
  })

  it('refuses the link of another purpose', () => {
    const other = signer.sign('session', { t: 't1', p: 'millwork', e: HOUR })
    assert.equal(at(0).opens(`~${other}`, 't1', 'millwork'), false)
  })

  it('stays the same for a time, and opens the files for 12 to 24 hours', () => {
    const part = at(HOUR).part('t1', 'millwork')
    assert.equal(at(11 * HOUR).part('t1', 'millwork'), part, 'the etag of the page stays')
    assert.notEqual(at(12 * HOUR).part('t1', 'millwork'), part)
    assert.equal(at(23 * HOUR).opens(part, 't1', 'millwork'), true)
    assert.equal(at(24 * HOUR).opens(part, 't1', 'millwork'), false)
  })
})

describe('a page of the server', () => {
  let db: Db
  before(async () => {
    db = await testDb()
  })
  after(() => db.close())

  it('runs in a sandbox with an origin of its own, in the frame and alone', async () => {
    const { kb } = await testKb(db)
    for (const path of [`/api/pages/${PRD}?kb=1`, `/api/pages/${PRD}`]) {
      const page = await kb.app.request(`${ORIGIN}${path}`)
      const policy = page.headers.get('content-security-policy') ?? ''
      assert.match(policy, /^sandbox allow-scripts( |$)/)
      assert.doesNotMatch(policy, /allow-same-origin|allow-top-navigation/)
      assert.equal(page.headers.get('x-content-type-options'), 'nosniff')
      const headers = { 'if-none-match': page.headers.get('etag') ?? '' }
      const same = await kb.app.request(`${ORIGIN}${path}`, { headers })
      assert.equal(same.status, 304)
      assert.equal(same.headers.get('content-security-policy'), policy)
    }
  })

  it('has our script in its head, and the text of the page stays', async () => {
    const { kb } = await testKb(db)
    const html = await (await kb.app.request(`${ORIGIN}/api/pages/${PRD}?kb=1`)).text()
    const script = html.indexOf('<script data-lumberyard>')
    assert.ok(script > html.indexOf('<base href='), 'after the base')
    assert.ok(script < html.indexOf('<title>'), 'in the head, before each part of the page')
    const own = await readFile(join(await fixtureCopy(), 'pages', PRD, 'index.html'), 'utf8')
    assert.deepEqual(pageText(html), pageText(own))
  })

  it('gives its files with no cookie, through the link in its base', async () => {
    const dir = await fixtureCopy()
    const docs = join(dir, 'pages', 'millwork')
    await mkdir(join(docs, 'assets'))
    await writeFile(join(docs, 'assets', 'site.css'), 'body { color: black }')
    const { kb } = await testKb(db, { KB_INDEX: join(dir, 'index.json') })
    const url = `${ORIGIN}/api/pages/${PRD}?kb=1`
    const html = await (await kb.app.request(url)).text()
    const base = new URL(/<base href="([^"]*)">/.exec(html)?.[1] ?? '', url)
    assert.match(base.pathname, new RegExp(`^/api/files/~[^/]+/${PRD}/$`))

    const css = await kb.app.request(new URL('../../assets/site.css', base).href)
    assert.equal(css.status, 200)
    assert.equal(await css.text(), 'body { color: black }')
    // A font and a module of an origin of its own need CORS. The link has the right, not a cookie.
    assert.equal(css.headers.get('access-control-allow-origin'), '*')
    assert.equal(css.headers.get('content-security-policy'), 'sandbox')

    const wrong = base.href.replace(/~[^/]+/, '~wrong.link')
    for (const href of [
      new URL('../../assets/site.css', wrong).href,
      new URL('../../.env', base).href,
      new URL('../../../', base).href,
      // The router decodes `fil%65s`. The first part after it must still be the link.
      `${ORIGIN}/api/fil%65s/~x/files/${PRD}/index.html`,
      `${ORIGIN}/api/files/~x/files/${PRD}/index.html`,
    ])
      assert.equal((await kb.app.request(href)).status, 404, href)
  })

  it('opens with a link only the files of its team and its project', async () => {
    const dir = await fixtureCopy()
    const file = join(dir, 'index.json')
    const index = JSON.parse(await readFile(file, 'utf8')) as { pages: object[] }
    const page = { id: 'benchdog/prd/plan', project: 'benchdog', key: 'prd/plan' }
    index.pages.push({ ...index.pages[0], ...page, url: 'pages/benchdog/prd/plan/index.html' })
    await writeFile(file, JSON.stringify(index))
    for (const project of ['millwork', 'benchdog']) {
      await mkdir(join(dir, 'pages', project, 'assets'), { recursive: true })
      await writeFile(join(dir, 'pages', project, 'assets', 'site.css'), project)
    }
    const { kb } = await testKb(db, { KB_INDEX: file })
    // Each link has the signature of this server, so only its team and its project can refuse it.
    const links = new FileLinks(new Signer(SECRET))
    const get = (team: string, project: string, folder: string) =>
      kb.app.request(`${ORIGIN}/api/files/${links.part(team, project)}/${folder}/assets/site.css`)

    for (const project of ['millwork', 'benchdog']) {
      const own = await get(CONFIGURED_TENANT, project, project)
      assert.equal(own.status, 200, project)
      assert.equal(await own.text(), project)
    }
    const other = await get(CONFIGURED_TENANT, 'millwork', 'benchdog')
    assert.equal(other.status, 404, 'the link of another project')
    const stranger = await get('gh-9001', 'millwork', 'millwork')
    assert.equal(stranger.status, 404, 'the link of another team')
  })
})
