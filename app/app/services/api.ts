// The way to the knowledge base server (CONTRACT.md, "HTTP routes"): its HTTP routes, the URL of
// a page for the frame, and the Dovetail transport. The app and the server have one origin. The other
// parts of the app name a path of the server (`/api/me`): only this service adds the prefix of the
// host (`lumberyard-host`).
//
// Tests and stories replace this service with one on an in-page fake of the server
// (app/fake/backend.ts), so they need no Node server.
import Service, { service } from '@ember/service'
import type { DovetailConfig } from '@dovetail-ts/ember'
import type { ClientTransport } from '@dovetail-ts/protocol'
import { WebSocketTransport } from '@dovetail-ts/transport-ws'
import type { LumberyardHost } from 'kb/lib/host'
import { orgApi } from 'kb/lib/org'

/** An answer of the server that is not 2xx. */
export class ApiError extends Error {
  readonly status: number
  readonly body: unknown

  constructor(status: number, body: unknown, message = `The server answered ${status}.`) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.body = body
  }
}

/** The path of a page id in a URL: each part encoded, the slashes kept. */
export function pagePath(id: string): string {
  return id.split('/').map(encodeURIComponent).join('/')
}

/** The first error detail or title of a JSON:API error body, or null. */
function errorText(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null
  const errors = (body as { errors?: unknown }).errors
  if (!Array.isArray(errors)) return null
  const first = errors[0] as { detail?: unknown; title?: unknown } | undefined
  const text = first?.detail ?? first?.title
  return typeof text === 'string' ? text : null
}

export default class ApiService extends Service {
  @service('lumberyard-host') declare host: LumberyardHost

  /** A request to the server, with the session cookie. */
  fetch(path: string, init: RequestInit = {}): Promise<Response> {
    return globalThis.fetch(this.host.api + path, { credentials: 'same-origin', ...init })
  }

  /** The JSON answer of a request. A status that is not 2xx throws an `ApiError`. */
  async json<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await this.fetch(path, {
      ...init,
      headers: { accept: 'application/vnd.api+json, application/json', ...init.headers },
    })
    const type = response.headers.get('content-type') ?? ''
    const body: unknown =
      response.status === 204 || !type.includes('json') ? null : await response.json()
    if (!response.ok) throw new ApiError(response.status, body, errorText(body) ?? undefined)
    return body as T
  }

  /** Sends JSON with `POST`, and gives the JSON answer. */
  post<T>(path: string, body?: unknown): Promise<T> {
    return this.json<T>(path, {
      method: 'POST',
      ...(body === undefined
        ? {}
        : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
    })
  }

  /** The URL of a page in the frame: Skillsaw embed mode (`?kb=1`). */
  frameUrl(pageId: string): string {
    return this.host.api + orgApi(`/pages/${pagePath(pageId)}?kb=1`)
  }

  /**
   * The rights of the page in the frame, as the server gives them (server/src/tenant-api.ts). The
   * page has scripts of its author: with `allow-same-origin`, they could use the app as the reader.
   */
  readonly frameSandbox: string =
    'allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox'

  /** The `src` of a logo of the server. The fake server gives a blob URL. */
  logoUrl(url: string): string {
    return this.host.api + url
  }

  /**
   * The HTML of a page, as the server sends it (the URL of the frame). The anchors of the threads
   * are made and found in its text, not in the page that the scripts of the page changed.
   */
  async pageHtml(pageId: string): Promise<string> {
    const response = await this.fetch(orgApi(`/pages/${pagePath(pageId)}?kb=1`), {
      headers: { accept: 'text/html' },
    })
    if (!response.ok)
      throw new ApiError(response.status, null, `The page did not load (${response.status}).`)
    return response.text()
  }

  /** The URL of the Dovetail socket. */
  get socketUrl(): string {
    const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:'
    return `${scheme}//${location.host}${this.host.api}/dovetail/ws`
  }

  /** A new Dovetail transport, for each attempt of the connection. */
  transport(): ClientTransport {
    return new WebSocketTransport({ url: this.socketUrl })
  }

  /** More options for `dovetail.configure()`. The fake gives each test its own database. */
  dovetailOptions(): Partial<DovetailConfig> {
    return { dbName: this.host.database ?? 'lumberyard' }
  }

  /** The URL of a team, for `reload`. */
  teamUrl(org: string): string {
    return this.host.root + encodeURIComponent(org)
  }

  /** Loads the app again, at `url`. A sign-out needs it: the Dovetail client is made once. */
  reload(url: string): void {
    window.location.assign(url)
  }
}

declare module '@ember/service' {
  interface Registry {
    api: ApiService
  }
}
