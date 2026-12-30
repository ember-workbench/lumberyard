// A fake host app and a fake role service, each on a free port of this computer. The host app
// signs its tokens with ES256 and gives its key set at /.well-known/jwks.json.
import { createHmac, createSign, generateKeyPairSync, randomUUID } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

/** Serves `answer` on a free port. */
async function serve(answer: (request: IncomingMessage, response: ServerResponse) => void) {
  const server = createServer(answer)
  await new Promise<void>(done => void server.listen(0, '127.0.0.1', done))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise<void>(done => {
        server.close(() => done())
        server.closeAllConnections()
      }),
  }
}

export interface HostKey {
  kid: string
  alg: string
  privateKey: KeyObject
  jwk: object
}

export function hostKey(alg: 'ES256' | 'ES384' = 'ES256'): HostKey {
  const { privateKey, publicKey } = generateKeyPairSync('ec', {
    namedCurve: alg === 'ES256' ? 'P-256' : 'P-384',
  })
  const kid = randomUUID()
  return { kid, alg, privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, alg } }
}

export function sign(claims: object, { alg, kid, privateKey }: HostKey): string {
  const data = `${b64({ alg, typ: 'JWT', kid })}.${b64(claims)}`
  const signature = createSign(alg.replace('ES', 'SHA'))
    .update(data)
    .sign({ key: privateKey, dsaEncoding: 'ieee-p1363' }, 'base64url')
  return `${data}.${signature}`
}

/** A token with no signature. */
export const unsigned = (claims: object) => `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.`

/** A token with an HS256 signature, whose secret is the public key: each person can read it. */
export function signWithPublicKey(claims: object, { kid, jwk }: HostKey): string {
  const data = `${b64({ alg: 'HS256', typ: 'JWT', kid })}.${b64(claims)}`
  return `${data}.${createHmac('sha256', JSON.stringify(jwk)).update(data).digest('base64url')}`
}

export async function fakeHost() {
  const key = hostKey()
  const keys = [key, hostKey('ES384')]
  const state = { down: false }
  const server = await serve((request, response) => {
    if (state.down) return void request.socket.destroy()
    if (request.url !== '/.well-known/jwks.json') return void response.writeHead(404).end()
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ keys: keys.map(k => k.jwk) }))
  })
  const iat = () => Math.floor(Date.now() / 1000)
  /** The claims of Ana, with `more` in place of the usual ones. */
  const claims = (more: object = {}) => ({
    iss: server.url,
    aud: 'lumberyard',
    sub: 'gh:101',
    login: 'ana',
    node_id: 'U_ana',
    name: 'Ana Lima',
    avatar_url: 'https://avatars.example/101',
    iat: iat(),
    exp: iat() + 60,
    ...more,
  })
  return { ...server, keys, state, claims, token: (more?: object) => sign(claims(more), key) }
}

/** `GET /service/roles/<login>?app=<app>` of the role service. */
export async function fakeRoles(secret: string) {
  const state = {
    /** The role names of each login (lower case). */
    roles: new Map<string, string[]>(),
    calls: [] as string[],
    /** An answer in place of the usual one. */
    answer: null as ((response: ServerResponse) => void) | null,
  }
  const server = await serve((request, response) => {
    const url = new URL(request.url ?? '', 'http://roles.test')
    const [, login = ''] = /^\/service\/roles\/([^/]+)$/.exec(url.pathname) ?? []
    state.calls.push(login)
    if (state.answer) return state.answer(response)
    if (request.headers.authorization !== `Bearer ${secret}`)
      return void response.writeHead(401).end()
    const app = url.searchParams.get('app')
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ login, app, roles: state.roles.get(login.toLowerCase()) ?? [] }))
  })
  return { ...server, state }
}
