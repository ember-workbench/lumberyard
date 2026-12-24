// Sign-in (CONTRACT.md, "Identity and sign-in"): GitHub OAuth, the signed session cookie, the
// short-lived Dovetail token, the dev sign-in, and the rules of who can read and write.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'
import type { Context, MiddlewareHandler } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { checkApiToken } from './api-tokens.ts'
import type { ApiToken } from './api-tokens.ts'
import { apiError, userResource, JSON_API } from './jsonapi.ts'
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
    if (!signed) return null
    const [body, mac, extra] = signed.split('.')
    if (!body || !mac || extra !== undefined) return null
    const given = Buffer.from(mac, 'base64url')
    const expected = this.#mac(purpose, body)
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
    try {
      const value: unknown = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
      const record = value as Record<string, unknown>
      if (typeof record['e'] !== 'number' || record['e'] <= now) return null
      return record
    } catch {
      return null
    }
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

  /** The user of a request: the session cookie, else an `Authorization: Bearer` token. */
  async user(c: Context): Promise<KbUser | null> {
    const session = this.#o.signer.verify('session', getCookie(c, SESSION_COOKIE), this.#now())
    if (typeof session?.['u'] === 'string') return this.#o.repos.user(session['u'])
    const header = c.req.header('authorization') ?? ''
    return header.startsWith('Bearer ') ? this.authenticate(header.slice(7)) : null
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

  /** Refuses a POST, PUT, PATCH or DELETE from another origin (a CSRF check). */
  sameOrigin(): MiddlewareHandler {
    return async (c, next) => {
      if (['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) return next()
      const origin = c.req.header('origin')
      const site = c.req.header('sec-fetch-site')
      let ok: boolean
      if (origin !== undefined) {
        ok = this.#o.publicUrl
          ? origin === this.#origin(c)
          : origin !== 'null' &&
            URL.canParse(origin) &&
            new URL(origin).host === c.req.header('host')
      } else {
        // A browser sends Origin with each POST. A client with neither header is not a browser.
        ok = site === undefined || site === 'same-origin' || site === 'none'
      }
      if (!ok)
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

    app.get('/github', c => {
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
    })

    app.get('/github/callback', async c => {
      const saved = this.#o.signer.verify('oauth', getCookie(c, OAUTH_COOKIE), this.#now())
      deleteCookie(c, OAUTH_COOKIE, { path: '/auth' })
      const state = c.req.query('state') ?? ''
      const expected = typeof saved?.['s'] === 'string' ? saved['s'] : ''
      const back = typeof saved?.['r'] === 'string' ? saved['r'] : '/'
      if (!expected || !sameText(state, expected)) return c.redirect('/?signin=failed', 302)
      const code = c.req.query('code')
      if (!code) return c.redirect('/?signin=failed', 302)
      try {
        const { user: given, token } = await this.#githubUser(code, this.#origin(c))
        const user = await this.#o.repos.upsertUser(given)
        try {
          await this.#o.onSignIn?.(user, token)
        } catch (error) {
          this.#o.onError?.(error)
        }
        this.#signIn(c, user)
        return c.redirect(back, 302)
      } catch {
        return c.redirect('/?signin=failed', 302)
      }
    })

    app.post('/logout', c => {
      deleteCookie(c, SESSION_COOKIE, { path: '/' })
      return c.body(null, 204)
    })

    app.post('/dev', async c => {
      if (!this.#o.devLogin) return c.json({ errors: [apiError(404, 'Not found')] }, 404)
      const body: unknown = await c.req.json().catch(() => null)
      const login =
        typeof body === 'object' && body !== null && 'login' in body ? body.login : undefined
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
    })

    return app
  }

  /** Changes an OAuth code into the GitHub user. */
  async #githubUser(code: string, origin: string): Promise<{ user: KbUser; token: string }> {
    const { clientId, clientSecret } = this.#o.github
    if (!clientId || !clientSecret) throw new Error('GitHub sign-in is not set up.')
    const tokenResponse = await this.#fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: `${origin}/auth/github/callback`,
      }),
    })
    const tokenBody: unknown = await tokenResponse.json().catch(() => null)
    const accessToken =
      typeof tokenBody === 'object' && tokenBody !== null && 'access_token' in tokenBody
        ? tokenBody.access_token
        : null
    if (!tokenResponse.ok || typeof accessToken !== 'string')
      throw new Error('GitHub refused the code.')
    const userResponse = await this.#fetch('https://api.github.com/user', {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${accessToken}`,
        'user-agent': 'ember-workbench-kb',
      },
    })
    if (!userResponse.ok) throw new Error('GitHub did not give the user.')
    const gh: unknown = await userResponse.json()
    if (typeof gh !== 'object' || gh === null) throw new Error('GitHub gave no user.')
    const field = (name: string) => (name in gh ? (gh as Record<string, unknown>)[name] : undefined)
    const id = field('id')
    const login = field('login')
    if (typeof id !== 'number' || typeof login !== 'string')
      throw new Error('GitHub gave no id or login.')
    const name = field('name')
    const avatar = field('avatar_url')
    return {
      token: accessToken,
      user: {
        id: `gh:${id}`,
        login,
        name: typeof name === 'string' && name ? name : login,
        avatarUrl: typeof avatar === 'string' ? avatar : '',
      },
    }
  }
}

/** A path on this site to go back to after the sign-in, or `/`. */
export function safeReturn(value: string | undefined): string {
  // A browser removes tabs and new lines from a URL, so `/\t/x.com` is `//x.com`: refuse them all.
  if (
    !value ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    /[\\\u0000-\u001f\u007f]/.test(value)
  )
    return '/'
  const base = 'http://kb.invalid'
  const url = new URL(value, base)
  // `/%2e%2e//x.com` is the path `//x.com` after the parse: a URL of another site.
  if (url.origin !== base || url.pathname.startsWith('//')) return '/'
  return `${url.pathname}${url.search}${url.hash}`
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}
