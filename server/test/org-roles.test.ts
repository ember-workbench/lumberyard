// The roles of the configured tenant from the teams of a GitHub organization (ADR-0010), with
// `githubOrgRoles` of @benchdog-ts/authz and a fake GitHub API.
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, it } from 'node:test'
import { Access, canReadPages } from '../src/access.ts'
import { readConfig } from '../src/config.ts'
import type { Db } from '../src/db.ts'
import { GitHub } from '../src/github.ts'
import { GitHubApp, publishToken } from '../src/github-app.ts'
import { ORG_ROLES_CACHE_MS, TEAM_ROLES, fixedRoles, orgTeamRoles } from '../src/org-roles.ts'
import type { RoleSource } from '../src/org-roles.ts'
import { TenantStore } from '../src/tenants.ts'
import type { KbUser } from '../src/types.ts'
import { APP_KEY, FakeAppGitHub } from './fake-github-app.ts'
import { testDb } from './helpers.ts'
import { sessionOf, testKb } from './kb.ts'
import { ANA, BO, CY } from './world.ts'

const ORG = 'Ember-Workbench'
const API = 'https://api.github.com'
const DAN: KbUser = { id: 'gh:104', login: 'dan', name: 'Dan Ek', avatarUrl: '' }
const DEV_ANA: KbUser = { id: 'gh:dev-ana', login: 'ana', name: 'ana', avatarUrl: '' }

let now: number
let gh: FakeAppGitHub
let app: GitHubApp
let errors: unknown[]
let source: RoleSource
let access: Access

function setup() {
  now = Date.parse('2026-12-15T10:00:00.000Z')
  errors = []
  gh = new FakeAppGitHub(APP_KEY.publicKey, '12345')
  gh.orgInstalls.set('ember-workbench', 77)
  // Ana is an owner of the org. Bo is in the editors, Cy in the viewers, Dan in both.
  gh.orgs.set(`${ORG}/ana`, { role: 'admin', state: 'active' })
  for (const login of ['bo', 'cy', 'dan'])
    gh.orgs.set(`${ORG}/${login}`, { role: 'member', state: 'active' })
  gh.teams.set(`${ORG}/lumberyard-editors/bo`, 'active')
  gh.teams.set(`${ORG}/lumberyard-viewers/cy`, 'active')
  gh.teams.set(`${ORG}/lumberyard-viewers/dan`, 'active')
  gh.teams.set(`${ORG}/lumberyard-editors/dan`, 'active')
  app = new GitHubApp({
    appId: '12345',
    privateKey: APP_KEY.pem,
    slug: 'lumberyard-kb',
    fetch: gh.fetch,
    now: () => now,
  })
  source = orgTeamRoles({
    org: ORG,
    teamPrefix: 'lumberyard-',
    token: () => app.orgToken(ORG),
    fetch: gh.fetch,
    now: () => now,
  })
  access = new Access({ roles: source, publicComments: false, onError: e => void errors.push(e) })
}

describe('orgTeamRoles', () => {
  beforeEach(setup)

  it('maps the teams with the teams option', () => {
    assert.deepEqual(TEAM_ROLES, { editors: 'editor', viewers: 'member' })
    assert.ok(ORG_ROLES_CACHE_MS <= 5 * 60_000)
  })

  it('gives owner to an org owner, editor to an editor, and member to a viewer', async () => {
    assert.equal((await access.grant(ANA)).role, 'owner')
    assert.equal((await access.grant(BO)).role, 'editor')
    assert.equal((await access.grant(CY)).role, 'member')
    assert.equal(await access.authorize(BO, 'kb', 'write'), true)
    assert.equal(await access.authorize(CY, 'kb', 'write'), false)
    assert.equal(await access.authorize(CY, 'page:p', 'write'), true, 'a member comments')
    assert.deepEqual(errors, [])
  })

  it('gives the higher role to a person in two teams', async () => {
    assert.equal((await access.grant(DAN)).role, 'editor')
  })

  it('gives no role with no team, and the pages stay public', async () => {
    gh.orgs.set(`${ORG}/zed`, { role: 'member', state: 'active' })
    const zed: KbUser = { id: 'gh:999', login: 'zed', name: 'zed', avatarUrl: '' }
    const grant = await access.grant(zed)
    assert.equal(grant.role, null)
    assert.equal(canReadPages(zed, grant), true)
    assert.equal(canReadPages(null, await access.grant(null)), true)
    assert.equal(await access.isEditor(zed), false)
    assert.equal(await access.canRead(zed), false)
  })

  it('gives no role for a pending team membership', async () => {
    gh.teams.set(`${ORG}/lumberyard-editors/bo`, 'pending')
    assert.equal((await access.grant(BO)).role, null)
  })

  it('keeps the meaning of KB_PUBLIC_COMMENTS', async () => {
    const open = new Access({ roles: source, publicComments: true })
    gh.orgs.delete(`${ORG}/cy`)
    assert.equal(await open.canRead(CY), true)
    assert.equal(await open.isEditor(CY), false)
  })

  it('refuses a write when GitHub fails, and keeps no stale role', async () => {
    assert.equal((await access.grant(BO)).role, 'editor')
    now += ORG_ROLES_CACHE_MS
    gh.failing.add(`/orgs/${ORG}/memberships/bo`)
    const grant = await access.grant(BO)
    assert.equal(grant.role, null)
    assert.equal(grant.publicRead, true)
    assert.equal(await access.authorize(BO, 'kb', 'write'), false)
    assert.equal(errors.length, 2, 'each failed check goes to onError')
    assert.match(String(errors[0]), /GitHub/)
  })

  it('refuses when the install token fails', async () => {
    gh.orgInstalls.clear()
    assert.equal((await access.grant(BO)).role, null)
    assert.equal(errors.length, 1)
  })

  it('ends the access after the cache period when a person leaves the team', async () => {
    assert.equal((await access.grant(BO)).role, 'editor')
    gh.teams.delete(`${ORG}/lumberyard-editors/bo`)
    now += ORG_ROLES_CACHE_MS - 1
    assert.equal((await access.grant(BO)).role, 'editor', 'the cache keeps the role')
    now += 1
    assert.equal((await access.grant(BO)).role, null)
    assert.equal(await access.authorize(BO, 'kb', 'write'), false)
  })

  it('does not ask GitHub for a dev user', async () => {
    const calls = gh.calls.length
    assert.equal((await access.grant(DEV_ANA)).role, null)
    assert.equal(gh.calls.length, calls)
  })

  it('asks for a token of the org install with the Members permission only', async () => {
    await access.grant(BO)
    assert.ok(gh.calls.includes(`GET /orgs/${ORG}/installation`))
    assert.deepEqual(gh.tokenRequests, [
      { installationId: 77, body: { permissions: { members: 'read' } } },
    ])
  })
})

describe('fixedRoles', () => {
  it('gives the role of the login, in any case, and no role else', async () => {
    const roles = fixedRoles({ Ana: 'editor', bo: 'owner' })
    assert.equal(await roles.roleFor(ANA), 'editor')
    assert.equal(await roles.roleFor(DEV_ANA), 'editor')
    assert.equal(await roles.roleFor(BO), 'owner')
    assert.equal(await roles.roleFor(CY), null)
  })
})

describe('the config of the org roles', () => {
  const base = { KB_INDEX: 'index.json', KB_SECRET: 'x'.repeat(32) }

  it('has the defaults Ember-Workbench and lumberyard-', () => {
    const config = readConfig(base)
    assert.equal(config.githubOrg, 'Ember-Workbench')
    assert.equal(config.teamPrefix, 'lumberyard-')
  })

  it('reads KB_GITHUB_ORG and KB_TEAM_PREFIX', () => {
    const config = readConfig({ ...base, KB_GITHUB_ORG: ' acme-labs ', KB_TEAM_PREFIX: 'kb-' })
    assert.equal(config.githubOrg, 'acme-labs')
    assert.equal(config.teamPrefix, 'kb-')
  })

  it('refuses a bad org or team prefix', () => {
    assert.throws(() => readConfig({ ...base, KB_GITHUB_ORG: 'a/b' }), /KB_GITHUB_ORG/)
    assert.throws(() => readConfig({ ...base, KB_TEAM_PREFIX: 'a b' }), /KB_TEAM_PREFIX/)
  })

  it('does not start when KB_EDITORS is still set', () => {
    assert.throws(() => readConfig({ ...base, KB_EDITORS: 'ana,bo' }), /KB_EDITORS/)
    assert.throws(() => readConfig({ ...base, KB_EDITORS: '' }), /lumberyard-editors/)
  })
})

describe('the server with roles from the org', () => {
  let db: Db

  before(async () => {
    db = await testDb()
  })

  after(async () => {
    await db.close()
  })

  beforeEach(setup)

  const env = {
    GITHUB_APP_ID: '12345',
    GITHUB_APP_PRIVATE_KEY: APP_KEY.pem,
    GITHUB_APP_SLUG: 'lumberyard-kb',
  }

  async function me(kb: Awaited<ReturnType<typeof testKb>>['kb'], user: KbUser) {
    const response = await kb.app.request('http://kb.test/api/me', {
      headers: { cookie: sessionOf(user) },
    })
    assert.equal(response.status, 200)
    return (await response.json()) as {
      meta: { editor: boolean; tenants: { org: string; role: string | null; kind: string }[] }
    }
  }

  it('takes the roles of the configured tenant from the teams of the org', async () => {
    const { kb } = await testKb(db, env, { fetch: gh.fetch, githubApi: API, roles: undefined })
    const bo = await me(kb, BO)
    assert.equal(bo.meta.editor, true)
    assert.equal(bo.meta.tenants.find(t => t.kind === 'configured')?.role, 'editor')
    assert.equal(await kb.tenants.authorize(BO, 'ember-workbench/kb', 'write'), true)
    assert.equal((await me(kb, ANA)).meta.tenants[0]?.role, 'owner')
    assert.equal((await me(kb, CY)).meta.editor, false)
    assert.equal(await kb.tenants.authorize(CY, 'ember-workbench/kb', 'write'), false)
    await kb.close()
  })

  it('refuses each write of the configured tenant when GitHub fails', async () => {
    const { kb, errors: seen } = await testKb(db, env, {
      fetch: gh.fetch,
      githubApi: API,
      roles: undefined,
    })
    gh.failing.add(`/orgs/${ORG}/memberships/bo`)
    assert.equal(await kb.tenants.authorize(BO, 'ember-workbench/kb', 'write'), false)
    assert.equal((await me(kb, BO)).meta.editor, false)
    assert.ok(seen.length > 0)
    const index = await kb.app.request('http://kb.test/api/index')
    assert.equal(index.status, 200, 'the pages stay public')
    await kb.close()
  })

  it('keeps the memberships of an installed tenant', async () => {
    const { kb } = await testKb(db, env, { fetch: gh.fetch, githubApi: API, roles: undefined })
    const store = new TenantStore(db)
    const acme = await store.upsertInstalled({
      installationId: 501,
      accountId: 9001,
      account: 'Acme-Labs',
      accountType: 'Organization',
    })
    await store.setMembership(acme.id, CY.id, 'editor')
    const cy = await me(kb, CY)
    assert.deepEqual(
      cy.meta.tenants.map(t => [t.org, t.role]),
      [
        ['ember-workbench', 'member'],
        ['acme-labs', 'editor'],
      ],
    )
    assert.ok(!gh.calls.some(call => call.includes('/teams/') && call.includes('Acme')))
    await kb.close()
  })
})

describe('the publish token of the app', () => {
  beforeEach(setup)

  it('asks for a token of one repo, with Contents and Pull requests write', async () => {
    gh.repoInstalls.set('ember-workbench/site', 78)
    const token = await app.repoToken('Ember-Workbench/site', {
      contents: 'write',
      pull_requests: 'write',
    })
    assert.deepEqual(gh.tokenScopes.get(token), {
      repositories: ['site'],
      permissions: { contents: 'write', pull_requests: 'write' },
    })
    assert.ok(gh.calls.includes('GET /repos/Ember-Workbench/site/installation'))
  })

  it('fails when the app is not on the repo', async () => {
    await assert.rejects(app.repoToken('Ember-Workbench/other', { contents: 'write' }), /install/)
  })

  it('publishes only to the repos of the org and of the Workbench repo owner', async () => {
    gh.repoInstalls.set('ember-workbench/site', 78)
    gh.repoInstalls.set('joegaudet/joegaudet.github.io', 79)
    gh.repoInstalls.set('acme-labs/widgets', 501)
    const token = publishToken(app, ['Ember-Workbench', 'joegaudet'])
    assert.match(await token('Ember-Workbench/site'), /^ghs_78_/)
    assert.match(await token('joegaudet/joegaudet.github.io'), /^ghs_79_/)
    await assert.rejects(token('Acme-Labs/widgets'), /GITHUB_TOKEN/)
    assert.ok(!gh.calls.includes('GET /repos/Acme-Labs/widgets/installation'))
  })

  it('publishes with the app on the server when GITHUB_TOKEN is not set', async () => {
    const db = await testDb()
    try {
      const { kb, config } = await testKb(
        db,
        { GITHUB_APP_ID: '12345', GITHUB_APP_PRIVATE_KEY: APP_KEY.pem },
        { fetch: gh.fetch, githubApi: API },
      )
      assert.equal(config.githubToken, null)
      assert.equal(kb.publisher.enabled, true)
      await kb.close()
      const dev = await testKb(
        db,
        { GITHUB_APP_ID: '12345', GITHUB_APP_PRIVATE_KEY: APP_KEY.pem },
        { fetch: gh.fetch, githubApi: API, appPublish: false },
      )
      assert.equal(dev.kb.publisher.enabled, false, 'a dev run does not publish with the app')
      await dev.kb.close()
      const plain = await testKb(db, {}, { fetch: gh.fetch, githubApi: API })
      assert.equal(plain.kb.publisher.enabled, false, 'no app and no GITHUB_TOKEN: 503')
      await plain.kb.close()
    } finally {
      await db.close()
    }
  })

  it('gives GitHub a token for each repo', async () => {
    const seen: string[] = []
    const github = new GitHub({
      token: async repo => `token-of-${repo}`,
      fetch: async (input, init) => {
        seen.push(`${String(input)} ${new Headers(init?.headers).get('authorization')}`)
        return Response.json({ default_branch: 'main' })
      },
      api: API,
    })
    assert.equal(await github.defaultBranch('Ember-Workbench/site'), 'main')
    assert.deepEqual(seen, [
      `${API}/repos/Ember-Workbench/site Bearer token-of-Ember-Workbench/site`,
    ])
  })
})
