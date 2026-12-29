// The token of a host app (CONTRACT.md, "A host app"). The server of the host app signs a person
// in, then calls this server through its gateway with a JWT in `Authorization: Bearer`. The token
// gives only the person: it has no role. No token goes into a log.
import type { Principal } from '@benchdog-ts/authz'
import { oidcIdentity } from '@benchdog-ts/identity-oidc'
import type { KbUser } from './types.ts'

const AUDIENCE = 'lumberyard'
const MAX_SECONDS = 60
/** `<header>.<payload>.<signature>`. A token of this server has one dot, or none. */
const JWT = /^[\w-]+\.[\w-]+\.[\w-]*$/
const SUBJECT = /^gh:[1-9]\d*$/
const LOGIN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/

export const isJwt = (token: string): boolean => JWT.test(token)

/** The host did not give its keys, so the server cannot check a token. */
export class HostKeysError extends Error {}

export interface HostIdentity {
  /**
   * The person of a token, or null for a token that does not pass. Throws a HostKeysError when the
   * connection to the host fails. A timeout or an error status of the key set gives null, because
   * `oidcIdentity` does not tell the reason.
   */
  userOf(token: string): Promise<KbUser | null>
}

/** True for a life of 60 seconds or less. The clock of the host can be 60 seconds fast. */
const livesShort = (iat: unknown, exp: unknown): boolean =>
  typeof iat === 'number' &&
  typeof exp === 'number' &&
  exp - iat <= MAX_SECONDS &&
  iat <= Date.now() / 1000 + MAX_SECONDS

/** The person of the claims, after the check of the signature, `iss`, `aud` and `exp`. */
function principalOf(claims: Record<string, unknown>): Principal | null {
  const { aud, sub, login, name, avatar_url: avatar, iat, exp } = claims
  // `oidcIdentity` accepts a list that has the audience, and a token with no `exp`.
  if (aud !== AUDIENCE || !livesShort(iat, exp)) return null
  if (typeof sub !== 'string' || !SUBJECT.test(sub)) return null
  if (typeof login !== 'string' || !LOGIN.test(login)) return null
  const attributes = {
    login,
    name: typeof name === 'string' && name !== '' ? name : login,
    avatarUrl: typeof avatar === 'string' && avatar.startsWith('https://') ? avatar : '',
  }
  return { id: sub, kind: 'user', roles: [], attributes }
}

/** Checks the tokens of the host app at the origin `issuer`. */
export function hostIdentity(issuer: string): HostIdentity {
  const identity = oidcIdentity({
    issuer,
    audience: AUDIENCE,
    jwksUri: `${issuer}/.well-known/jwks.json`,
    algorithms: ['ES256'],
    map: principalOf,
  })
  return {
    async userOf(token) {
      const person = await identity.principalFrom({ token }).catch((error: unknown) => {
        throw new HostKeysError('The host app did not give its keys.', { cause: error })
      })
      if (!person) return null
      const { login, name, avatarUrl } = person.attributes as Omit<KbUser, 'id'>
      return { id: person.id, login, name, avatarUrl }
    },
  }
}
