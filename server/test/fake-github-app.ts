// A fake GitHub for the Lumberyard GitHub App: the install tokens (with the app JWT checked), the
// installs of a person, the memberships and permissions, and repos with commits, files and
// tarballs (WI-4). A tarball comes from `codeload.test` after a redirect, as on GitHub.
import { createHash, generateKeyPairSync, verify } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { gzipSync } from 'node:zlib'

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
/** The key pair of the test app. */
export const APP_KEY = {
  publicKey: keys.publicKey,
  pem: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
}

// ---- tar ----

const BLOCK = 512

function header(name: string, size: number, type: string, prefix = ''): Buffer {
  const b = Buffer.alloc(BLOCK)
  b.write(name, 0, 100, 'utf8')
  b.write('0000644\0', 100)
  b.write('0000000\0', 108)
  b.write('0000000\0', 116)
  b.write(`${size.toString(8).padStart(11, '0')}\0`, 124)
  b.write('00000000000\0', 136)
  b.fill(' ', 148, 156)
  b.write(type, 156)
  b.write('ustar\0', 257)
  b.write('00', 263)
  b.write(prefix, 345, 155, 'utf8')
  let sum = 0
  for (const byte of b) sum += byte
  b.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148)
  return b
}

const pad = (data: Buffer) =>
  Buffer.concat([data, Buffer.alloc((BLOCK - (data.length % BLOCK)) % BLOCK)])

/** A pax record: `<length> <key>=<value>\n`, where the length counts the whole record. */
function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`
  let length = Buffer.byteLength(body) + 1
  while (String(length).length + Buffer.byteLength(body) !== length) length++
  return `${length}${body}`
}

export interface TarEntry {
  path: string
  data: string | Uint8Array
  /** How a long path goes: a pax header (as git writes), or a GNU long name. Default pax. */
  longName?: 'pax' | 'gnu'
  type?: string
}

/** A tar file, as `git archive` writes it: a global pax header with the commit, then the files. */
export function tarOf(entries: TarEntry[], commit?: string): Buffer {
  const parts: Buffer[] = []
  if (commit) {
    const body = Buffer.from(paxRecord('comment', commit))
    parts.push(header('pax_global_header', body.length, 'g'), pad(body))
  }
  for (const entry of entries) {
    const data = Buffer.from(entry.data)
    const type = entry.type ?? '0'
    let name = entry.path
    if (Buffer.byteLength(name) > 100) {
      if (entry.longName === 'gnu') {
        const body = Buffer.from(`${name}\0`)
        parts.push(header('././@LongLink', body.length, 'L'), pad(body))
      } else {
        const body = Buffer.from(paxRecord('path', name))
        parts.push(header('pax_header', body.length, 'x'), pad(body))
      }
      name = name.slice(0, 100)
    }
    parts.push(header(name, data.length, type), pad(data))
  }
  parts.push(Buffer.alloc(BLOCK * 2))
  return Buffer.concat(parts)
}

// ---- the fake ----

/** A commit of a fake repo: its files by path. */
interface FakeCommit {
  sha: string
  files: Map<string, Uint8Array>
}

const json = (value: unknown, status = 200) => Response.json(value, { status })

export class FakeAppGitHub {
  readonly calls: string[] = []
  tokens = 0
  /** The token of a sign-in to the ids of the installs that the person can see. */
  readonly installs = new Map<string, number[]>()
  /** The GitHub id of the person who has a login now. With it, an answer names the person. */
  readonly logins = new Map<string, number>()
  /** `<org>/<login>` to a membership. */
  readonly orgs = new Map<string, { role: 'admin' | 'member'; state: 'active' | 'pending' }>()
  /** `<org>/<team slug>/<login>` to the state of a team membership. */
  readonly teams = new Map<string, 'active' | 'pending'>()
  /** The login of an organization (any case) to the id of the install of the app on it. */
  readonly orgInstalls = new Map<string, number>()
  /** `<owner>/<repo>` (any case) to the id of the install of the app that has the repo. */
  readonly repoInstalls = new Map<string, number>()
  /** The body of each request for an install token: the repos and the permissions. */
  readonly tokenRequests: { installationId: number; body: Record<string, unknown> | null }[] = []
  /** Each install token that the fake gave, to the body of its request. */
  readonly tokenScopes = new Map<string, Record<string, unknown> | null>()
  /** `<owner>/<repo>/<login>` to a permission. A missing one is `defaultPermission`. */
  readonly permissions = new Map<string, string>()
  /** `read`, as on a public repo, or `none`, as on a private repo with no access. */
  defaultPermission = 'read'
  /** The paths that answer 500. */
  readonly failing = new Set<string>()
  /** `<owner>/<repo>` to its commits, the newest last. */
  readonly repos = new Map<string, FakeCommit[]>()
  /** The headers of each request to codeload, to check that no app token goes there. */
  readonly downloads: Headers[] = []

  readonly key: KeyObject
  readonly appId: string

  constructor(key: KeyObject = APP_KEY.publicKey, appId = '12345') {
    this.key = key
    this.appId = appId
  }

  /** Adds a commit to a repo with these files (a path with null goes). Gives its SHA. */
  push(repo: string, files: Record<string, string | Uint8Array | null>, replace = false): string {
    const commits = this.repos.get(repo) ?? []
    const last = commits.at(-1)
    const next = new Map(replace || !last ? [] : last.files)
    for (const [path, data] of Object.entries(files)) {
      if (data === null) next.delete(path)
      else next.set(path, typeof data === 'string' ? Buffer.from(data) : data)
    }
    const sha = createHash('sha1')
      .update(`${repo}:${commits.length}:${JSON.stringify(Object.keys(files))}`)
      .digest('hex')
    commits.push({ sha, files: next })
    this.repos.set(repo, commits)
    return sha
  }

  #person(login: string | undefined): { user?: { login: string; id: number } } {
    const id = this.logins.get(login ?? '')
    return login && id !== undefined ? { user: { login, id } } : {}
  }

  /** The commit of a ref: `HEAD` or a SHA. */
  #commit(repo: string, ref: string): FakeCommit | null | undefined {
    const commits = this.repos.get(repo)
    if (!commits) return undefined
    if (ref === 'HEAD') return commits.at(-1) ?? null
    return commits.find(c => c.sha === ref)
  }

  /** The tarball of a commit, gzip, with the top folder of GitHub. */
  tarball(repo: string, sha: string): Buffer {
    const commit = this.#commit(repo, sha)
    if (!commit) throw new Error(`No commit ${sha} in ${repo}`)
    const top = `${repo.replace('/', '-')}-${sha.slice(0, 7)}`
    const entries: TarEntry[] = [{ path: `${top}/`, data: '', type: '5' }]
    for (const [path, data] of [...commit.files].sort(([a], [b]) => a.localeCompare(b)))
      entries.push({ path: `${top}/${path}`, data })
    return gzipSync(tarOf(entries, sha))
  }

  fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const method = (init?.method ?? 'GET').toUpperCase()
    const path = decodeURIComponent(url.pathname)
    this.calls.push(`${method} ${path}`)
    if (this.failing.has(path)) return json({ message: 'down' }, 500)
    const headers = new Headers(init?.headers)
    if (url.host === 'codeload.test') {
      this.downloads.push(headers)
      const m = /^\/([^/]+\/[^/]+)\/legacy\.tar\.gz\/([0-9a-f]+)$/.exec(path)
      if (!m?.[1] || !m[2] || url.searchParams.get('token') !== 'download')
        return json({ message: 'Not Found' }, 404)
      return new Response(new Uint8Array(this.tarball(m[1], m[2])), {
        headers: { 'content-type': 'application/x-gzip' },
      })
    }
    const auth = headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
    let m = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(path)
    if (m && method === 'POST') {
      if (!this.#validJwt(auth)) return json({ message: 'bad JWT' }, 401)
      this.tokens++
      const body =
        typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null
      this.tokenRequests.push({ installationId: Number(m[1]), body })
      const token = `ghs_${m[1]}_${this.tokens}`
      this.tokenScopes.set(token, body)
      return json({ token, expires_at: new Date(Date.now() + 3_600_000).toISOString() }, 201)
    }
    m = /^\/orgs\/([^/]+)\/installation$/.exec(path)
    if (m?.[1] && method === 'GET') {
      if (!this.#validJwt(auth)) return json({ message: 'bad JWT' }, 401)
      const id = this.orgInstalls.get(m[1].toLowerCase())
      return id === undefined ? json({ message: 'Not Found' }, 404) : json({ id })
    }
    m = /^\/repos\/([^/]+\/[^/]+)\/installation$/.exec(path)
    if (m?.[1] && method === 'GET') {
      if (!this.#validJwt(auth)) return json({ message: 'bad JWT' }, 401)
      const id = this.repoInstalls.get(m[1].toLowerCase())
      return id === undefined ? json({ message: 'Not Found' }, 404) : json({ id })
    }
    if (path === '/user/installations') {
      const ids = this.installs.get(auth) ?? []
      return json({ total_count: ids.length, installations: ids.map(id => ({ id })) })
    }
    if (!auth.startsWith('ghs_')) return json({ message: 'needs an install token' }, 401)
    m = /^\/orgs\/([^/]+)\/memberships\/([^/]+)$/.exec(path)
    if (m) {
      const found = this.orgs.get(`${m[1]}/${m[2]}`)
      return found ? json({ ...found, ...this.#person(m[2]) }) : json({ message: 'Not Found' }, 404)
    }
    m = /^\/orgs\/([^/]+)\/teams\/([^/]+)\/memberships\/([^/]+)$/.exec(path)
    if (m) {
      const state = this.teams.get(`${m[1]}/${m[2]}/${m[3]}`)
      return state ? json({ role: 'member', state }) : json({ message: 'Not Found' }, 404)
    }
    m = /^\/repos\/([^/]+\/[^/]+)\/collaborators\/([^/]+)\/permission$/.exec(path)
    if (m)
      return json({
        permission: this.permissions.get(`${m[1]}/${m[2]}`) ?? this.defaultPermission,
        ...this.#person(m[2]),
      })
    m = /^\/repos\/([^/]+\/[^/]+)\/commits\/([^/]+)$/.exec(path)
    if (m?.[1] && m[2]) {
      if (headers.get('accept') !== 'application/vnd.github.sha')
        return json({ message: 'needs the sha media type' }, 415)
      const commit = this.#commit(m[1], m[2])
      if (commit === undefined) return json({ message: 'Not Found' }, 404)
      if (commit === null) return json({ message: 'Git Repository is empty.' }, 409)
      return new Response(commit.sha)
    }
    m = /^\/repos\/([^/]+\/[^/]+)\/contents\/(.+)$/.exec(path)
    if (m?.[1] && m[2]) {
      if (headers.get('accept') !== 'application/vnd.github.raw')
        return json({ message: 'needs the raw media type' }, 415)
      const commit = this.#commit(m[1], url.searchParams.get('ref') ?? 'HEAD')
      const file = commit?.files.get(m[2])
      return file ? new Response(new Uint8Array(file)) : json({ message: 'Not Found' }, 404)
    }
    m = /^\/repos\/([^/]+\/[^/]+)\/tarball\/([^/]+)$/.exec(path)
    if (m?.[1] && m[2]) {
      const commit = this.#commit(m[1], m[2])
      if (!commit) return json({ message: 'Not Found' }, 404)
      return new Response(null, {
        status: 302,
        headers: {
          location: `https://codeload.test/${m[1]}/legacy.tar.gz/${commit.sha}?token=download`,
        },
      })
    }
    return json({ message: `No fake route ${method} ${path}` }, 404)
  }

  #validJwt(jwt: string): boolean {
    const [head, body, signature] = jwt.split('.')
    if (!head || !body || !signature) return false
    if (
      !verify(
        'sha256',
        Buffer.from(`${head}.${body}`),
        this.key,
        Buffer.from(signature, 'base64url'),
      )
    )
      return false
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString()) as { iss: string }
    return claims.iss === this.appId
  }
}
