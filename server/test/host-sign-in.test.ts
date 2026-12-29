// The sign-in of a host app (CONTRACT.md, "A host app"), and the roles from Benchdog: from the
// token of the host to the right to write in a room.
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import type { NotificationResource } from '@dovetail-ts/protocol'
import { Access } from '../src/access.ts'
import type { Kb } from '../src/app.ts'
import { BENCHDOG_ROLES_CACHE_MS, benchdogRoles } from '../src/benchdog-roles.ts'
import { readConfig } from '../src/config.ts'
import type { Db } from '../src/db.ts'
import { hostIdentity } from '../src/host-token.ts'
import type { KbUser } from '../src/types.ts'
import { APP_KEY, FakeAppGitHub } from './fake-github-app.ts'
import { fakeHost, fakeRoles, hostKey, sign, signWithPublicKey, unsigned } from './fake-host.ts'
import { testDb } from './helpers.ts'
import { sessionOf, testKb } from './kb.ts'
import { ANA, BO, PRD } from './world.ts'

const SECRET = 'a-secret-of-the-role-service-32-characters'
/** The fake GitHub, and the real `fetch` for the role service. */
const withRoles =
  (github: typeof fetch): typeof fetch =>
  (input, init) =>
    String(input).startsWith(roles.url) ? fetch(input, init) : github(input, init)

const ROOM = `ember-workbench/page:${PRD}`

let host: Awaited<ReturnType<typeof fakeHost>>
let roles: Awaited<ReturnType<typeof fakeRoles>>

beforeEach(async () => {
  host = await fakeHost()
  roles = await fakeRoles(SECRET)
})
afterEach(async () => {
  await host.close()
  await roles.close()
})

describe('hostIdentity', () => {
  const userOf = (token: string) => hostIdentity(host.url).userOf(token)
  const now = () => Math.floor(Date.now() / 1000)

  it('gives the person of a token', async () => {
    assert.deepEqual(await userOf(host.token()), {
      id: 'gh:101',
      login: 'ana',
      name: 'Ana Lima',
      avatarUrl: 'https://avatars.example/101',
    })
  })

  it('gives the login to a person with no name, and drops an avatar that is not https', async () => {
    const user = await userOf(host.token({ name: null, avatar_url: 'javascript:alert(1)' }))
    assert.deepEqual([user?.name, user?.avatarUrl], ['ana', ''])
  })

  it('refuses each token that is not for this server, or that lives too long', async () => {
    const bad: Record<string, object> = {
      'a different audience': { aud: 'kiln' },
      'a list of audiences': { aud: ['lumberyard', 'kiln'] },
      'a different issuer': { iss: 'https://other.example' },
      'an old token': { iat: now() - 600, exp: now() - 540 },
      'no end': { exp: undefined },
      'a long life': { exp: now() + 3600 },
      'a start in the future': { iat: now() + 600, exp: now() + 660 },
      'a dev user': { sub: 'gh:dev-ana' },
      'an agent': { sub: 'agent:ci' },
      'no login': { login: undefined },
      'a login that is a path': { login: '../bo' },
    }
    for (const [what, more] of Object.entries(bad))
      assert.equal(await userOf(host.token(more)), null, what)
  })

  it('refuses a wrong signature', async () => {
    const [key, other] = host.keys as [ReturnType<typeof hostKey>, ReturnType<typeof hostKey>]
    const claims = host.claims()
    const [head, body, mac] = host.token().split('.') as [string, string, string]
    const forged = Buffer.from(JSON.stringify(host.claims({ sub: 'gh:102' }))).toString('base64url')
    const bad: Record<string, string> = {
      'a key that the host does not have': sign(claims, hostKey()),
      'the kid of the host with a different key': sign(claims, { ...hostKey(), kid: key.kid }),
      'a different algorithm of a key of the host': sign(claims, other),
      'no signature': unsigned(claims),
      'the public key as a secret': signWithPublicKey(claims, key),
      'a changed body': `${head}.${forged}.${mac}`,
    }
    assert.ok(body)
    for (const [what, token] of Object.entries(bad)) assert.equal(await userOf(token), null, what)
  })
})

describe('benchdogRoles', () => {
  let now: number
  let errors: unknown[]
  let access: Access
  const source = () => benchdogRoles({ url: roles.url, secret: SECRET, now: () => now })
  const role = async (user: KbUser) => (await access.grant(user)).role

  beforeEach(() => {
    now = 0
    errors = []
    access = new Access({
      roles: source(),
      publicComments: false,
      onError: e => void errors.push(e),
    })
    roles.state.roles.set('ana', ['lumberyard-member', 'lumberyard-owner'])
    roles.state.roles.set('bo', ['lumberyard-editor'])
  })

  it('gives the highest role, and no role for the role of a different app', async () => {
    roles.state.roles.set('cy', ['kiln-owner', 'owner'])
    assert.equal(await role(ANA), 'owner')
    assert.equal(await role(BO), 'editor')
    assert.equal(await role({ ...BO, login: 'cy' }), null)
    assert.equal(await role({ ...BO, login: 'zed' }), null)
    assert.deepEqual(errors, [])
  })

  it('does not ask for a dev user', async () => {
    assert.equal(await role({ ...ANA, id: 'gh:dev-ana' }), null)
    assert.deepEqual(roles.state.calls, [])
  })

  it('asks one time for many checks, and again after the cache period', async () => {
    assert.ok(BENCHDOG_ROLES_CACHE_MS <= 60_000)
    await Promise.all([role(BO), role(BO), role({ ...BO, login: 'BO' })])
    assert.equal(roles.state.calls.length, 1)
    roles.state.roles.delete('bo')
    now = BENCHDOG_ROLES_CACHE_MS - 1
    assert.equal(await role(BO), 'editor', 'the cache keeps the role')
    now += 1
    assert.equal(await role(BO), null)
  })

  it('asks again after invalidate', async () => {
    const cached = source()
    assert.equal(await cached.roleFor(BO), 'editor')
    roles.state.roles.delete('bo')
    cached.invalidate('Bo')
    assert.equal(await cached.roleFor(BO), null)
    roles.state.roles.set('bo', ['lumberyard-member'])
    cached.invalidate()
    assert.equal(await cached.roleFor(BO), 'member')
  })

  it('gives no role for each failure, and does not keep the failure', async () => {
    const json = (body: unknown) => (r: { end(text: string): void }) => r.end(JSON.stringify(body))
    const good = { login: 'bo', app: 'lumberyard', roles: ['lumberyard-owner'] }
    const other = await fakeRoles(SECRET)
    other.state.answer = json(good)
    const failures: Record<string, NonNullable<typeof roles.state.answer>> = {
      'an error': r => void r.writeHead(500).end(),
      'a redirect to a good answer': r => void r.writeHead(302, { location: other.url }).end(),
      'a closed connection': r => void r.destroy(),
      'no JSON': r => void r.end('<html>'),
      'a different person': json({ ...good, login: 'ana' }),
      'a different app': json({ ...good, app: 'kiln' }),
      'no list': json({ ...good, roles: 'lumberyard-owner' }),
      'an empty answer': json(null),
    }
    for (const [what, answer] of Object.entries(failures)) {
      errors = []
      roles.state.answer = answer
      assert.equal(await role(BO), null, what)
      assert.equal(errors.length, 1, what)
      assert.doesNotMatch(String(errors[0]), new RegExp(SECRET))
      roles.state.answer = null
      assert.equal(await role(BO), 'editor', `after ${what}`)
      now += BENCHDOG_ROLES_CACHE_MS
    }
    assert.deepEqual(other.state.calls, [], 'the secret goes to no other server')
    await other.close()
  })
})

describe('the server with a host app', () => {
  let db: Db
  let kb: Kb
  let errors: unknown[]
  before(async () => void (db = await testDb()))
  after(() => db.close())
  beforeEach(async () => {
    roles.state.roles.set('ana', ['lumberyard-editor'])
    ;({ kb, errors } = await testKb(
      db,
      { KB_HOST_ISSUER: host.url, KB_ROLES_URL: roles.url, KB_ROLES_SECRET: SECRET },
      { roles: undefined },
    ))
  })
  afterEach(() => kb.close())

  const call = (
    path: string,
    token: string,
    headers: Record<string, string> = {},
    method = 'GET',
  ) =>
    kb.app.request(`http://kb.test${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...headers },
    })
  const me = async (response: Response) =>
    (await response.json()) as {
      data: { id: string; attributes: { name: string } }
      meta: { editor: boolean }
    }

  it('signs in the person of the token with the role from Benchdog, and sets no cookie', async () => {
    const response = await call('/api/me', host.token())
    assert.equal(response.status, 200)
    assert.deepEqual(response.headers.getSetCookie(), [])
    const { data, meta } = await me(response)
    assert.deepEqual([data.id, meta.editor], ['gh:101', true])
  })

  it('saves a new person, and each change of a person who is there', async () => {
    const dan = { sub: 'gh:104', login: 'dan', name: '王伟' }
    assert.equal((await call('/api/me', host.token(dan))).status, 200)
    assert.equal((await kb.repos.user('gh:104'))?.name, '王伟')
    const avatarUrl = 'https://avatars.example/new'
    for (const [claims, changed] of [
      [{ name: 'Dan Ek' }, { name: 'Dan Ek' }],
      [{ login: 'dan2' }, { login: 'dan2' }],
      [{ avatar_url: avatarUrl }, { avatarUrl }],
    ]) {
      await call('/api/me', host.token({ ...dan, ...claims }))
      const saved = await kb.repos.user('gh:104')
      assert.deepEqual({ ...saved, ...changed }, saved, JSON.stringify(changed))
    }
  })

  it('does not write to the database when nothing changed', async () => {
    const updated = async () =>
      (await db.query<{ updated_at: Date }>(`select updated_at from users where id = 'gh:101'`))
        .rows[0]!.updated_at
    await call('/api/me', host.token())
    const first = await updated()
    await call('/api/me', host.token())
    assert.deepEqual(await updated(), first)
  })

  it('gives a token for the live rooms, and Dovetail never takes the token of the host', async () => {
    const { token } = (await (await call('/api/token', host.token())).json()) as { token: string }
    const user = await kb.auth.authenticate(token)
    assert.equal(user?.id, 'gh:101')
    assert.equal(await kb.tenants.authorize(user, ROOM, 'write'), true)
    assert.equal(await kb.auth.authenticate(host.token()), null)
    assert.equal((await call('/api/me', token)).status, 200, 'the token of this server still works')
    assert.equal((await call('/api/token', token)).status, 401, 'a token does not renew itself')
  })

  it('opens the inbox of the person, over HTTP as the gateway calls it', async () => {
    const { url } = await kb.listen(0, '127.0.0.1')
    const inbox = (path: string, init: RequestInit = {}) =>
      fetch(`${url}/dovetail/notifications${path}`, init)
    const as = (token: string) => ({ authorization: `Bearer ${token}` })
    const store = kb.dovetail.notifications
    await store.add('gh:101', {
      type: 'notification',
      id: 'n1',
      attributes: {
        verb: 'commented',
        createdAt: '2026-12-29T10:00:00.000Z',
        readAt: null,
        seenAt: null,
        archivedAt: null,
      },
      relationships: {
        actor: { data: { type: 'user', id: BO.id } },
        target: { data: { type: 'page', id: PRD } },
      },
    } satisfies NotificationResource)
    const list = await inbox('', { headers: as(host.token()) })
    assert.equal(list.status, 200)
    assert.match(await list.text(), /"n1"/)
    const read = await inbox('/read-all', { method: 'POST', headers: as(host.token()) })
    assert.equal(read.status, 200)
    assert.equal(await store.unreadCount('gh:101'), 0)

    assert.equal((await inbox('', { headers: as(host.token({ aud: 'kiln' })) })).status, 401)
    const cookie = { cookie: sessionOf(BO) }
    assert.equal((await inbox('', { headers: cookie })).status, 401, 'never the cookie')
  })

  it('uses the token before the cookie, and a bad token never gives the user of the cookie', async () => {
    const cookie = sessionOf(BO)
    assert.equal((await me(await call('/api/me', host.token(), { cookie }))).data.id, 'gh:101')
    const bad = host.token({ aud: 'kiln' })
    assert.equal((await call('/api/me', bad, { cookie })).status, 401)
  })

  it('refuses a write that a page of a different origin started', async () => {
    const response = await call(
      '/api/notifications/read',
      host.token(),
      { origin: 'https://evil.example' },
      'POST',
    )
    assert.equal(response.status, 403)
  })

  it('answers 503 when the host does not give its keys, and the cookie sign-in still works', async () => {
    host.state.down = true
    const response = await call('/api/me', host.token())
    assert.equal(response.status, 503)
    assert.equal(errors.length, 1)
    const cookie = { headers: { cookie: sessionOf(BO) } }
    assert.equal((await kb.app.request('http://kb.test/api/me', cookie)).status, 200)
  })

  it('takes no role from the teams of the org when Benchdog gives the roles', async () => {
    roles.state.roles.clear()
    const gh = new FakeAppGitHub(APP_KEY.publicKey, '12345')
    gh.orgInstalls.set('ember-workbench', 77)
    gh.orgs.set('Ember-Workbench/ana', { role: 'admin', state: 'active' })
    const env = {
      KB_ROLES_URL: roles.url,
      KB_ROLES_SECRET: SECRET,
      GITHUB_APP_ID: '12345',
      GITHUB_APP_PRIVATE_KEY: APP_KEY.pem,
    }
    const both = (await testKb(db, env, { roles: undefined, fetch: withRoles(gh.fetch) })).kb
    try {
      const response = await both.app.request('http://kb.test/api/me', {
        headers: { cookie: sessionOf(ANA) },
      })
      assert.equal((await me(response)).meta.editor, false)
      assert.deepEqual(roles.state.calls, ['ana'])
    } finally {
      await both.close()
    }
  })

  it('refuses the token with no KB_HOST_ISSUER', async () => {
    const plain = (await testKb(db)).kb
    try {
      const response = await plain.app.request('http://kb.test/api/me', {
        headers: { authorization: `Bearer ${host.token()}` },
      })
      assert.equal(response.status, 401)
    } finally {
      await plain.close()
    }
  })
})

describe('the config of a host app', () => {
  const base = { KB_INDEX: 'index.json', KB_SECRET: 'x'.repeat(32) }
  const benchdog = { KB_ROLES_URL: 'http://kiln.internal:3000', KB_ROLES_SECRET: SECRET }

  it('is off by default', () => {
    const config = readConfig(base)
    assert.equal(config.hostIssuer, null)
    assert.equal(config.benchdogRoles, null)
  })

  it('reads each value, and gives no warning that is not true', () => {
    const warnings: string[] = []
    const env = { ...base, ...benchdog, KB_HOST_ISSUER: 'https://host.example/', GITHUB_TOKEN: 't' }
    const config = readConfig(env, w => void warnings.push(w))
    assert.equal(config.hostIssuer, 'https://host.example')
    assert.deepEqual(config.benchdogRoles, { url: 'http://kiln.internal:3000', secret: SECRET })
    assert.doesNotMatch(warnings.join('\n'), /nobody can sign in|cannot read the teams/)
  })

  it('refuses a wrong value, and does not show a secret', () => {
    const bad: [Record<string, string>, RegExp][] = [
      [{ KB_HOST_ISSUER: 'http://host.example' }, /KB_HOST_ISSUER must be https/],
      [{ KB_HOST_ISSUER: 'https://host.example/a' }, /KB_HOST_ISSUER must be an origin/],
      [{ KB_HOST_ISSUER: 'host' }, /KB_HOST_ISSUER is not a URL/],
      [{ KB_ROLES_URL: 'https://roles.example' }, /KB_ROLES_URL and KB_ROLES_SECRET together/],
      [{ KB_ROLES_SECRET: SECRET }, /KB_ROLES_URL and KB_ROLES_SECRET together/],
      [{ ...benchdog, KB_ROLES_SECRET: 'short' }, /KB_ROLES_SECRET must have at least 32/],
      [{ ...benchdog, KB_ROLES_SECRET: `${SECRET} b` }, /KB_ROLES_SECRET.*no space/],
      [{ ...benchdog, KB_ROLES_URL: 'http://roles.example' }, /KB_ROLES_URL must be https/],
      [{ ...benchdog, KB_ROLES_URL: 'https://roles.example/x' }, /KB_ROLES_URL must be an origin/],
    ]
    for (const [env, message] of bad)
      assert.throws(
        () => readConfig({ ...base, ...env }),
        (error: Error) => message.test(error.message) && !error.message.includes(SECRET),
        JSON.stringify(env),
      )
  })
})
