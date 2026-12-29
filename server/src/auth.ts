// Sign-in (CONTRACT.md, "Identity and sign-in"): GitHub OAuth, the signed session cookie, the
// short-lived Dovetail token, the dev sign-in, and the rules of who can read and write.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'
import type { Context, MiddlewareHandler } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { checkApiToken } from './api-tokens.ts'
import type { ApiToken } from './api-tokens.ts'
import { isJwt } from './host-token.ts'
import type { HostIdentity } from './host-token.ts'
import { apiError, isObject, userResource, JSON_API } from './jsonapi.ts'
import type { Repos } from './repos.ts'
import type { KbUser } from './types.ts'

export { Access, isKbRoom, isUuid } from './access.ts'
export type { AccessOptions } from './access.ts'

export const SESSION_COOKIE = 'kb_session'
export const OAUTH_COOKIE = 'kb_oauth'
const SESSION_MS = 30 * 24 * 3600 * 1000
const TOKEN_MS = 10 * 60 * 1000
const OAUTH_MS = 10 * 60 * 1000
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/

const b64 = (data: Buffer | string) => Buffer.from(data).toString('base64url')

/** The token of `Authorization: Bearer`. */
const bearerOf = (c: Context): string | undefined =>
  /^Bearer (.+)$/.exec(c.req.header('authorization') ?? '')?.[1]

/** Signs and checks small JSON values with HMAC-SHA256. Each purpose has its own key. */
export class Signer {
  readonly #secret: string

  constructor(secret: string) {
    if (secret.length < 32) throw new Error('KB_SECRET must have at least 32 characters.')
    this.#secret = secret
  }

  #mac(purpose: string, body: string): Buffer {
    return createHmac('sha256', this.#secret).update(`${purpose}.${body}`).digest()
  }

  sign(purpose: string, value: object): string {
    const body = b64(JSON.stringify(value))
    return `${body}.${b64(this.#mac(purpose, body))}`
  }

  /** The value, or null when the signature is wrong or the value has expired (`e`, in ms). */
  verify(
    purpose: string,
    signed: string | undefined,
    now = Date.now(),
  ): Record<string, unknown> | null {
    const body = this.#signedBody(purpose, signed)
    const record = body === null ? null : recordOf(body)
    return typeof record?.['e'] === 'number' && record['e'] > now ? record : null
  }

  /** The body of a signed value, or null when the signature is wrong. */
  #signedBody(purpose: string, signed: string | undefined): string | null {
    if (!signed) return null
    const [body, mac, extra] = signed.split('.')
    if (!body || !mac || extra !== undefined) return null
    const given = Buffer.from(mac, 'base64url')
    const expected = this.#mac(purpose, body)
    return given.length === expected.length && timingSafeEqual(given, expected) ? body : null
  }
}

/** The JSON object of a base64url text, or null when it is not one. */
function recordOf(body: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
    return isObject(value) ? value : null
  } catch {
    return null
  }
}

export interface AuthOptions {
  signer: Signer
  repos: Repos
  /** The `meta` of the answer of the dev sign-in: the tenants and roles of the user. */
  meta: (user: KbUser) => Promise<Record<string, unknown>>
  /** `KB_PUBLIC_URL`: the origin of the app, for the OAuth callback and the origin check. */
  publicUrl: string | null
  github: { clientId: string | null; clientSecret: string | null }
  /** `KB_DEV_LOGIN=1`. */
  devLogin: boolean
  /** After a GitHub sign-in, with the token of the user: the roles of the user (WI-3). */
  onSignIn?: (user: KbUser, token: string) => Promise<void>
  /** An error of `onSignIn`. The sign-in goes on. */
  onError?: (error: unknown) => void
  /** `KB_API_TOKENS`: the read-only tokens of the agents. */
  apiTokens?: readonly ApiToken[]
  /** `KB_HOST_ISSUER`: the check of the tokens of a host app. Null: the server takes none. */
  host?: HostIdentity | null
  fetch?: typeof fetch
  now?: () => number
}

/** Sessions, tokens and the sign-in routes. */
export class Auth {
  readonly #o: AuthOptions
  readonly #fetch: typeof fetch
  readonly #now: () => number

  constructor(options: AuthOptions) {
    this.#o = options
    this.#fetch = options.fetch ?? fetch
    this.#now = options.now ?? Date.now
  }

  /** A short-lived token for the Dovetail client. */
  token(user: KbUser): { token: string; expiresAt: string } {
    const e = this.#now() + TOKEN_MS
    return {
      token: this.#o.signer.sign('token', { u: user.id, e }),
      expiresAt: new Date(e).toISOString(),
    }
  }

  /** The `authenticate` hook of Dovetail: the user of a token, or null. */
  async authenticate(token: string | undefined): Promise<KbUser | null> {
    const value = this.#o.signer.verify('token', token, this.#now())
    return typeof value?.['u'] === 'string' ? this.#o.repos.user(value['u']) : null
  }

  /** The user of a request: the user who signed in, else a token of this server. */
  async user(c: Context): Promise<KbUser | null> {
    return (await this.signedIn(c)) ?? this.authenticate(bearerOf(c))
  }

  /**
   * The user who signed in: the token of a host app, else the session cookie. The token of a host
   * decides alone: when it is bad, the cookie gives no user. A token of this server is not a
   * sign-in, so it cannot get a new token and live for ever.
   */
  async signedIn(c: Context): Promise<KbUser | null> {
    const token = this.#hostToken(c)
    if (token !== null) return this.#save(await this.#o.host!.userOf(token))
    const session = this.#o.signer.verify('session', getCookie(c, SESSION_COOKIE), this.#now())
    return typeof session?.['u'] === 'string' ? this.#o.repos.user(session['u']) : null
  }

  /**
   * For the HTTP routes of Dovetail, which take only a token of this server. The gateway of a host
   * app sends the token of the host there too, so this puts a token of the same person in its place.
   */
  hostToDovetail(): MiddlewareHandler {
    return async (c, next) => {
      const user = this.#hostToken(c) === null ? null : await this.signedIn(c)
      if (user) {
        const headers = new Headers(c.req.raw.headers)
        headers.set('authorization', `Bearer ${this.token(user).token}`)
        c.req.raw = new Request(c.req.raw, { headers })
      }
      return next()
    }
  }

  /** The bearer token of a request when it is the token of a host app, or null. */
  #hostToken(c: Context): string | null {
    const token = bearerOf(c)
    return this.#o.host && token !== undefined && isJwt(token) ? token : null
  }

  /** Saves the user of a host token. Each request has one, so it writes only a change. */
  async #save(user: KbUser | null): Promise<KbUser | null> {
    if (user === null) return null
    const saved = await this.#o.repos.user(user.id)
    const isSame =
      saved?.login === user.login && saved.name === user.name && saved.avatarUrl === user.avatarUrl
    return isSame ? saved : this.#o.repos.upsertUser(user)
  }

  /**
   * The agent of an `Authorization: Bearer` API token (`KB_API_TOKENS`), or null. Only the read
   * routes of the threads and the documents use it: never a write, never Dovetail.
   */
  agent(c: Context): KbUser | null {
    const header = c.req.header('authorization') ?? ''
    if (!header.startsWith('Bearer ')) return null
    const name = checkApiToken(this.#o.apiTokens ?? [], header.slice(7))
    return name === null ? null : { id: `agent:${name}`, login: name, name, avatarUrl: '' }
  }

  #secure(c: Context): boolean {
    return (this.#o.publicUrl ?? c.req.url).startsWith('https:')
  }

  #signIn(c: Context, user: KbUser): void {
    setCookie(
      c,
      SESSION_COOKIE,
      this.#o.signer.sign('session', { u: user.id, e: this.#now() + SESSION_MS }),
      {
        httpOnly: true,
        sameSite: 'Lax',
        secure: this.#secure(c),
        path: '/',
        maxAge: SESSION_MS / 1000,
      },
    )
  }

  #origin(c: Context): string {
    return this.#o.publicUrl ? new URL(this.#o.publicUrl).origin : new URL(c.req.url).origin
  }

  #isSameOrigin(c: Context): boolean {
    const origin = c.req.header('origin')
    if (origin === undefined) {
      // A browser sends Origin with each POST. A client with neither header is not a browser.
      const site = c.req.header('sec-fetch-site')
      return site === undefined || site === 'same-origin' || site === 'none'
    }
    if (this.#o.publicUrl) return origin === this.#origin(c)
    return URL.canParse(origin) && new URL(origin).host === c.req.header('host')
  }

  /** Refuses a POST, PUT, PATCH or DELETE from another origin (a CSRF check). */
  sameOrigin(): MiddlewareHandler {
    return async (c, next) => {
      if (['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) return next()
      if (!this.#isSameOrigin(c))
        return c.json(
          { errors: [apiError(403, 'Forbidden', 'The request is not from this origin.')] },
          403,
        )
      return next()
    }
  }

  /** `/auth/*`: GitHub sign-in, sign-out and the dev sign-in. */
  routes(): Hono {
    const app = new Hono()
    app.get('/github', c => this.#toGitHub(c))
    app.get('/github/callback', c => this.#fromGitHub(c))
    app.post('/logout', c => {
      deleteCookie(c, SESSION_COOKIE, { path: '/' })
      return c.body(null, 204)
    })
    app.post('/dev', c => this.#devSignIn(c))
    return app
  }

  /** Sends the browser to the sign-in of GitHub, with a state that only this browser has. */
  #toGitHub(c: Context): Response {
    const { clientId } = this.#o.github
    if (!clientId) return c.json({ errors: [apiError(503, 'GitHub sign-in is not set up')] }, 503)
    const state = b64(randomBytes(24))
    const back = safeReturn(c.req.query('return'))
    setCookie(
      c,
      OAUTH_COOKIE,
      this.#o.signer.sign('oauth', { s: state, r: back, e: this.#now() + OAUTH_MS }),
      {
        httpOnly: true,
        sameSite: 'Lax',
        secure: this.#secure(c),
        path: '/auth',
        maxAge: OAUTH_MS / 1000,
      },
    )
    const url = new URL('https://github.com/login/oauth/authorize')
    url.searchParams.set('client_id', clientId)
    url.searchParams.set('redirect_uri', `${this.#origin(c)}/auth/github/callback`)
    url.searchParams.set('state', state)
    url.searchParams.set('allow_signup', 'false')
    return c.redirect(url.href, 302)
  }

  /** The callback of GitHub: the state must be the state of the cookie of this browser. */
  async #fromGitHub(c: Context): Promise<Response> {
    const saved = this.#o.signer.verify('oauth', getCookie(c, OAUTH_COOKIE), this.#now())
    deleteCookie(c, OAUTH_COOKIE, { path: '/auth' })
    const expected = textOf(saved?.['s'])
    const code = c.req.query('code')
    if (!expected || !sameText(c.req.query('state') ?? '', expected) || !code)
      return c.redirect('/?signin=failed', 302)
    try {
      this.#signIn(c, await this.#userOfCode(code, this.#origin(c)))
      return c.redirect(textOf(saved?.['r']) ?? '/', 302)
    } catch {
      return c.redirect('/?signin=failed', 302)
    }
  }

  /** The saved user of an OAuth code. `onSignIn` can fail: the sign-in goes on. */
  async #userOfCode(code: string, origin: string): Promise<KbUser> {
    const { user: given, token } = await this.#githubUser(code, origin)
    const user = await this.#o.repos.upsertUser(given)
    try {
      await this.#o.onSignIn?.(user, token)
    } catch (error) {
      this.#o.onError?.(error)
    }
    return user
  }

  async #devSignIn(c: Context): Promise<Response> {
    if (!this.#o.devLogin) return c.json({ errors: [apiError(404, 'Not found')] }, 404)
    const body: unknown = await c.req.json().catch(() => null)
    const login = isObject(body) ? body['login'] : undefined
    if (typeof login !== 'string' || !LOGIN.test(login)) {
      return c.json(
        { errors: [apiError(422, 'Invalid login', 'Give a GitHub login.', '/login')] },
        422,
      )
    }
    // A dev user has no GitHub id, so its id names the dev sign-in.
    const user = await this.#o.repos.upsertUser({
      id: `gh:dev-${login.toLowerCase()}`,
      login,
      name: login,
      avatarUrl: '',
    })
    this.#signIn(c, user)
    return c.json({ data: userResource(user), meta: await this.#o.meta(user) }, 200, {
      'content-type': JSON_API,
    })
  }

  /** Changes an OAuth code into the GitHub user. */
  async #githubUser(code: string, origin: string): Promise<{ user: KbUser; token: string }> {
    const token = await this.#accessToken(code, origin)
    const response = await this.#fetch('https://api.github.com/user', {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'user-agent': 'ember-workbench-kb',
      },
    })
    if (!response.ok) throw new Error('GitHub did not give the user.')
    return { token, user: userOf(await response.json()) }
  }

  async #accessToken(code: string, origin: string): Promise<string> {
    const { clientId, clientSecret } = this.#o.github
    if (!clientId || !clientSecret) throw new Error('GitHub sign-in is not set up.')
    const response = await this.#fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: `${origin}/auth/github/callback`,
      }),
    })
    const body: unknown = await response.json().catch(() => null)
    const token = isObject(body) ? body['access_token'] : null
    if (!response.ok || typeof token !== 'string') throw new Error('GitHub refused the code.')
    return token
  }
}

const textOf = (value: unknown) => (typeof value === 'string' ? value : undefined)

/** The user of the answer of GitHub (`GET /user`). A person with no name gets the login. */
function userOf(gh: unknown): KbUser {
  if (!isObject(gh)) throw new Error('GitHub gave no user.')
  const { id, login, name, avatar_url: avatar } = gh
  if (typeof id !== 'number' || typeof login !== 'string')
    throw new Error('GitHub gave no id or login.')
  return { id: `gh:${id}`, login, name: textOf(name) || login, avatarUrl: textOf(avatar) ?? '' }
}

/** A path on this site to go back to after the sign-in, or `/`. */
export function safeReturn(value: string | undefined): string {
  // A browser does not read each character of a URL as it stands: refuse the ones that it changes.
  if (
    !value ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    /[\\\u0000-\u001f\u007f]/.test(value)
  )
    return '/'
  const base = 'http://kb.invalid'
  const url = new URL(value, base)
  // The parse can change the path, so the check is on its result too.
  if (url.origin !== base || url.pathname.startsWith('//')) return '/'
  return `${url.pathname}${url.search}${url.hash}`
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}
