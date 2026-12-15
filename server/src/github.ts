// The GitHub REST calls of the publish: the repo, a branch, a file and a pull request. `fetch` is
// given, so the tests use a fake GitHub. An error never has the token.
import { createHash } from 'node:crypto'

export class GitHubError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export interface PullState {
  number: number
  url: string
  state: 'open' | 'closed'
  merged: boolean
}

/** The sha of a git blob with these bytes: GitHub needs it to change a file. */
export function blobSha(bytes: Uint8Array): string {
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
}

const path = (file: string) => file.split('/').map(encodeURIComponent).join('/')

/** The token of the calls on a repo: one token (`GITHUB_TOKEN`), or a token for each repo. */
export type GitHubToken = string | ((repo: string) => Promise<string>)

export class GitHub {
  readonly #token: GitHubToken
  readonly #fetch: typeof fetch
  readonly #api: string

  constructor(options: { token: GitHubToken; fetch?: typeof fetch; api?: string }) {
    this.#token = options.token
    this.#fetch = options.fetch ?? fetch
    this.#api = options.api ?? 'https://api.github.com'
  }

  async #call(
    method: string,
    route: string,
    body?: object,
    accept = 'application/vnd.github+json',
  ): Promise<Response> {
    // Each route starts with /repos/<owner>/<name>/.
    const repo = (route.split('?')[0] ?? '').split('/').slice(2, 4).join('/')
    const token = typeof this.#token === 'string' ? this.#token : await this.#token(repo)
    const response = await this.#fetch(`${this.#api}${route}`, {
      method,
      headers: {
        accept,
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        'user-agent': 'ember-workbench-kb',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    return response
  }

  async #json(method: string, route: string, body?: object): Promise<Record<string, unknown>> {
    const response = await this.#call(method, route, body)
    const data: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      const message =
        typeof data === 'object' && data !== null && 'message' in data ? String(data.message) : ''
      throw new GitHubError(
        response.status,
        `GitHub ${method} ${route.split('?')[0]}: ${response.status} ${message}`.trim(),
      )
    }
    if (typeof data !== 'object' || data === null)
      throw new GitHubError(502, `GitHub ${method} ${route}: no JSON`)
    return data as Record<string, unknown>
  }

  async defaultBranch(repo: string): Promise<string> {
    const data = await this.#json('GET', `/repos/${repo}`)
    if (typeof data['default_branch'] !== 'string')
      throw new GitHubError(502, `GitHub gave no default branch of ${repo}`)
    return data['default_branch']
  }

  async branchSha(repo: string, branch: string): Promise<string> {
    const data = await this.#json('GET', `/repos/${repo}/git/ref/heads/${path(branch)}`)
    const object = data['object']
    const sha = typeof object === 'object' && object !== null && 'sha' in object ? object.sha : null
    if (typeof sha !== 'string')
      throw new GitHubError(502, `GitHub gave no sha of ${repo}@${branch}`)
    return sha
  }

  async createBranch(repo: string, branch: string, sha: string): Promise<void> {
    await this.#json('POST', `/repos/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha })
  }

  /** The bytes of a file on a branch, or null when the branch has no such file. */
  async file(repo: string, file: string, ref: string): Promise<Uint8Array | null> {
    const route = `/repos/${repo}/contents/${path(file)}?ref=${encodeURIComponent(ref)}`
    const response = await this.#call('GET', route, undefined, 'application/vnd.github.raw+json')
    if (response.status === 404) return null
    if (!response.ok)
      throw new GitHubError(response.status, `GitHub GET ${file}@${ref}: ${response.status}`)
    return new Uint8Array(await response.arrayBuffer())
  }

  /** Writes a file on a branch. `old` is the file there now, or null for a new file. */
  async putFile(
    repo: string,
    options: {
      path: string
      branch: string
      message: string
      content: Uint8Array
      old: Uint8Array | null
    },
  ): Promise<void> {
    await this.#json('PUT', `/repos/${repo}/contents/${path(options.path)}`, {
      message: options.message,
      content: Buffer.from(options.content).toString('base64'),
      branch: options.branch,
      ...(options.old ? { sha: blobSha(options.old) } : {}),
    })
  }

  async createPull(
    repo: string,
    options: { title: string; head: string; base: string; body: string },
  ): Promise<PullState> {
    return pullState(await this.#json('POST', `/repos/${repo}/pulls`, options))
  }

  async pull(repo: string, number: number): Promise<PullState> {
    return pullState(await this.#json('GET', `/repos/${repo}/pulls/${number}`))
  }
}

function pullState(data: Record<string, unknown>): PullState {
  const { number, html_url: url, state, merged } = data
  if (
    typeof number !== 'number' ||
    typeof url !== 'string' ||
    (state !== 'open' && state !== 'closed')
  )
    throw new GitHubError(502, 'GitHub gave no pull request')
  return { number, url, state, merged: merged === true }
}
