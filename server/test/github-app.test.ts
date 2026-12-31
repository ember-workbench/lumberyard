// The Lumberyard GitHub App (WI-3): the app JWT, the install tokens, the roles from GitHub, the
// check of a role each 10 minutes, the sign-in, and the links of the app from before the tenants.
import assert from 'node:assert/strict'
import { verify } from 'node:crypto'
import { after, before, beforeEach, describe, it } from 'node:test'
import type { Db } from '../src/db.ts'
import { GitHubError } from '../src/github.ts'
import { GitHubApp, MAX_CONTENTS_BYTES } from '../src/github-app.ts'
import { CHECK_MS, Memberships, githubIdOf } from '../src/memberships.ts'
import { TenantStore } from '../src/tenants.ts'
import type { Tenant, TenantRepo } from '../src/tenants.ts'
import { APP_KEY, FakeAppGitHub } from './fake-github-app.ts'
import { testDb } from './helpers.ts'
import { sessionOf, testKb } from './kb.ts'
import { ANA, world } from './world.ts'

const { publicKey, pem: PEM } = APP_KEY

const ORG: Tenant = {
  id: 'gh-9001',
  slug: 'acme-labs',
  account: 'Acme-Labs',
  accountId: 9001,
  accountType: 'Organization',
  kind: 'installed',
  installationId: 501,
  publicRead: true,
  state: 'active',
  uninstalledAt: null,
  record: 'claude',
}
const PERSONAL: Tenant = {
  ...ORG,
  id: 'gh-4242',
  slug: 'dana',
  account: 'dana',
  accountId: 4242,
  accountType: 'User',
  installationId: 502,
}
const PUBLIC: TenantRepo = {
  repo: 'Acme-Labs/widgets',
  repoId: 11,
  private: false,
  project: 'widgets',
}
const PRIVATE: TenantRepo = { repo: 'Acme-Labs/gears', repoId: 12, private: true, project: 'gears' }
const PERSON = { githubId: 101, login: 'ana' }

let now: number
let gh: FakeAppGitHub
let app: GitHubApp

function setup() {
  now = Date.parse('2026-12-06T10:00:00.000Z')
  gh = new FakeAppGitHub(publicKey, '12345')
  app = new GitHubApp({
    appId: '12345',
    privateKey: PEM,
    slug: 'lumberyard',
    fetch: gh.fetch,
    now: () => now,
  })
}

describe('the GitHub App', () => {
  beforeEach(setup)

  it('signs its JWT with its key, for 10 minutes at most', () => {
    const [head, body, signature] = app.jwt().split('.')
    assert.ok(head && body && signature)
    assert.ok(
      verify(
        'sha256',
        Buffer.from(`${head}.${body}`),
        publicKey,
        Buffer.from(signature, 'base64url'),
      ),
    )
    assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url').toString()), {
      alg: 'RS256',
      typ: 'JWT',
    })
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString()) as {
      iat: number
      exp: number
      iss: string
    }
    assert.equal(claims.iss, '12345')
    assert.ok(claims.exp - claims.iat <= 600)
  })

  it('takes a key with \\n in one line, as an environment variable has it', () => {
    const oneLine = new GitHubApp({ appId: '1', privateKey: PEM.replace(/\n/g, '\\n'), slug: null })
    assert.equal(oneLine.jwt().split('.').length, 3)
  })

  it('keeps an install token until 5 minutes before its end', async () => {
    now = Date.now()
    const first = await app.installationToken(501)
    assert.equal(await app.installationToken(501), first)
    assert.equal(gh.tokens, 1)
    now += 56 * 60_000
    assert.notEqual(await app.installationToken(501), first)
    assert.equal(gh.tokens, 2)
  })

  it('gives the link that installs it', () => {
    assert.equal(app.installUrl, 'https://github.com/apps/lumberyard/installations/new')
    assert.equal(new GitHubApp({ appId: '1', privateKey: PEM, slug: null }).installUrl, null)
  })

  it('reads the installs that a person can see', async () => {
    gh.installs.set('ghu_ana', [501, 502])
    assert.deepEqual(await app.installationsOf('ghu_ana'), [501, 502])
  })
})

describe('an answer of GitHub that is not what it must be', () => {
  beforeEach(setup)

  /** The app with a fetch that gives `answer` for the paths that end with `end`. */
  const broken = (end: string, answer: () => Response) =>
    new GitHubApp({
      appId: '12345',
      privateKey: PEM,
      slug: null,
      now: () => now,
      fetch: (async (input: string, init?: RequestInit) =>
        new URL(input).pathname.endsWith(end) ? answer() : gh.fetch(input, init)) as typeof fetch,
    })
  const fails = (work: Promise<unknown>, status: number, message: RegExp) =>
    assert.rejects(work, (e: unknown) => {
      assert.ok(e instanceof GitHubError)
      assert.equal(e.status, status)
      assert.match(e.message, message)
      return true
    })
  const SHA = 'a'.repeat(40)

  it('limits the calls: a 429, not a 403 that says that the install cannot see the repo', async () => {
    const limited = (headers: Record<string, string>) =>
      broken('/commits/HEAD', () => new Response('', { status: 403, headers }))
    const commitOf = (some: GitHubApp) => some.commitOf(501, 'Acme-Labs/gears')
    await fails(commitOf(limited({ 'x-ratelimit-remaining': '0' })), 429, /limits the calls/)
    await fails(commitOf(limited({ 'retry-after': '60' })), 429, /limits the calls/)
    await fails(commitOf(limited({ 'x-ratelimit-remaining': '9' })), 403, /refused the commit/)
    // The secondary limit can come with no header: only the message says it.
    const says = (message: string) =>
      broken('/commits/HEAD', () =>
        Response.json({ message }, { status: 403, headers: { 'x-ratelimit-remaining': '9' } }),
      )
    const secondary = 'You have exceeded a secondary rate limit. Please wait a few minutes.'
    await fails(commitOf(says(secondary)), 429, /limits the calls/)
    await fails(commitOf(says('API Rate Limit exceeded for installation.')), 429, /limits/)
    const denied = 'Resource not accessible by integration'
    await fails(commitOf(says(denied)), 403, /refused the commit/)
  })

  it('gives no install token', async () => {
    const noJson = broken('/access_tokens', () => new Response('<html>'))
    await fails(noJson.installationToken(501), 502, /gave no an install token/)
    const noToken = broken('/access_tokens', () => Response.json({}))
    await fails(noToken.installationToken(501), 502, /gave no install token/)
  })

  it('keeps a token with no time of its end for one hour', async () => {
    let given = 0
    const answer = () => Response.json({ token: `t${++given}`, expires_at: 'never' })
    const some = broken('/access_tokens', answer)
    assert.equal(await some.installationToken(501), 't1')
    now += 54 * 60_000
    assert.equal(await some.installationToken(501), 't1')
    now += 2 * 60_000
    assert.equal(await some.installationToken(501), 't2')
  })

  it('looks up the install again after a token that GitHub refused', async () => {
    gh.orgInstalls.set('acme-labs', 501)
    gh.repoInstalls.set('acme-labs/gears', 501)
    gh.failing.add('/app/installations/501/access_tokens')
    await fails(app.orgToken('Acme-Labs'), 500, /refused/)
    await fails(app.repoToken('Acme-Labs/gears', { contents: 'read' }), 500, /refused/)
    gh.failing.clear()
    await app.orgToken('Acme-Labs')
    await app.repoToken('Acme-Labs/gears', { contents: 'read' })
    for (const route of ['/orgs/Acme-Labs/installation', '/repos/Acme-Labs/gears/installation'])
      assert.equal(gh.calls.filter(c => c === `GET ${route}`).length, 2, route)
    await fails(app.repoToken('gears', { contents: 'read' }), 400, /No repo gears/)
    const noId = broken('/installation', () => Response.json({}))
    await fails(noId.orgToken('Acme-Labs'), 502, /gave no install on the org/)
  })

  it('gives a bad commit, a file that it refuses, or a bad tarball', async () => {
    const commit = broken('/commits/HEAD', () => new Response('nope'))
    await fails(commit.commitOf(501, 'Acme-Labs/gears'), 502, /gave no commit/)
    const file = broken('/a.txt', () => new Response('', { status: 500 }))
    await fails(file.contents(501, 'Acme-Labs/gears', 'a.txt', SHA), 500, /refused a file/)
    const large = broken('/a.txt', () => new Response(new Uint8Array(MAX_CONTENTS_BYTES + 1)))
    await fails(large.contents(501, 'Acme-Labs/gears', 'a.txt', SHA), 502, /too large/)
    const link = broken(SHA, () => {
      const headers = { location: 'file:///etc/passwd' }
      return new Response(null, { status: 302, headers })
    })
    await fails(link.tarball(501, 'Acme-Labs/gears', SHA), 502, /bad tarball link/)
    const loop = broken(SHA, () => {
      const headers = { location: `https://api.github.com/${SHA}` }
      return new Response(null, { status: 302, headers })
    })
    await fails(loop.tarball(501, 'Acme-Labs/gears', SHA), 302, /refused the tarball/)
  })

  it('reads each page of the installs of a person, and skips an item with no id', async () => {
    let page = 0
    const list = broken('/user/installations', () => {
      page++
      const ids = page === 1 ? Array.from({ length: 100 }, (_, id) => ({ id })) : [null, { id: 7 }]
      return Response.json({ installations: ids })
    })
    const ids = await list.installationsOf('ghu_ana')
    assert.equal(ids.length, 101)
    assert.equal(ids.at(-1), 7)
    const none = broken('/user/installations', () => Response.json({}))
    assert.deepEqual(await none.installationsOf('ghu_ana'), [])
  })
})

describe('the role of a person from GitHub', () => {
  beforeEach(setup)

  it('makes the account of a person the owner, with no call', async () => {
    assert.equal(await app.roleOf(PERSONAL, [PUBLIC], { githubId: 4242, login: 'dana' }), 'owner')
    assert.deepEqual(gh.calls, [])
  })

  it('makes an admin of the organization the owner', async () => {
    gh.orgs.set('Acme-Labs/ana', { role: 'admin', state: 'active' })
    assert.equal(await app.roleOf(ORG, [PUBLIC], PERSON), 'owner')
  })

  it('makes a person with push on a repo an editor', async () => {
    gh.orgs.set('Acme-Labs/ana', { role: 'member', state: 'active' })
    gh.permissions.set('Acme-Labs/gears/ana', 'write')
    assert.equal(await app.roleOf(ORG, [PUBLIC, PRIVATE], PERSON), 'editor')
    gh.permissions.set('Acme-Labs/gears/ana', 'admin')
    assert.equal(await app.roleOf(ORG, [PRIVATE], PERSON), 'editor', 'an outside admin of a repo')
  })

  it('makes a member of the organization, or a reader of a private repo, a member', async () => {
    gh.orgs.set('Acme-Labs/ana', { role: 'member', state: 'active' })
    assert.equal(await app.roleOf(ORG, [PUBLIC], PERSON), 'member')
    gh.orgs.clear()
    assert.equal(await app.roleOf(ORG, [PRIVATE], PERSON), 'member')
  })

  it('gives no role for the read of a public repo, or an invitation that is not accepted', async () => {
    assert.equal(await app.roleOf(ORG, [PUBLIC], PERSON), null)
    gh.orgs.set('Acme-Labs/ana', { role: 'admin', state: 'pending' })
    gh.permissions.set('Acme-Labs/gears/ana', 'none')
    assert.equal(await app.roleOf(ORG, [PUBLIC, PRIVATE], PERSON), null)
  })

  it('gives no role of the person who has the old login of a renamed person now', async () => {
    gh.orgs.set('Acme-Labs/ana', { role: 'admin', state: 'active' })
    gh.permissions.set('Acme-Labs/gears/ana', 'write')
    gh.logins.set('ana', 999)
    assert.equal(await app.roleOf(ORG, [PRIVATE], PERSON), null)
    gh.logins.set('ana', PERSON.githubId)
    assert.equal(await app.roleOf(ORG, [PRIVATE], PERSON), 'owner')
  })

  it('stops at the first repo with push, and reads at most 50 repos', async () => {
    const many = Array.from({ length: 80 }, (_, i) => ({
      ...PRIVATE,
      repo: `Acme-Labs/r${i}`,
      repoId: i,
    }))
    for (const r of many) gh.permissions.set(`${r.repo}/ana`, 'none')
    assert.equal(await app.roleOf(ORG, many, PERSON), null)
    const reads = () => gh.calls.filter(c => c.includes('/collaborators/')).length
    assert.equal(reads(), 50)
    gh.permissions.set('Acme-Labs/r1/ana', 'write')
    assert.equal(await app.roleOf(ORG, many, PERSON), 'editor')
    assert.equal(reads(), 52, 'the second repo has push, so it reads two')
  })

  it('gives no role with no install, and none for a repo that GitHub does not find', async () => {
    assert.equal(await app.roleOf({ ...ORG, installationId: null }, [PRIVATE], PERSON), null)
    assert.deepEqual(gh.calls, [])
    const fetchNone = (async (input: string, init?: RequestInit) =>
      input.includes('/collaborators/')
        ? new Response(null, { status: 404 })
        : gh.fetch(input, init)) as typeof fetch
    const none = new GitHubApp({ appId: '12345', privateKey: PEM, slug: null, fetch: fetchNone })
    assert.equal(await none.roleOf(ORG, [PRIVATE], PERSON), null)
  })

  it('throws a GitHubError when GitHub fails', async () => {
    gh.failing.add('/orgs/Acme-Labs/memberships/ana')
    await assert.rejects(
      app.roleOf(ORG, [PUBLIC], PERSON),
      (e: unknown) => e instanceof GitHubError && e.status === 500,
    )
  })
})

describe('the memberships', () => {
  let db: Db
  let store: TenantStore
  let acme: Tenant
  let errors: unknown[]

  before(async () => {
    db = await testDb()
  })

  after(async () => {
    await db.close()
  })

  beforeEach(async () => {
    setup()
    await world(db)
    store = new TenantStore(db)
    acme = await store.upsertInstalled({
      installationId: 501,
      accountId: 9001,
      account: 'Acme-Labs',
      accountType: 'Organization',
    })
    await store.setRepos(acme.id, [PRIVATE])
    errors = []
  })

  const memberships = (withApp = true) =>
    new Memberships({
      store,
      app: withApp ? app : null,
      now: () => now,
      onError: e => void errors.push(e),
    })

  it('knows the GitHub id of a user', () => {
    assert.equal(githubIdOf(ANA), 101)
    assert.equal(githubIdOf({ ...ANA, id: 'gh:dev-ana' }), null)
    assert.equal(githubIdOf({ ...ANA, id: 'agent:ci' }), null)
  })

  it('takes the role from the table with no GitHub App, or for a dev user', async () => {
    await store.setMembership(acme.id, ANA.id, 'editor')
    assert.equal(await memberships(false).role(acme, ANA), 'editor')
    const dev = { ...ANA, id: 'gh:dev-ana' }
    assert.equal(await memberships().role(acme, dev), null)
    assert.deepEqual(gh.calls, [])
  })

  it('keeps a role for 10 minutes, then checks it with GitHub again', async () => {
    gh.permissions.set('Acme-Labs/gears/ana', 'write')
    const m = memberships()
    assert.equal(await m.role(acme, ANA), 'editor')
    assert.equal((await store.membership(acme.id, ANA.id))?.role, 'editor')
    const calls = gh.calls.length
    now += CHECK_MS - 1000
    // The table keeps the time of the database; the check compares it with the clock of the test.
    await db.query(`update memberships set checked_at = $1`, [
      new Date(Date.parse('2026-12-06T10:00:00.000Z')).toISOString(),
    ])
    assert.equal(await m.role(acme, ANA), 'editor')
    assert.equal(gh.calls.length, calls, 'no call in the 10 minutes')
    now += 2000
    gh.permissions.set('Acme-Labs/gears/ana', 'read')
    assert.equal(await m.role(acme, ANA), 'member')
    assert.equal((await store.membership(acme.id, ANA.id))?.role, 'member')
  })

  it('checks a person with no role once each 10 minutes', async () => {
    gh.permissions.set('Acme-Labs/gears/ana', 'none')
    const m = memberships()
    assert.equal(await m.role(acme, ANA), null)
    const calls = gh.calls.length
    assert.equal(await m.role(acme, ANA), null)
    assert.equal(gh.calls.length, calls)
    now += CHECK_MS + 1000
    gh.permissions.set('Acme-Labs/gears/ana', 'write')
    assert.equal(
      await m.role(acme, ANA),
      'editor',
      'a new collaborator gets a role after 10 minutes',
    )
  })

  it('removes the role of a person who lost access', async () => {
    await store.setMembership(acme.id, ANA.id, 'editor')
    await db.query(`update memberships set checked_at = now() - interval '1 hour'`)
    now = Date.now()
    gh.permissions.set('Acme-Labs/gears/ana', 'none')
    assert.equal(await memberships().role(acme, ANA), null)
    assert.equal(await store.membership(acme.id, ANA.id), null)
  })

  it('keeps the role of the table when GitHub fails', async () => {
    await store.setMembership(acme.id, ANA.id, 'editor')
    await db.query(`update memberships set checked_at = now() - interval '1 hour'`)
    now = Date.now()
    gh.failing.add('/orgs/Acme-Labs/memberships/ana')
    assert.equal(await memberships().role(acme, ANA), 'editor')
    assert.ok(errors[0] instanceof GitHubError)
  })

  it('gives no role to a person with no role in the table when GitHub fails', async () => {
    gh.failing.add('/orgs/Acme-Labs/memberships/ana')
    assert.equal(await memberships().role(acme, ANA), null)
    assert.equal(errors.length, 1)
  })

  it('reads no installs at the sign-in of a dev user, or with no GitHub App', async () => {
    await store.setMembership(acme.id, ANA.id, 'editor')
    await memberships(false).signIn(ANA, 'ghu_ana')
    await memberships().signIn({ ...ANA, id: 'gh:dev-ana' }, 'ghu_ana')
    assert.deepEqual(gh.calls, [])
    assert.equal((await store.membership(acme.id, ANA.id))?.role, 'editor')
  })

  it('reads the installs of a person at the sign-in, and removes a tenant that the person cannot see', async () => {
    const beta = await store.upsertInstalled({
      installationId: 502,
      accountId: 9002,
      account: 'Beta',
      accountType: 'Organization',
    })
    await store.setRepos(beta.id, [{ ...PRIVATE, repo: 'Beta/gears' }])
    await store.setMembership(beta.id, ANA.id, 'editor')
    await store.setMembership('ember-workbench', ANA.id, 'editor')
    gh.installs.set('ghu_ana', [501, 999])
    gh.permissions.set('Acme-Labs/gears/ana', 'write')
    await memberships().signIn(ANA, 'ghu_ana')
    const list = (await store.memberships(ANA.id)).map(m => [m.tenant.slug, m.role])
    assert.deepEqual(list, [
      ['acme-labs', 'editor'],
      ['ember-workbench', 'editor'],
    ])
  })
})

describe('the links of the app', () => {
  let db: Db

  before(async () => {
    db = await testDb()
  })

  after(async () => {
    await db.close()
  })

  it('sends a link from before the tenants to the configured tenant', async () => {
    const { kb } = await testKb(db)
    const cases: [string, string][] = [
      ['/', '/ember-workbench'],
      [
        '/p/millwork/prd/2026-11-20-codegen?section=goals',
        '/ember-workbench/p/millwork/prd/2026-11-20-codegen?section=goals',
      ],
      ['/comments', '/ember-workbench/comments'],
      ['/notes', '/ember-workbench/notes'],
      ['/notes/new', '/ember-workbench/notes/new'],
    ]
    for (const [from, to] of cases) {
      const response = await kb.app.request(`http://kb.test${from}`)
      assert.equal(response.status, 302, from)
      assert.equal(response.headers.get('location'), to, from)
    }
    for (const path of ['/ember-workbench/p/x', '/acme-labs/notes/new', '/ember-workbench'])
      assert.equal((await kb.app.request(`http://kb.test${path}`)).status, 200, path)
    assert.equal((await kb.app.request('http://kb.test/assets/app-1a2b3c.js')).status, 200)
  })

  it('gives the install link of the app in /api/me', async () => {
    const me = async (env: Record<string, string>) => {
      const { kb } = await testKb(db, env)
      const response = await kb.app.request('http://kb.test/api/me', {
        headers: { cookie: sessionOf(ANA) },
      })
      return ((await response.json()) as { meta: { install: string | null } }).meta.install
    }
    assert.equal(await me({}), null)
    assert.equal(
      await me({
        GITHUB_APP_ID: '12345',
        GITHUB_APP_PRIVATE_KEY: PEM.replace(/\n/g, '\\n'),
        GITHUB_APP_SLUG: 'lumberyard',
      }),
      'https://github.com/apps/lumberyard/installations/new',
    )
  })
})
