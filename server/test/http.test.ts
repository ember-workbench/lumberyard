// The HTTP routes of the server (CONTRACT.md, "HTTP routes"), on the Hono app.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { getSchema } from '@tiptap/core'
import { prosemirrorJSONToYDoc } from '@tiptap/y-tiptap'
import * as Y from 'yjs'
import { toBase64 } from '@dovetail-ts/protocol'
import { makeApiToken } from '../src/api-tokens.ts'
import type { Kb } from '../src/app.ts'
import { readConfig } from '../src/config.ts'
import { tenantDb } from '../src/db.ts'
import type { Db } from '../src/db.ts'
import { CONFIGURED_TENANT } from '../src/tenant-hub.ts'
import { EXTENSIONS } from '../src/note-page.ts'
import { SqlDocPersistence } from '../src/stores.ts'
import { NO_PUBLISH } from '../src/types.ts'
import type { KbUser, Thread } from '../src/types.ts'
import { FakeGitHub } from './fake-github.ts'
import { testDb } from './helpers.ts'
import { APP_HTML, APP_JS, testKb, sessionOf } from './kb.ts'
import { ADR, ANA, BO, CY, PRD, PRD_HASH, anchorOf, fixtureCopy } from './world.ts'

const ORIGIN = 'http://kb.test'

let db: Db

before(async () => {
  db = await testDb()
})

after(async () => {
  await db.close()
})

/** A request to the app, as a user (or nobody). */
function call(kb: Kb, path: string, user: KbUser | null = null, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  if (user) headers.set('cookie', sessionOf(user))
  if (init.method && init.method !== 'GET' && !headers.has('origin')) headers.set('origin', ORIGIN)
  return kb.app.request(`${ORIGIN}${path}`, { ...init, headers })
}

const json = async (response: Response) => (await response.json()) as Record<string, unknown>

async function thread(
  kb: Kb,
  page: string,
  state: Thread['state'],
  comments: KbUser[],
): Promise<string> {
  const id = randomUUID()
  await kb.repos.insertThread({
    id,
    page,
    anchor: anchorOf('the text'),
    state,
    anchorLost: false,
    checkedHash: PRD_HASH,
    authorId: ANA.id,
    resolvedById: null,
    createdAt: new Date().toISOString(),
    resolvedAt: null,
  })
  for (const author of comments)
    await kb.repos.insertComment({
      id: randomUUID(),
      threadId: id,
      body: `From ${author.login}`,
      deleted: false,
      authorId: author.id,
      createdAt: new Date().toISOString(),
      editedAt: null,
    })
  return id
}

async function note(kb: Kb, text: string | null): Promise<string> {
  const id = randomUUID()
  await kb.repos.insertDocument({
    id,
    title: 'Release plan',
    kind: 'note',
    project: 'millwork',
    group: '',
    parent: PRD,
    status: 'draft',
    ownerId: ANA.id,
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:00.000Z',
    publish: NO_PUBLISH,
    prRepo: null,
    prNumber: null,
    prBranch: null,
    baseHash: null,
  })
  if (text !== null) {
    const body = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
    }
    const ydoc = prosemirrorJSONToYDoc(getSchema(EXTENSIONS), body, 'default')
    await new SqlDocPersistence(tenantDb(db, CONFIGURED_TENANT)).append(
      `doc:${id}`,
      'body',
      toBase64(Y.encodeStateAsUpdate(ydoc)),
    )
  }
  return id
}

describe('the index and the pages', () => {
  it('serves index.json and the HTML of a page, with an ETag', async () => {
    const { kb } = await testKb(db)
    const index = await call(kb, '/api/index')
    assert.equal(index.status, 200)
    assert.equal(((await json(index))['pages'] as unknown[]).length, 2)
    assert.equal(index.headers.get('cache-control'), 'no-cache')

    const page = await call(kb, `/api/pages/${PRD}`)
    assert.equal(page.status, 200)
    assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8')
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff')
    const etag = page.headers.get('etag') ?? ''
    assert.match(
      etag,
      new RegExp(`^"${PRD_HASH}-[0-9a-f]{8}"$`),
      'the sha256 of the file, and the base',
    )
    const text = await page.text()
    // The base is relative to the URL of the page: each URL of the page gives the same files.
    const filesOf = async (path: string) => {
      const html = await (await call(kb, path)).text()
      const href = /<base href="([^"]*)">/.exec(html)?.[1] ?? ''
      // The signed link in the path has its own tests (page-sandbox.test.ts).
      return new URL(href, `http://kb.example/prefix${path}`).pathname.replace(/~[^/]+/, '~')
    }
    assert.equal(await filesOf(`/api/pages/${PRD}`), `/prefix/api/files/~/${PRD}/`)
    assert.equal(
      await filesOf(`/api/pages/${encodeURIComponent(PRD)}`),
      `/prefix/api/files/~/${PRD}/`,
      'an encoded id is one part of the URL',
    )
    assert.match(text, /<h1>/)
    const again = await call(kb, `/api/pages/${PRD}`, null, {
      headers: { 'if-none-match': etag },
    })
    assert.equal(again.status, 304)
    assert.equal((await call(kb, `/api/pages/${ADR}?kb=1`)).status, 200)
  })

  it('serves the files of a local page under /api/files, so its relative URLs work', async () => {
    const dir = await fixtureCopy()
    const docs = join(dir, 'pages', 'millwork')
    await writeFile(
      join(docs, 'prd', '2026-11-20-codegen', 'diagram.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
    )
    await mkdir(join(docs, 'assets'))
    await writeFile(join(docs, 'assets', 'site.css'), 'body { color: black }')
    await writeFile(join(docs, '.env'), 'SECRET=1')
    const { kb } = await testKb(db, { KB_INDEX: join(dir, 'index.json') })

    const base = `${ORIGIN}/api/files/${PRD}/`
    const svg = await kb.app.request(new URL('diagram.svg', base).href)
    assert.equal(svg.status, 200)
    assert.equal(svg.headers.get('content-type'), 'image/svg+xml')
    assert.equal(svg.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(svg.headers.get('content-security-policy'), 'sandbox')
    const css = await kb.app.request(new URL('../../assets/site.css', base).href)
    assert.equal(await css.text(), 'body { color: black }')
    assert.equal(css.headers.get('content-type'), 'text/css; charset=utf-8')

    for (const path of [
      '/api/files/millwork/.env',
      '/api/files/millwork/..%2F..%2Findex.json',
      '/api/files/millwork/assets',
      '/api/files/nothing/x.css',
      '/api/files/',
    ])
      assert.equal((await call(kb, path)).status, 404, path)
    assert.equal(
      (await call(kb, '/api/files/millwork/assets/site.css', null, { method: 'POST' })).status,
      404,
    )
  })

  it('answers 404 for a page that is not in the index, also for a path out of the folder', async () => {
    const { kb } = await testKb(db)
    for (const path of [
      '/api/pages/millwork/nothing',
      '/api/pages/..%2F..%2Fpackage.json',
      '/api/pages/%E0%A4%A',
      '/api/pages/',
    ])
      assert.equal((await call(kb, path)).status, 404, path)
    const body = await json(await call(kb, '/api/pages/millwork/nothing'))
    assert.deepEqual((body['errors'] as { status: string }[])[0]?.status, '404')
  })
})

describe('the user routes', () => {
  it('answers 401 with no session', async () => {
    const { kb } = await testKb(db)
    for (const path of ['/api/me', '/api/token', '/api/threads', '/api/documents'])
      assert.equal((await call(kb, path)).status, 401, path)
  })

  it('gives the user and a Dovetail token', async () => {
    const { kb } = await testKb(db)
    const me = await call(kb, '/api/me', ANA)
    assert.equal(me.headers.get('content-type'), 'application/vnd.api+json')
    assert.deepEqual(await me.json(), {
      data: {
        type: 'user',
        id: ANA.id,
        attributes: { login: 'ana', name: 'Ana Lima', avatarUrl: ANA.avatarUrl },
      },
      meta: {
        editor: true,
        tenants: [
          {
            org: 'ember-workbench',
            name: 'Ember Workbench',
            role: 'editor',
            kind: 'configured',
            publicComments: false,
            record: 'claude',
          },
        ],
        install: null,
      },
    })
    assert.equal(
      ((await json(await call(kb, '/api/me', CY)))['meta'] as { editor: boolean }).editor,
      false,
    )

    const token = await call(kb, '/api/token', ANA)
    assert.equal(token.headers.get('cache-control'), 'no-store')
    const body = (await token.json()) as { token: string; expiresAt: string }
    assert.ok(Date.parse(body.expiresAt) > Date.now())
    assert.deepEqual(await kb.auth.authenticate(body.token), ANA)
    const bearer = await call(kb, '/api/me', null, {
      headers: { authorization: `Bearer ${body.token}` },
    })
    assert.equal(bearer.status, 200, 'an agent can use the token')
  })

  it('signs in and out with the dev sign-in', async () => {
    const { kb } = await testKb(db)
    const signIn = await call(kb, '/auth/dev', null, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ login: 'ana' }),
    })
    assert.equal(signIn.status, 200)
    const cookie = signIn.headers.getSetCookie()[0]?.split(';')[0] ?? ''
    const me = await kb.app.request(`${ORIGIN}/api/me`, { headers: { cookie } })
    assert.equal(((await json(me))['data'] as { id: string }).id, 'gh:dev-ana')
    assert.equal((await call(kb, '/auth/logout', null, { method: 'POST' })).status, 204)
  })

  it('refuses a POST from another origin', async () => {
    const { kb } = await testKb(db)
    const response = await call(kb, '/auth/dev', null, {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: JSON.stringify({ login: 'ana' }),
    })
    assert.equal(response.status, 403)
    assert.equal(response.headers.getSetCookie().length, 0)
  })
})

describe('GET /api/threads', () => {
  it('gives the threads with their comments and users, and not a thread with no comment', async () => {
    const { kb } = await testKb(db)
    const open = await thread(kb, PRD, 'open', [ANA, BO])
    const resolved = await thread(kb, PRD, 'resolved', [BO])
    await thread(kb, PRD, 'open', [])
    const other = await thread(kb, ADR, 'open', [CY])

    const all = await json(await call(kb, '/api/threads', BO))
    const ids = (all['data'] as { id: string }[]).map(t => t.id)
    assert.deepEqual(ids.sort(), [open, resolved, other].sort())
    const included = all['included'] as { type: string; id: string }[]
    assert.equal(included.filter(r => r.type === 'comment').length, 4)
    assert.deepEqual(
      included
        .filter(r => r.type === 'user')
        .map(r => r.id)
        .sort(),
      [ANA.id, BO.id, CY.id],
    )

    const onPage = await json(
      await call(kb, `/api/threads?page=${encodeURIComponent(PRD)}&state=open`, BO),
    )
    assert.deepEqual(
      (onPage['data'] as { id: string }[]).map(t => t.id),
      [open],
    )
    assert.equal((await call(kb, '/api/threads?state=closed', BO)).status, 400)
  })

  it('answers 403 to a reader that is not an editor, unless the comments are public', async () => {
    const { kb } = await testKb(db)
    assert.equal((await call(kb, '/api/threads', CY)).status, 403)
    assert.equal((await call(kb, '/api/documents', CY)).status, 403)
    const { kb: open } = await testKb(db, { KB_PUBLIC_COMMENTS: '1' })
    assert.equal((await call(open, '/api/threads', CY)).status, 200)
    assert.equal((await call(open, '/api/documents', CY)).status, 200)
  })
})

describe('the documents and the publish', () => {
  it('lists the notes with their owners, and gives one note', async () => {
    const { kb } = await testKb(db)
    const id = await note(kb, 'Text.')
    const list = await json(await call(kb, '/api/documents', BO))
    assert.deepEqual(
      (list['data'] as { id: string }[]).map(d => d.id),
      [id],
    )
    assert.deepEqual(
      (list['included'] as { id: string }[]).map(u => u.id),
      [ANA.id],
    )
    const one = await json(await call(kb, `/api/documents/${id}`, BO))
    assert.equal((one['data'] as { id: string }).id, id)
    assert.equal((await call(kb, `/api/documents/${randomUUID()}`, BO)).status, 404)
    assert.equal((await call(kb, '/api/documents/not-a-uuid', BO)).status, 404)
  })

  it('answers 503 to a publish with no GitHub token, and 403 to a user that is not an editor', async () => {
    const { kb } = await testKb(db)
    const id = await note(kb, 'Text.')
    assert.equal(
      (await call(kb, `/api/documents/${id}/publish`, ANA, { method: 'POST' })).status,
      503,
    )
    assert.equal(
      (await call(kb, `/api/documents/${id}/publish`, CY, { method: 'POST' })).status,
      403,
    )
    assert.equal(
      (await call(kb, `/api/documents/${id}/publish`, null, { method: 'POST' })).status,
      401,
    )
    const evil = await call(kb, `/api/documents/${id}/publish`, ANA, {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    })
    assert.equal(evil.status, 403)
  })

  it('publishes with 202, and the note shows the merge of its pull request', async () => {
    const gh = new FakeGitHub()
    gh.addRepo('ember-workbench/millwork')
    const { kb, errors } = await testKb(db, { GITHUB_TOKEN: gh.token }, { fetch: gh.fetch })
    const id = await note(kb, 'Text.')

    const started = await call(kb, `/api/documents/${id}/publish`, BO, { method: 'POST' })
    assert.equal(started.status, 202)
    const publish = (d: Record<string, unknown>) =>
      (d['data'] as { attributes: { publish: { state: string } } }).attributes.publish
    assert.equal(publish(await json(started)).state, 'pending')
    await kb.publisher.settled()

    const open = await json(await call(kb, `/api/documents/${id}`, BO))
    assert.equal(publish(open).state, 'open')
    gh.merge('ember-workbench/millwork', 1)
    const merged = await json(await call(kb, `/api/documents/${id}`, BO))
    assert.equal(publish(merged).state, 'merged', 'a GET checks the open pull request')
    assert.deepEqual(errors, [])
  })
})

describe('the read-only API tokens of the agents', () => {
  it('give read access to the threads and the documents, and nothing else', async () => {
    const agent = makeApiToken('ci')
    const other = makeApiToken('old')
    const { kb } = await testKb(db, { KB_API_TOKENS: `${agent.entry},${other.entry}` })
    await thread(kb, PRD, 'open', [ANA])
    const id = await note(kb, 'Text.')
    const bearer = (token: string) => ({ headers: { authorization: `Bearer ${token}` } })

    const threads = await call(kb, '/api/threads', null, bearer(agent.token))
    assert.equal(threads.status, 200)
    assert.equal(((await json(threads))['data'] as unknown[]).length, 1)
    assert.equal((await call(kb, '/api/documents', null, bearer(other.token))).status, 200)
    assert.equal((await call(kb, `/api/documents/${id}`, null, bearer(agent.token))).status, 200)

    assert.equal(
      (await call(kb, '/api/threads', null, bearer(`${agent.token}x`))).status,
      401,
      'a wrong token',
    )
    assert.equal(
      (await call(kb, '/api/threads', null, { headers: { authorization: agent.token } })).status,
      401,
      'no Bearer',
    )
    for (const path of ['/api/me', '/api/token'])
      assert.equal((await call(kb, path, null, bearer(agent.token))).status, 401, path)
    const publish = await call(kb, `/api/documents/${id}/publish`, null, {
      method: 'POST',
      ...bearer(agent.token),
    })
    assert.equal(publish.status, 401, 'never on a write')
    assert.equal(await kb.auth.authenticate(agent.token), null, 'never for Dovetail')
    assert.equal(
      (await call(kb, '/api/flags', null, bearer(agent.token))).status,
      200,
      'the flags are public',
    )
  })

  it('are refused when KB_API_TOKENS is not set', async () => {
    const agent = makeApiToken('ci')
    const { kb } = await testKb(db)
    assert.equal(
      (
        await call(kb, '/api/threads', null, {
          headers: { authorization: `Bearer ${agent.token}` },
        })
      ).status,
      401,
    )
  })
})

describe('GET /api/flags', () => {
  it('gives the flags of the user, with KB_FLAGS', async () => {
    const flags = JSON.stringify({
      flags: { 'kb.editing': { key: 'kb.editing', gates: { groups: ['editors'] } } },
    })
    const { kb } = await testKb(db, { KB_FLAGS: flags })
    assert.deepEqual(await (await call(kb, '/api/flags')).json(), {
      'kb.comments': true,
      'kb.editing': false,
      'lumberyard.files': false,
    })
    assert.deepEqual(await (await call(kb, '/api/flags', ANA)).json(), {
      'kb.comments': true,
      'kb.editing': true,
      'lumberyard.files': false,
    })
    assert.deepEqual(await (await call(kb, '/api/flags', CY)).json(), {
      'kb.comments': true,
      'kb.editing': false,
      'lumberyard.files': false,
    })
  })
})

describe('the built app', () => {
  it('serves the files, and index.html for each app route', async () => {
    const { kb } = await testKb(db)
    const root = await call(kb, '/ember-workbench')
    assert.equal(root.status, 200)
    assert.equal(await root.text(), APP_HTML)
    assert.equal(root.headers.get('content-type'), 'text/html; charset=utf-8')
    assert.equal(root.headers.get('cache-control'), 'no-cache')

    const route = await call(kb, '/ember-workbench/notes/0b9f2c1e/edit')
    assert.equal(await route.text(), APP_HTML)

    const dotted = await call(kb, '/ember-workbench/p/millwork/prd/2026-11-20-release-1.2')
    assert.equal(await dotted.text(), APP_HTML, 'a page id can have a dot')

    const asset = await call(kb, '/assets/app-1a2b3c.js')
    assert.equal(await asset.text(), APP_JS)
    assert.equal(asset.headers.get('content-type'), 'text/javascript; charset=utf-8')
    assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable')

    assert.equal((await call(kb, '/assets/missing.js')).status, 404)
    assert.equal((await call(kb, '/api/nothing')).status, 404)
    assert.equal((await call(kb, '/auth/nothing')).status, 404)
    assert.equal((await call(kb, '/dovetail/nothing')).status, 404)
    assert.equal((await call(kb, '/', null, { method: 'POST' })).status, 404)
  })

  it('never serves a file out of the folder', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'kb-outside-'))
    await writeFile(join(outside, 'secret.txt'), 'secret')
    const { kb, config } = await testKb(db)
    await symlink(join(outside, 'secret.txt'), join(config.appDist, 'link.txt'))
    for (const path of [
      '/..%2Fsecret.txt',
      '/link.txt',
      '/assets/..%5C..%5Csecret.txt',
      '/..%2F..%2F..%2Fetc%2Fhosts',
    ]) {
      const response = await call(kb, path)
      assert.equal(response.status, 404, path)
      assert.ok(!(await response.text()).includes('secret'), path)
    }
    // The URL parser makes this path /etc/passwd: an app route, so it gets index.html.
    assert.equal(await (await call(kb, '/%2e%2e/%2e%2e/etc/passwd')).text(), APP_HTML)
  })

  it('says that the app is not built when the folder is missing', async () => {
    const { kb, config } = await testKb(db)
    await rm(config.appDist, { recursive: true })
    const response = await call(kb, '/ember-workbench/notes')
    assert.equal(response.status, 404)
    assert.match(await response.text(), /The app is not built/)
  })
})

describe('readConfig', () => {
  const base = { KB_INDEX: 'index.json', KB_SECRET: 'x'.repeat(32) }

  it('has defaults, and warns about what is missing', () => {
    const warnings: string[] = []
    const config = readConfig({ KB_INDEX: 'index.json' }, w => void warnings.push(w))
    assert.equal(config.port, 8787)
    assert.equal(config.host, '0.0.0.0')
    assert.equal(config.secret.length >= 32, true)
    assert.equal(config.workbenchRepo, 'joegaudet/joegaudet.github.io')
    assert.equal(config.workbenchDir, '')
    assert.equal(config.indexReloadSeconds, 300)
    assert.equal(config.publicUrl, null)
    assert.equal(config.devLogin, false)
    assert.deepEqual(
      warnings.map(w => w.split(' ')[0]),
      ['KB_SECRET', 'GITHUB_CLIENT_ID', 'GITHUB_APP_ID', 'GITHUB_TOKEN'],
    )
  })

  it('reads each value', () => {
    const config = readConfig({
      ...base,
      PORT: '0',
      KB_PUBLIC_URL: 'https://kb.example/app/',
      KB_PUBLIC_COMMENTS: '1',
      KB_DEV_LOGIN: 'true',
      KB_WORKBENCH_DIR: '/ember-workbench/',
      KB_WORKBENCH_REPO: 'me/site',
      KB_PR_CHECK_SECONDS: '0',
      GITHUB_CLIENT_ID: 'id',
      GITHUB_CLIENT_SECRET: 'secret',
    })
    assert.equal(config.port, 0)
    assert.equal(config.publicUrl, 'https://kb.example')
    assert.equal(config.publicComments, true)
    assert.equal(config.devLogin, true)
    assert.equal(config.workbenchDir, 'ember-workbench')
    assert.equal(config.workbenchRepo, 'me/site')
    assert.equal(config.prCheckSeconds, 0)
  })

  it('gives the first problem, in the order of the checks', () => {
    const wrong = {
      NODE_ENV: 'production',
      KB_DEV_LOGIN: '1',
      KB_SECRET: 'short',
      KB_DATABASE_KEY: 'short',
      KB_LOAD_SECRET: 'short',
      KB_WORKBENCH_REPO: 'nope',
      KB_WORKBENCH_DIR: '..',
      KB_EDITORS: 'ana',
      KB_GITHUB_ORG: '!',
      KB_TEAM_PREFIX: '!',
      GITHUB_CLIENT_ID: 'id',
      GITHUB_APP_ID: 'x',
      PORT: 'x',
      KB_PUBLIC_URL: 'x',
      KB_TENANT: '!',
      KB_API_TOKENS: 'x',
      KB_RECORD: 'x',
      KB_INDEX_RELOAD_SECONDS: 'x',
      KB_PR_CHECK_SECONDS: 'x',
      KB_PURGE_SECONDS: 'x',
      KB_OTLP_ENDPOINT: 'x',
    }
    const good: Record<string, string> = {
      KB_DEV_LOGIN: '0',
      KB_SECRET: 'x'.repeat(32),
      DATABASE_URL: 'postgres://db',
      KB_DATABASE_KEY: 'x'.repeat(32),
      KB_LOAD_SECRET: 'x'.repeat(32),
      KB_INDEX: 'index.json',
    }
    let env: Record<string, string | undefined> = wrong
    const order: string[] = []
    for (let i = 0; i < 40; i++) {
      let message = ''
      try {
        readConfig(env)
        break
      } catch (error) {
        message = (error as Error).message
      }
      const names = message.match(/[A-Z]+(?:_[A-Z]+)+|PORT/g) ?? []
      const name = names.find(n => env[n] !== good[n] && n !== 'NODE_ENV') ?? message
      order.push(name)
      env = { ...env, [name]: good[name] }
    }
    assert.deepEqual(order, [
      'KB_DEV_LOGIN',
      'KB_SECRET',
      'DATABASE_URL',
      'KB_DATABASE_KEY',
      'KB_LOAD_SECRET',
      'KB_INDEX',
      'KB_WORKBENCH_REPO',
      'KB_WORKBENCH_DIR',
      'KB_EDITORS',
      'KB_GITHUB_ORG',
      'KB_TEAM_PREFIX',
      'GITHUB_CLIENT_ID',
      'GITHUB_APP_ID',
      'PORT',
      'KB_PUBLIC_URL',
      'KB_TENANT',
      'KB_API_TOKENS',
      'KB_RECORD',
      'KB_INDEX_RELOAD_SECONDS',
      'KB_PR_CHECK_SECONDS',
      'KB_PURGE_SECONDS',
      'KB_OTLP_ENDPOINT',
    ])
  })

  it('refuses a wrong value', () => {
    const bad: [Record<string, string>, RegExp][] = [
      [{ KB_SECRET: 'x'.repeat(32) }, /KB_INDEX/],
      [{ ...base, KB_SECRET: 'short' }, /at least 32/],
      [{ KB_INDEX: 'i', NODE_ENV: 'production' }, /Set KB_SECRET/],
      [{ ...base, NODE_ENV: 'production', KB_DEV_LOGIN: '1' }, /KB_DEV_LOGIN/],
      [{ ...base, NODE_ENV: 'production' }, /Set DATABASE_URL/],
      [{ ...base, PORT: '70000' }, /PORT/],
      [{ ...base, PORT: 'eighty' }, /PORT/],
      [{ ...base, KB_PUBLIC_URL: 'ftp://kb.example' }, /http or https/],
      [{ ...base, KB_PUBLIC_URL: 'kb.example' }, /not a URL/],
      [{ ...base, KB_WORKBENCH_DIR: 'a/../b' }, /KB_WORKBENCH_DIR/],
      [{ ...base, KB_WORKBENCH_REPO: 'nope' }, /owner\/name/],
      [{ ...base, GITHUB_CLIENT_ID: 'id' }, /together/],
      [{ ...base, KB_TENANT: 'Not a login!' }, /KB_TENANT/],
      [{ ...base, KB_TENANT: 'api' }, /KB_TENANT cannot be api/],
      [{ ...base, KB_DATABASE_KEY: 'short' }, /KB_DATABASE_KEY must have at least 32/],
      [{ ...base, KB_LOAD_SECRET: 'short' }, /KB_LOAD_SECRET must have at least 32/],
      [{ ...base, GITHUB_APP_ID: '1' }, /GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY together/],
      [{ ...base, GITHUB_APP_PRIVATE_KEY: 'x' }, /GITHUB_APP_PRIVATE_KEY together/],
      [{ ...base, GITHUB_APP_ID: 'x', GITHUB_APP_PRIVATE_KEY: 'x' }, /must be a number/],
      [{ ...base, KB_GITHUB_ORG: 'a b' }, /KB_GITHUB_ORG/],
      [{ ...base, KB_TEAM_PREFIX: '-x' }, /KB_TEAM_PREFIX/],
      [{ ...base, KB_EDITORS: '' }, /Remove KB_EDITORS/],
    ]
    for (const [env, message] of bad)
      assert.throws(() => readConfig(env), message, JSON.stringify(env))
  })
})
