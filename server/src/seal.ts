// The URL of a team database (ADR-0008, PRD Storage and Hosting Modes FR-10): the check of a URL
// that an owner gives, and the seal that keeps it in the shared database. KB_DATABASE_KEY gives
// the key. The seal is AES-256-GCM: `v1.<iv>.<tag>.<text>`, each part base64url.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { BlockList, isIP } from 'node:net'

const keyOf = (secret: string) => createHash('sha256').update(secret).digest()

/** Seals `text` with the key of `secret`. Each seal has a new IV. */
export function seal(secret: string, text: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', keyOf(secret), iv)
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return ['v1', iv, cipher.getAuthTag(), body]
    .map(p => (typeof p === 'string' ? p : p.toString('base64url')))
    .join('.')
}

/** Opens a seal. Throws for a wrong key or a changed seal. */
export function openSealed(secret: string, sealed: string): string {
  const [version, iv, tag, body] = sealed.split('.')
  if (version !== 'v1' || !iv || !tag || body === undefined) throw new Error('Not a sealed value.')
  const decipher = createDecipheriv('aes-256-gcm', keyOf(secret), Buffer.from(iv, 'base64url'))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([
    decipher.update(Buffer.from(body, 'base64url')),
    decipher.final(),
  ]).toString('utf8')
}

/** The addresses that are not on the public internet: local, private, link-local, multicast. */
const PRIVATE = new BlockList()
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['224.0.0.0', 3],
] as const)
  PRIVATE.addSubnet(net, prefix, 'ipv4')
for (const [net, prefix] of [
  ['::', 127],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  PRIVATE.addSubnet(net, prefix, 'ipv6')

const LOCAL_NAME = /(^|\.)(localhost|internal)$/
/** A host name of the internet. Not a path of a socket (`/var/run`), and not a `%zz`. */
const HOST_NAME = /^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/
/** The system reads a name whose last part is a number as an address: `127.1`, `2130706433`. */
const NUMBER_NAME = /(^|\.)(\d+|0x[0-9a-f]*)$/
/**
 * The parameters that the Postgres client must not take from an owner: another host in place of
 * the host that this module checks, and the path of a file of the server.
 */
const REFUSED_PARAMS = ['host', 'hostaddr', 'sslcert', 'sslkey', 'sslrootcert']

/** The host as the Postgres client reads it: decoded, in lower case, with no brackets and end dot. */
function hostOf(url: URL): string {
  const host = url.hostname.replace(/^\[|\]$/g, '')
  try {
    return decodeURIComponent(host).toLowerCase().replace(/\.$/, '')
  } catch {
    return host
  }
}

function isPublicHost(host: string): boolean {
  const kind = isIP(host)
  if (kind !== 0) return !PRIVATE.check(host, kind === 4 ? 'ipv4' : 'ipv6')
  return HOST_NAME.test(host) && !NUMBER_NAME.test(host) && !LOCAL_NAME.test(host)
}

/**
 * The problem of a team database URL, or null when it is good: a postgres URL of a host on the
 * public internet. A local or private host is refused, so an owner cannot make the server open
 * a connection into its own network. A name that resolves to a private address is not checked.
 */
export function checkDatabaseUrl(value: string): string | null {
  if (!URL.canParse(value)) return 'The URL is not a URL.'
  const url = new URL(value)
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:')
    return 'The URL must start with postgres:// or postgresql://.'
  const refused = REFUSED_PARAMS.find(name => url.searchParams.has(name))
  if (refused) return `The URL cannot have the parameter ${refused}.`
  const host = hostOf(url)
  if (!host) return 'The URL has no host.'
  return isPublicHost(host) ? null : 'The host must be on the public internet.'
}
