// The index and the page proxy: local pages without path traversal, remote pages only from the
// hosts of the index, and the cache by sha256.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { IndexSource, PageError, checkIndex } from '../src/index-source.ts'
import type { KbIndex } from '../src/index-source.ts'
import { ADR, FIXTURES, PRD, fixtureCopy } from './world.ts'

const sha = (text: string | Buffer) => createHash('sha256').update(text).digest('hex')

async function readIndex(dir: string): Promise<KbIndex> {
  return checkIndex(JSON.parse(await readFile(join(dir, 'index.json'), 'utf8')))
}

async function writeIndex(dir: string, change: (index: KbIndex) => void): Promise<void> {
  const index = await readIndex(dir)
  change(index)
  await writeFile(join(dir, 'index.json'), JSON.stringify(index, null, 2))
}

/** A fake fetch that answers from a table of URL to response, and keeps each URL it got. */
function fakeFetch(table: Record<string, () => Response>) {
  const calls: string[] = []
  const fetch = async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input)
    calls.push(url)
    const answer = table[url]
    return answer ? answer() : new Response('not found', { status: 404 })
  }
  return { fetch: fetch as typeof globalThis.fetch, calls }
}

const page = (html: string) => () =>
  new Response(html, { headers: { 'content-type': 'text/html' } })

describe('the fixtures', () => {
  it('have the sha256 of each page in the index', async () => {
    const index = await readIndex(FIXTURES)
    for (const p of index.pages) {
      assert.equal(sha(await readFile(join(FIXTURES, p.url))), p.sha256, p.id)
    }
  })
})

describe('checkIndex', () => {
  it('refuses an index that the server cannot use', () => {
    assert.throws(() => checkIndex([]), /not an object/)
    assert.throws(() => checkIndex({ version: 2, projects: [], pages: [] }), /version 2/)
    assert.throws(() => checkIndex({ version: 1, projects: [] }), /no projects or pages/)
    assert.throws(() => checkIndex({ version: 1, projects: [{}], pages: [] }), /projects\[0\]/)
    assert.throws(
      () => checkIndex({ version: 1, projects: [], pages: [{ id: 'x', url: 'y' }] }),
      /pages\[0\]/,
    )
    const page = { id: 'x', url: 'y', sha256: '' }
    assert.throws(() => checkIndex({ version: 1, projects: [], pages: [page] }), /no sections/)
  })
})

describe('IndexSource with a local index', () => {
  it('loads the index, its pages, its projects and the hosts of its URLs', async () => {
    const source = new IndexSource({ location: join(FIXTURES, 'index.json') })
    assert.deepEqual(await source.load(), [])
    assert.equal(source.index.name, 'Ember Workbench')
    assert.equal(source.page(PRD)?.title, 'Codegen from one contract')
    assert.equal(source.project('millwork')?.repo, 'ember-workbench/millwork')
    assert.equal(source.page('nope'), undefined)
    assert.deepEqual([...source.hosts], ['joegaudet.com'])
  })

  it('has no index before the load', () => {
    const source = new IndexSource({ location: join(FIXTURES, 'index.json') })
    assert.equal(source.loaded, false)
    assert.throws(() => source.index, /not loaded yet/)
  })

  it('gives 502 for a page whose URL is not a path, or whose folder is gone', async () => {
    const dir = await fixtureCopy()
    await writeIndex(dir, index => {
      for (const p of index.pages) p.url = p.id === PRD ? 'http:///' : 'data:text/html,x'
    })
    const source = new IndexSource({ location: join(dir, 'index.json') })
    await source.load()
    assert.deepEqual([...source.hosts], ['joegaudet.com'])
    await assert.rejects(source.html(ADR), /is not a path/)
    await assert.rejects(source.file([...ADR.split('/'), 'index.html']), PageError)
    await rm(dir, { recursive: true })
    await assert.rejects(source.html(ADR), PageError)
  })

  it('makes the sha256 of a page that has none in the index, and does not keep the page', async () => {
    const dir = await fixtureCopy()
    await writeIndex(dir, index => {
      for (const p of index.pages) p.sha256 = ''
    })
    const source = new IndexSource({ location: join(dir, 'index.json') })
    await source.load()
    const { html, sha256 } = await source.html(PRD)
    assert.equal(sha256, sha(html))
    const base = (await source.served(PRD, '/api/files/')).base
    assert.equal(base, `/api/files/${PRD}/`)
    await rm(dir, { recursive: true })
    await assert.rejects(source.html(PRD), /No file for/)
    await assert.rejects(source.served('gone', '/api/files/'), PageError)
  })

  it('reads a page next to index.json, with the sha256 of the index', async () => {
    const source = new IndexSource({ location: join(FIXTURES, 'index.json') })
    await source.load()
    const { html, sha256 } = await source.html(PRD)
    assert.match(html, /<h1>Codegen from one contract<\/h1>/)
    assert.equal(sha256, source.page(PRD)?.sha256)
  })

  it('gives 404 for a page that is not in the index', async () => {
    const source = new IndexSource({ location: join(FIXTURES, 'index.json') })
    await source.load()
    await assert.rejects(
      source.html('../../package.json'),
      (e: unknown) => e instanceof PageError && e.status === 404,
    )
  })

  it('keeps a page by its sha256, and reads it again when the sha256 changes', async () => {
    const dir = await fixtureCopy()
    const source = new IndexSource({ location: join(dir, 'index.json') })
    await source.load()
    const file = join(dir, 'pages/millwork/prd/2026-11-20-codegen/index.html')
    const first = await source.html(PRD)
    await writeFile(
      file,
      first.html.replace('Codegen from one contract</h1>', 'Codegen, version 2</h1>'),
    )
    assert.equal((await source.html(PRD)).html, first.html, 'the cache has the page of this sha256')
    const next = sha(await readFile(file))
    await writeIndex(dir, index => {
      const p = index.pages.find(x => x.id === PRD)
      if (p) p.sha256 = next
    })
    assert.deepEqual(await source.load(), [PRD], 'the reload gives the pages whose sha256 changed')
    const second = await source.html(PRD)
    assert.match(second.html, /Codegen, version 2/)
    assert.equal(second.sha256, next)
    await rm(dir, { recursive: true })
  })

  it('keeps at most cacheSize pages', async () => {
    const dir = await fixtureCopy()
    const source = new IndexSource({ location: join(dir, 'index.json'), cacheSize: 1 })
    await source.load()
    await source.html(PRD)
    await source.html(ADR)
    await rm(join(dir, 'pages/millwork/prd'), { recursive: true })
    await assert.rejects(source.html(PRD), PageError, 'the PRD left the cache')
    assert.match((await source.html(ADR)).html, /Use one contract/)
    await rm(dir, { recursive: true })
  })

  it('refuses a local URL out of the folder of index.json (path traversal)', async () => {
    const dir = await fixtureCopy()
    const outside = join(dir, '..', `outside-${Date.now()}.html`)
    await writeFile(outside, '<p>secret</p>')
    await writeIndex(dir, index => {
      const p = index.pages.find(x => x.id === PRD)
      if (p) p.url = `../${outside.split('/').at(-1)}`
    })
    const source = new IndexSource({ location: join(dir, 'index.json') })
    await source.load()
    await assert.rejects(
      source.html(PRD),
      (e: unknown) => e instanceof PageError && /not in the pages folder/.test(e.message),
    )
    await assert.rejects(
      source.html(PRD),
      (e: unknown) => e instanceof PageError && e.status === 502,
    )
    // KB_PAGES_ROOT can name a larger folder, for a local build that links to the checkouts.
    const wide = new IndexSource({ location: join(dir, 'index.json'), pagesRoot: join(dir, '..') })
    await wide.load()
    assert.equal((await wide.html(PRD)).html, '<p>secret</p>')
    await rm(outside)
    await rm(dir, { recursive: true })
  })

  it('refuses a symlink out of the folder, a file that is not HTML, and an encoded traversal', async () => {
    const dir = await fixtureCopy()
    const outside = join(dir, '..', `outside-${Date.now()}.html`)
    await writeFile(outside, '<p>secret</p>')
    await mkdir(join(dir, 'pages/link'), { recursive: true })
    await symlink(outside, join(dir, 'pages/link/index.html'))
    await writeFile(join(dir, 'pages/secret.txt'), 'KB_SECRET=1')
    const urls: Record<string, string> = {
      [PRD]: 'pages/link/index.html',
      [ADR]: 'pages/secret.txt',
    }
    await writeIndex(dir, index => {
      for (const p of index.pages) p.url = urls[p.id] ?? p.url
      index.pages.push({
        ...index.pages[0]!,
        id: 'x/encoded',
        url: 'pages/%2e%2e/%2e%2e/etc/passwd',
      })
    })
    const source = new IndexSource({ location: join(dir, 'index.json') })
    await source.load()
    await assert.rejects(source.html(PRD), /not in the pages folder/)
    await assert.rejects(source.html(ADR), /not an HTML file/)
    await assert.rejects(source.html('x/encoded'), PageError)
    await rm(outside)
    await rm(dir, { recursive: true })
  })
})

describe('IndexSource with remote pages', () => {
  const html = '<main><section id="s"><h2>S</h2><p>Remote text</p></section></main>'
  const index = (
    pages: { id: string; url: string; sha256?: string }[],
    url: string | null = 'https://kb.example/knowledge-base/',
  ) => ({
    version: 1,
    name: 'W',
    url,
    changed: '',
    projects: [
      {
        slug: 'p',
        repo: 'o/p',
        name: 'P',
        docs: 'https://docs.example/p/',
        pagesUrl: '',
        kb: '',
        problem: '',
        groups: [],
      },
    ],
    pages: pages.map(p => ({
      ...p,
      project: 'p',
      key: 'k',
      kind: 'prd',
      title: 'T',
      status: '',
      state: '',
      owner: '',
      summary: '',
      date: '',
      parent: null,
      group: '',
      sections: [],
      changes: [],
      sha256: p.sha256 ?? sha(html),
    })),
  })

  it('fetches a page from a host of the index', async () => {
    const { fetch, calls } = fakeFetch({
      'https://kb.example/index.json': () =>
        Response.json(index([{ id: 'p/a', url: 'https://docs.example/p/a/index.html' }])),
      'https://docs.example/p/a/index.html': page(html),
    })
    const source = new IndexSource({ location: 'https://kb.example/index.json', fetch })
    await source.load()
    assert.deepEqual([...source.hosts].sort(), ['docs.example', 'kb.example'])
    assert.equal((await source.html('p/a')).html, html)
    assert.equal((await source.html('p/a')).html, html)
    assert.equal(
      calls.filter(c => c.includes('/p/a/')).length,
      1,
      'the second read comes from the cache',
    )
  })

  it('reads a relative page URL against the URL of a remote index', async () => {
    const { fetch } = fakeFetch({
      'https://kb.example/kb/index.json': () =>
        Response.json(index([{ id: 'p/a', url: 'pages/a.html' }], null)),
      'https://kb.example/kb/pages/a.html': page(html),
    })
    const source = new IndexSource({ location: 'https://kb.example/kb/index.json', fetch })
    await source.load()
    assert.equal((await source.html('p/a')).html, html)
  })

  it('follows a redirect only to a host of the index', async () => {
    const { fetch, calls } = fakeFetch({
      'https://kb.example/index.json': () =>
        Response.json(
          index([
            { id: 'p/a', url: 'https://docs.example/p/a/' },
            { id: 'p/b', url: 'https://docs.example/p/b/', sha256: 'other' },
          ]),
        ),
      'https://docs.example/p/a/': () =>
        new Response(null, { status: 301, headers: { location: '/p/a/index.html' } }),
      'https://docs.example/p/a/index.html': page(html),
      'https://docs.example/p/b/': () =>
        new Response(null, { status: 302, headers: { location: 'https://evil.example/x' } }),
    })
    const source = new IndexSource({ location: 'https://kb.example/index.json', fetch })
    await source.load()
    assert.equal((await source.html('p/a')).html, html)
    await assert.rejects(source.html('p/b'), /not in the index/)
    assert.ok(!calls.includes('https://evil.example/x'))
  })

  it('gives 502 for too many redirects, and for a page that is too large', async () => {
    const { fetch } = fakeFetch({
      'https://kb.example/index.json': () =>
        Response.json(
          index([
            { id: 'p/a', url: 'https://docs.example/loop' },
            { id: 'p/b', url: 'https://docs.example/large' },
          ]),
        ),
      'https://docs.example/loop': () =>
        new Response(null, { status: 302, headers: { location: '/loop' } }),
      'https://docs.example/large': () => new Response(new Uint8Array(10 * 1024 * 1024 + 1)),
    })
    const source = new IndexSource({ location: 'https://kb.example/index.json', fetch })
    await source.load()
    await assert.rejects(source.html('p/a'), /Too many redirects/)
    await assert.rejects(source.html('p/b'), /too large/)
  })

  it('gives 502 when the source fails, and keeps the old index when a reload fails', async () => {
    let up = true
    const { fetch } = fakeFetch({
      'https://kb.example/index.json': () =>
        up
          ? Response.json(index([{ id: 'p/a', url: 'https://docs.example/gone' }]))
          : new Response('', { status: 500 }),
    })
    const source = new IndexSource({ location: 'https://kb.example/index.json', fetch })
    await source.load()
    await assert.rejects(
      source.html('p/a'),
      (e: unknown) => e instanceof PageError && e.status === 502,
    )
    up = false
    await assert.rejects(source.load(), /500/)
    assert.ok(source.page('p/a'))
  })
})

describe('the base and the files of a page', () => {
  const FILES = '/api/files/'

  /** A served page with no script of the frame (page-sandbox.test.ts). It must have one. */
  function withNoScript(html: string): string {
    const parts = html.split(/<script data-lumberyard>.*?<\/script>/s)
    assert.equal(parts.length, 2)
    return parts.join('')
  }
  const isPageError = (status: number) => (e: unknown) =>
    e instanceof PageError && e.status === status

  /** A copy of the fixtures with the files of the pages: a picture, a style and secrets. */
  async function withFiles() {
    const dir = await fixtureCopy()
    const docs = join(dir, 'pages', 'millwork')
    await writeFile(
      join(docs, 'prd', '2026-11-20-codegen', 'diagram.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
    )
    await mkdir(join(docs, 'assets'))
    await writeFile(join(docs, 'assets', 'site.css'), 'body { color: black }')
    await writeFile(join(docs, 'assets', 'notes.xyz'), 'unknown type')
    await writeFile(join(docs, '.env'), 'SECRET=1')
    await writeFile(join(dir, 'secret.css'), 'secret')
    await symlink(join(dir, 'secret.css'), join(docs, 'assets', 'link.css'))
    return dir
  }

  it('puts the files route of the page folder in the base of a local page, and changes nothing else but our script', async () => {
    const source = new IndexSource({ location: join(FIXTURES, 'index.json') })
    await source.load()
    const original = await source.html(PRD)
    const served = await source.served(PRD, FILES)
    const tag = `<base href="/api/files/${PRD}/">`
    const html = withNoScript(served.html)
    assert.ok(html.startsWith(`<!doctype html>${tag}\n<meta charset="utf-8">`))
    assert.equal(html.replace(tag, ''), original.html)
    assert.equal(served.sha256, original.sha256, 'the sha256 of the original file')
    assert.equal(served.base, `/api/files/${PRD}/`)
  })

  it('encodes each part of the page id in the base', async () => {
    const dir = await fixtureCopy()
    await writeIndex(dir, index => {
      const p = index.pages.find(x => x.id === PRD)
      if (p) p.id = 'millwork/a b#c?d'
    })
    const source = new IndexSource({ location: join(dir, 'index.json') })
    await source.load()
    assert.equal(
      (await source.served('millwork/a b#c?d', FILES)).base,
      '/api/files/millwork/a%20b%23c%3Fd/',
    )
  })

  it('uses the page URL as the base of a remote page, and reads the page once', async () => {
    const html = '<!doctype html><img src="a.png">'
    const pages = [
      { id: 'p/a', url: 'https://docs.example/p/a/index.html' },
      { id: 'p/b', url: 'pages/b/index.html' },
    ]
    const { fetch, calls } = fakeFetch({
      'https://kb.example/kb/index.json': () =>
        Response.json({
          version: 1,
          name: 'W',
          url: null,
          changed: '',
          projects: [
            {
              slug: 'p',
              repo: 'o/p',
              name: 'P',
              docs: 'https://docs.example/p/',
              pagesUrl: '',
              kb: '',
              problem: '',
              groups: [],
            },
          ],
          pages: pages.map(p => ({
            ...p,
            project: 'p',
            key: p.id.slice(2),
            kind: 'prd',
            title: 'T',
            status: '',
            state: '',
            owner: '',
            summary: '',
            date: '',
            parent: null,
            group: '',
            sections: [],
            changes: [],
            sha256: sha(html + p.id),
          })),
        }),
      'https://docs.example/p/a/index.html': page(html),
      'https://kb.example/kb/pages/b/index.html': page(html),
    })
    const source = new IndexSource({ location: 'https://kb.example/kb/index.json', fetch })
    await source.load()
    assert.equal(
      withNoScript((await source.served('p/a', FILES)).html),
      '<!doctype html><base href="https://docs.example/p/a/index.html"><img src="a.png">',
    )
    assert.equal((await source.served('p/a', FILES)).base, 'https://docs.example/p/a/index.html')
    assert.equal((await source.html('p/a')).html, html)
    assert.equal(
      calls.filter(c => c.includes('/p/a/')).length,
      1,
      'one read for the original and the served page',
    )
    assert.equal(
      (await source.served('p/b', FILES)).base,
      'https://kb.example/kb/pages/b/index.html',
    )
    await assert.rejects(
      source.file(['p', 'a', 'a.png']),
      isPageError(404),
      'a remote index has no files route',
    )
  })

  it('keeps the base of a page that has one', async () => {
    const dir = await fixtureCopy()
    const file = join(dir, 'pages', 'millwork', 'adr', '0001-one-contract', 'index.html')
    const html = '<!doctype html><base href="https://adr.example/"><main></main>'
    await writeFile(file, html)
    await writeIndex(dir, index => {
      const p = index.pages.find(x => x.id === ADR)
      if (p) p.sha256 = sha(html)
    })
    const source = new IndexSource({ location: join(dir, 'index.json') })
    await source.load()
    assert.equal(withNoScript((await source.served(ADR, FILES)).html), html)
  })

  it('serves the files of the project docs folder, also above the page folder', async () => {
    const dir = await withFiles()
    const source = new IndexSource({ location: join(dir, 'index.json') })
    await source.load()
    const svg = await source.file([...PRD.split('/'), 'diagram.svg'])
    assert.equal(svg.type, 'image/svg+xml')
    assert.equal(new TextDecoder().decode(svg.bytes), '<svg xmlns="http://www.w3.org/2000/svg"/>')
    // `../../assets/site.css` from the page folder.
    const css = await source.file(['millwork', 'assets', 'site.css'])
    assert.equal(css.type, 'text/css; charset=utf-8')
    const other = await source.file([...ADR.split('/'), 'index.html'])
    assert.equal(other.type, 'text/html; charset=utf-8')
  })

  it('refuses each other file: out of the docs folder, hidden, of an unknown type, or a folder', async () => {
    const dir = await withFiles()
    const source = new IndexSource({ location: join(dir, 'index.json') })
    await source.load()
    const refused = [
      ['millwork', 'assets', 'notes.xyz'],
      ['millwork', '.env'],
      ['millwork', 'assets', 'link.css'],
      ['millwork', 'assets'],
      ['millwork', 'assets', 'missing.css'],
      ['millwork', '..', 'secret.css'],
      ['millwork', '.', 'assets', 'site.css'],
      ['millwork', 'assets/../../../secret.css'],
      ['millwork', 'a\\..\\..\\secret.css'],
      ['millwork', 'assets', 'site.css\0'],
      ['millwork', '', 'assets', 'site.css'],
      ['benchdog', 'x.css'],
      ['secret.css'],
      [],
    ]
    for (const path of refused)
      await assert.rejects(source.file(path), isPageError(404), JSON.stringify(path))
  })

  it('serves only files that are in KB_PAGES_ROOT too', async () => {
    const dir = await withFiles()
    const source = new IndexSource({
      location: join(dir, 'index.json'),
      pagesRoot: join(dir, 'pages', 'millwork', 'prd'),
    })
    await source.load()
    assert.equal((await source.file([...PRD.split('/'), 'diagram.svg'])).type, 'image/svg+xml')
    await assert.rejects(source.file(['millwork', 'assets', 'site.css']), isPageError(404))
  })

  it('uses the page folder only when the folder does not end with the key of the page', async () => {
    const dir = await withFiles()
    await writeIndex(dir, index => {
      for (const p of index.pages) p.key = 'other/key'
    })
    const source = new IndexSource({ location: join(dir, 'index.json') })
    await source.load()
    assert.equal((await source.file([...PRD.split('/'), 'diagram.svg'])).type, 'image/svg+xml')
    await assert.rejects(source.file(['millwork', 'assets', 'site.css']), isPageError(404))
  })
})
