// Sign-in: the signer, the access rules, GitHub OAuth on a fake GitHub, the dev sign-in, the
// session cookie, the Dovetail token and the origin check.
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, it } from 'node:test'
import { Hono } from 'hono'
import {
  Access,
  Auth,
  OAUTH_COOKIE,
  SESSION_COOKIE,
  Signer,
  isKbRoom,
  safeReturn,
} from '../src/auth.ts'
import type { AuthOptions } from '../src/auth.ts'
import type { Db } from '../src/db.ts'
import { fixedRoles } from '../src/org-roles.ts'
import { Repos } from '../src/repos.ts'
import type { KbUser } from '../src/types.ts'
import { FakeGitHub } from './fake-github.ts'
import { testDb } from './helpers.ts'
import { ANA, BO, world } from './world.ts'

const SECRET = 'a-test-secret-with-more-than-32-characters'
const DOC = 'doc:0b9f2c1e-4d6a-4c3b-9e8f-1a2b3c4d5e6f'

describe('Signer', () => {
  const signer = new Signer(SECRET)
  const later = Date.now() + 60_000

  it('needs a secret of 32 characters or more', () => {
    assert.throws(() => new Signer('short'), /at least 32 characters/)
  })

  it('gives back the signed value only for the same purpose, before it expires', () => {
    const signed = signer.sign('session', { u: 'gh:1', e: later })
    assert.deepEqual(signer.verify('session', signed), { u: 'gh:1', e: later })
    assert.equal(signer.verify('token', signed), null, 'another purpose')
    assert.equal(signer.verify('session', signed, later), null, 'expired')
    assert.equal(new Signer(`${SECRET}!`).verify('session', signed), null, 'another secret')
  })

  it('refuses a changed or bad value', () => {
    const signed = signer.sign('session', { u: 'gh:1', e: later })
    const [body, mac] = signed.split('.')
    const other = Buffer.from(JSON.stringify({ u: 'gh:2', e: later })).toString('base64url')
    assert.equal(signer.verify('session', `${other}.${mac}`), null)
    assert.equal(signer.verify('session', `${body}.${mac}.x`), null)
    assert.equal(signer.verify('session', `${body}.`), null)
    assert.equal(signer.verify('session', undefined), null)
    assert.equal(signer.verify('session', signer.sign('session', { u: 'gh:1' })), null, 'no expiry')
    assert.equal(signer.verify('session', signer.sign('session', [1, 2])), null, 'not an object')
  })
})

describe('Access', () => {
  const user = (login: string): KbUser => ({ id: `gh:${login}`, login, name: login, avatarUrl: '' })
  const closed = new Access({ roles: fixedRoles({ Ana: 'editor' }), publicComments: false })
  const open = new Access({ roles: fixedRoles({ ana: 'editor' }), publicComments: true })
  const ana = user('ANA')
  const zed = user('zed')

  it('knows the rooms of the knowledge base', () => {
    assert.ok(isKbRoom('kb'))
    assert.ok(isKbRoom('page:millwork/prd/x'))
    assert.ok(isKbRoom(DOC))
    assert.ok(isKbRoom('file:plan-1'))
    assert.ok(!isKbRoom('page:'))
    assert.ok(!isKbRoom('doc:notes'))
    for (const bad of ['file:', 'file:A', 'file:a/b', `file:${'a'.repeat(65)}`])
      assert.ok(!isKbRoom(bad), bad)
    assert.ok(!isKbRoom('doc:0B9F2C1E-4D6A-4C3B-9E8F-1A2B3C4D5E6F'))
    assert.ok(!isKbRoom('user:gh:1'))
    assert.ok(!isKbRoom('other'))
  })

  it('lets an editor join and write each room, in any case of the login', async () => {
    assert.ok(await closed.isEditor(ana))
    for (const room of ['kb', 'page:p', DOC])
      for (const action of ['join', 'write'] as const)
        assert.equal(await closed.authorize(ana, room, action), true)
    assert.equal(await closed.authorize(ana, 'other', 'join'), false)
    assert.equal(
      await closed.authorize(ana, 'user:gh:zed', 'join'),
      false,
      'not the room of another user',
    )
  })

  it('lets each user join only the own user room, when the comments are not public', async () => {
    assert.equal(await closed.authorize(zed, 'user:gh:zed', 'join'), true)
    for (const room of ['kb', 'page:p', DOC])
      assert.equal(await closed.authorize(zed, room, 'join'), false)
    assert.equal(await closed.authorize(null, 'kb', 'join'), false)
    assert.equal(await closed.canRead(zed), false)
    assert.equal(await closed.canRead(ana), true)
    assert.equal(await closed.canRead(null), false)
  })

  it('lets a signed-in user read kb and the pages with public comments, but not write or open notes', async () => {
    assert.equal(await open.canRead(zed), true)
    assert.equal(await open.authorize(zed, 'kb', 'join'), true)
    assert.equal(await open.authorize(zed, 'page:p', 'join'), true)
    assert.equal(await open.authorize(zed, 'page:p', 'write'), false)
    assert.equal(await open.authorize(zed, DOC, 'join'), false)
    assert.equal(await open.authorize(zed, 'file:plan-1', 'join'), false)
    assert.equal(await open.authorize(null, 'page:p', 'join'), false)
  })

  it('refuses all writes with no role source', async () => {
    const none = new Access({ roles: null, publicComments: true })
    assert.equal(await none.authorize(ana, 'page:p', 'write'), false)
    assert.equal(await none.isEditor(ana), false)
  })
})

describe('safeReturn', () => {
  it('keeps a path of this site, and gives / for each other value', () => {
    assert.equal(safeReturn('/notes/x?y=1#z'), '/notes/x?y=1#z')
    for (const bad of [
      undefined,
      '',
      'https://evil.example/',
      '//evil.example',
      '/\\evil.example',
      '/\t/evil.example',
      '/\n/evil.example',
      'notes',
    ])
      assert.equal(safeReturn(bad), '/', String(bad))
  })

  it('gives a path that a browser reads as a path of this site, for each input', () => {
    const site = 'https://kb.example'
    const parts = ['/', '\\', '.', '..', '%2e', '%2f', '\t', '?', '#', ':', '@', 'other.example']
    let inputs = ['']
    for (let length = 1; length <= 5; length++) {
      inputs = inputs.flatMap(input => parts.map(part => input + part))
      if (length === 5) inputs = inputs.filter(input => input.startsWith('/'))
      const bad = inputs.filter(input => {
        const back = safeReturn(input)
        return !back.startsWith('/') || new URL(back, site).origin !== site
      })
      assert.equal(bad.length, 0)
    }
  })
})

describe('Auth', () => {
  let db: Db
  let repos: Repos
  let gh: FakeGitHub
  let now: number

  before(async () => {
    db = await testDb()
  })

  after(async () => {
    await db.close()
  })

  beforeEach(async () => {
    repos = (await world(db)).repos
    gh = new FakeGitHub()
    now = Date.parse('2026-12-06T10:00:00.000Z')
  })

  function server(change: Partial<AuthOptions> = {}) {
    const auth = new Auth({
      signer: new Signer(SECRET),
      repos,
      meta: async user => ({
        editor: await new Access({
          roles: fixedRoles({ ana: 'editor' }),
          publicComments: false,
        }).isEditor(user),
      }),
      publicUrl: 'https://kb.example',
      github: { clientId: 'client-1', clientSecret: 'secret-1' },
      devLogin: false,
      fetch: gh.fetch,
      now: () => now,
      ...change,
    })
    const app = new Hono()
    app.use('*', auth.sameOrigin())
    app.route('/auth', auth.routes())
    app.get('/me', async c => {
      const user = await auth.user(c)
      return user ? c.json(user) : c.body(null, 401)
    })
    app.post('/thing', c => c.text('ok'))
    return { auth, app }
  }

  /** The cookies of a response: name → { value, attributes }. */
  function cookies(response: Response) {
    const found = new Map<string, { value: string; attributes: string }>()
    for (const line of response.headers.getSetCookie()) {
      const [pair = '', ...rest] = line.split(';')
      const at = pair.indexOf('=')
      found.set(pair.slice(0, at), { value: pair.slice(at + 1), attributes: rest.join(';').trim() })
    }
    return found
  }

  /** Signs in Ana (GitHub id 4242) with OAuth, and gives the session cookie. */
  async function githubSignIn(app: Hono, returnTo = '/notes/x') {
    gh.codes.set('code-1', 'gho_user_token')
    gh.users.set('gho_user_token', {
      id: 4242,
      login: 'Ana',
      name: 'Ana Lima',
      avatar_url: 'https://avatars.example/4242',
    })
    const start = await app.request(`/auth/github?return=${encodeURIComponent(returnTo)}`)
    const location = new URL(start.headers.get('location') ?? '')
    const oauth = cookies(start).get(OAUTH_COOKIE)
    assert.ok(oauth)
    const state = location.searchParams.get('state') ?? ''
    const back = await app.request(`/auth/github/callback?code=code-1&state=${state}`, {
      headers: { cookie: `${OAUTH_COOKIE}=${oauth.value}` },
    })
    return { start, location, oauth, back, session: cookies(back).get(SESSION_COOKIE) }
  }

  it('signs in with GitHub: a state cookie, the code for a token, the user, and a session cookie', async () => {
    const { app } = server()
    const { start, location, oauth, back, session } = await githubSignIn(app)

    assert.equal(start.status, 302)
    assert.equal(location.origin + location.pathname, 'https://github.com/login/oauth/authorize')
    assert.equal(location.searchParams.get('client_id'), 'client-1')
    assert.equal(
      location.searchParams.get('redirect_uri'),
      'https://kb.example/auth/github/callback',
    )
    assert.equal(location.searchParams.get('allow_signup'), 'false')
    assert.ok((location.searchParams.get('state') ?? '').length >= 32)
    assert.match(oauth.attributes, /HttpOnly/)
    assert.match(oauth.attributes, /Path=\/auth/)
    assert.match(oauth.attributes, /Secure/)

    assert.equal(back.status, 302)
    assert.equal(back.headers.get('location'), '/notes/x')
    assert.ok(session)
    assert.match(session.attributes, /HttpOnly/)
    assert.match(session.attributes, /SameSite=Lax/)
    assert.match(session.attributes, /Secure/)
    assert.match(session.attributes, /Path=\//)
    assert.equal(cookies(back).get(OAUTH_COOKIE)?.value, '', 'the state cookie is removed')
    assert.deepEqual(gh.calls, ['POST /login/oauth/access_token', 'GET /user'])

    const me = await app.request('/me', {
      headers: { cookie: `${SESSION_COOKIE}=${session.value}` },
    })
    assert.deepEqual(await me.json(), {
      id: 'gh:4242',
      login: 'Ana',
      name: 'Ana Lima',
      avatarUrl: 'https://avatars.example/4242',
    })
    assert.ok(await repos.user('gh:4242'))
  })

  it('goes to / after the sign-in when the return path is not on this site', async () => {
    const { app } = server()
    const { back } = await githubSignIn(app, 'https://evil.example/')
    assert.equal(back.headers.get('location'), '/')
  })

  it('gives the user and the token of a GitHub sign-in to onSignIn, for the roles', async () => {
    const seen: [string, string][] = []
    const { app } = server({ onSignIn: async (user, token) => void seen.push([user.login, token]) })
    const { session } = await githubSignIn(app)
    assert.ok(session)
    assert.deepEqual(seen, [['Ana', 'gho_user_token']])
  })

  it('signs in when onSignIn fails, and gives the error to onError', async () => {
    const errors: unknown[] = []
    const { app } = server({
      onSignIn: async () => {
        throw new Error('GitHub is down')
      },
      onError: error => void errors.push(error),
    })
    const { back, session } = await githubSignIn(app)
    assert.equal(back.headers.get('location'), '/notes/x')
    assert.ok(session)
    assert.equal((errors[0] as Error).message, 'GitHub is down')
  })

  it('refuses a callback with a wrong state, no state cookie, an old state cookie, or a bad code', async () => {
    const { app } = server()
    const failed = async (path: string, cookie?: string) => {
      const response = await app.request(path, cookie ? { headers: { cookie } } : {})
      assert.equal(response.status, 302)
      assert.equal(response.headers.get('location'), '/?signin=failed', path)
      assert.equal(cookies(response).get(SESSION_COOKIE), undefined)
    }
    gh.codes.set('code-1', 'gho_user_token')
    gh.users.set('gho_user_token', { id: 4242, login: 'Ana', name: null, avatar_url: '' })
    const start = await app.request('/auth/github')
    const state = new URL(start.headers.get('location') ?? '').searchParams.get('state') ?? ''
    const cookie = `${OAUTH_COOKIE}=${cookies(start).get(OAUTH_COOKIE)?.value}`

    await failed(`/auth/github/callback?code=code-1&state=${state}x`, cookie)
    await failed(`/auth/github/callback?code=code-1&state=${state}`)
    await failed(`/auth/github/callback?state=${state}`, cookie)
    await failed(`/auth/github/callback?code=bad&state=${state}`, cookie)
    gh.users.clear()
    await failed(`/auth/github/callback?code=code-1&state=${state}`, cookie)
    gh.users.set('gho_user_token', { id: 4242, login: 'Ana', name: null, avatar_url: '' })
    now += 11 * 60 * 1000
    await failed(`/auth/github/callback?code=code-1&state=${state}`, cookie)
    now -= 11 * 60 * 1000

    const ok = await app.request(`/auth/github/callback?code=code-1&state=${state}`, {
      headers: { cookie },
    })
    assert.equal(ok.headers.get('location'), '/')
    assert.equal((await repos.user('gh:4242'))?.name, 'Ana', 'no name: the login')
  })

  it('fails the sign-in when an answer of GitHub is not what it must be', async () => {
    const { app } = server()
    const answers: [string, unknown][] = [
      ['a token that is not text', { access_token: 1 }],
      ['no JSON for the token', 'x'],
      ['no user', null],
      ['a user with no id', { login: 'Ana' }],
      ['a user with no login', { id: 4242 }],
    ]
    for (const [name, answer] of answers) {
      const ofToken = name.includes('token')
      const { app: broken } = server({
        fetch: (async (input: string, init?: RequestInit) => {
          if (ofToken !== input.includes('access_token')) return gh.fetch(input, init)
          return answer === 'x' ? new Response('<html>') : Response.json(answer)
        }) as typeof fetch,
      })
      const { back, session } = await githubSignIn(broken)
      assert.equal(back.headers.get('location'), '/?signin=failed', name)
      assert.equal(session, undefined, name)
      if (ofToken) assert.ok(!gh.calls.includes('GET /user'), name)
    }
    assert.ok((await githubSignIn(app)).session, 'the same sign-in with good answers')
  })

  it('fails the sign-in with no client secret', async () => {
    const { app } = server({ github: { clientId: 'client-1', clientSecret: null } })
    assert.equal((await githubSignIn(app)).back.headers.get('location'), '/?signin=failed')
    assert.deepEqual(gh.calls, [])
  })

  it('takes the origin of the request, with no Secure cookie, when KB_PUBLIC_URL is not set', async () => {
    const { app } = server({ publicUrl: null })
    const start = await app.request('http://localhost:8787/auth/github')
    const location = new URL(start.headers.get('location') ?? '')
    assert.equal(
      location.searchParams.get('redirect_uri'),
      'http://localhost:8787/auth/github/callback',
    )
    assert.doesNotMatch(cookies(start).get(OAUTH_COOKIE)?.attributes ?? '', /Secure/)
  })

  it('answers 503 for the GitHub sign-in with no OAuth app', async () => {
    const { app } = server({ github: { clientId: null, clientSecret: null } })
    assert.equal((await app.request('/auth/github')).status, 503)
  })

  it('has the dev sign-in only with KB_DEV_LOGIN', async () => {
    const post = (app: Hono, body: unknown) =>
      app.request('/auth/dev', {
        method: 'POST',
        headers: { origin: 'https://kb.example', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    assert.equal((await post(server().app, { login: 'ana' })).status, 404)

    const { app } = server({ devLogin: true })
    const headers = { origin: 'https://kb.example' }
    const noJson = await app.request('/auth/dev', { method: 'POST', headers, body: '{' })
    assert.equal(noJson.status, 422)
    const response = await post(app, { login: 'Ana' })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'application/vnd.api+json')
    const body = (await response.json()) as {
      data: { id: string; attributes: { login: string } }
      meta: { editor: boolean }
    }
    assert.equal(body.data.id, 'gh:dev-ana')
    assert.equal(body.data.attributes.login, 'Ana')
    assert.equal(body.meta.editor, true)
    const session = cookies(response).get(SESSION_COOKIE)
    assert.ok(session)
    const me = await app.request('/me', {
      headers: { cookie: `${SESSION_COOKIE}=${session.value}` },
    })
    assert.equal(((await me.json()) as KbUser).id, 'gh:dev-ana')

    const other = (await (await post(app, { login: 'zed' })).json()) as {
      meta: { editor: boolean }
    }
    assert.equal(other.meta.editor, false)
    for (const bad of [
      {},
      { login: '' },
      { login: '-ana' },
      { login: 'a b' },
      { login: 'x'.repeat(40) },
      'ana',
    ])
      assert.equal((await post(app, bad)).status, 422, JSON.stringify(bad))
  })

  it('signs out: the session cookie is removed', async () => {
    const { app } = server()
    const response = await app.request('/auth/logout', {
      method: 'POST',
      headers: { origin: 'https://kb.example' },
    })
    assert.equal(response.status, 204)
    const session = cookies(response).get(SESSION_COOKIE)
    assert.equal(session?.value, '')
    assert.match(session?.attributes ?? '', /Max-Age=0/)
  })

  it('gives a Dovetail token of 10 minutes, and authenticate gives its user', async () => {
    const { auth, app } = server()
    await repos.upsertUser(ANA)
    const { token, expiresAt } = auth.token(ANA)
    assert.equal(expiresAt, '2026-12-06T10:10:00.000Z')
    assert.deepEqual(await auth.authenticate(token), ANA)
    const me = await app.request('/me', { headers: { authorization: `Bearer ${token}` } })
    assert.equal(((await me.json()) as KbUser).id, ANA.id, 'a bearer token for agents')

    assert.equal(await auth.authenticate(undefined), null)
    assert.equal(await auth.authenticate(`${token}x`), null)
    assert.equal(
      await auth.authenticate(new Signer(SECRET).sign('session', { u: ANA.id, e: now + 1000 })),
      null,
      'a session is not a token',
    )
    assert.equal(await auth.authenticate(auth.token(BO).token.replace(/^./, 'x')), null)
    now += 10 * 60 * 1000
    assert.equal(await auth.authenticate(token), null, 'expired')
    assert.equal(
      (await app.request('/me', { headers: { authorization: `Bearer ${token}` } })).status,
      401,
    )
  })

  it('gives no user for a session of a user that is not in the database', async () => {
    const { app } = server()
    const cookie = new Signer(SECRET).sign('session', { u: 'gh:999', e: now + 1000 })
    assert.equal(
      (await app.request('/me', { headers: { cookie: `${SESSION_COOKIE}=${cookie}` } })).status,
      401,
    )
  })

  it('refuses a POST from another origin', async () => {
    const { app } = server()
    const post = (headers: Record<string, string>) =>
      app.request('/thing', { method: 'POST', headers })
    assert.equal((await post({ origin: 'https://kb.example' })).status, 200)
    assert.equal((await post({ origin: 'https://evil.example' })).status, 403)
    assert.equal((await post({ origin: 'null' })).status, 403)
    assert.equal((await post({ 'sec-fetch-site': 'cross-site' })).status, 403)
    assert.equal((await post({ 'sec-fetch-site': 'same-site' })).status, 403)
    assert.equal((await post({ 'sec-fetch-site': 'same-origin' })).status, 200)
    assert.equal((await post({})).status, 200, 'not a browser: an agent with a token')
    assert.equal(
      (await app.request('/me', { headers: { origin: 'https://evil.example' } })).status,
      401,
      'a GET is not checked',
    )
  })

  it('compares the origin with the Host header when KB_PUBLIC_URL is not set', async () => {
    const { app } = server({ publicUrl: null })
    const post = (origin: string) =>
      app.request('/thing', { method: 'POST', headers: { origin, host: 'localhost:8787' } })
    assert.equal((await post('http://localhost:8787')).status, 200)
    assert.equal((await post('http://localhost:9999')).status, 403)
    assert.equal((await post('not a url')).status, 403)
  })
})
