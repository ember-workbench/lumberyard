// The HTTP server of the app, with the WebSocket of Dovetail.
import type { AddressInfo } from 'node:net'
import { createAdaptorServer } from '@hono/node-server'
import type { ServerType } from '@hono/node-server'
import type { DovetailServer } from '@dovetail-ts/server'
import type { Hono } from 'hono'
import { WebSocketServer } from 'ws'
import type { KbUser } from './types.ts'

export interface Listening {
  port: number
  url: string
}

/** The host of a URL that opens the server on its own machine. */
function shownHost(host: string): string {
  if (host === '0.0.0.0' || host === '::') return 'localhost'
  return host.includes(':') ? `[${host}]` : host
}

/** The HTTP server of the app, with the WebSocket of Dovetail. */
export class Listener {
  readonly #app: Hono
  readonly #dovetail: DovetailServer<KbUser>
  #open: { http: ServerType; sockets: WebSocketServer } | null = null

  constructor(app: Hono, dovetail: DovetailServer<KbUser>) {
    this.#app = app
    this.#dovetail = dovetail
  }

  server(): ServerType {
    if (this.#open) return this.#open.http
    const maxPayload = this.#dovetail.limits.maxMessageBytes
    const sockets = new WebSocketServer({ noServer: true, maxPayload })
    const http = createAdaptorServer({ fetch: this.#app.fetch, websocket: { server: sockets } })
    this.#open = { http, sockets }
    return http
  }

  listen(port: number, host: string): Promise<Listening> {
    const http = this.server()
    return new Promise<Listening>((done, failed) => {
      http.once('error', failed)
      http.listen(port, host, () => {
        const address = http.address() as AddressInfo
        done({ port: address.port, url: `http://${shownHost(host)}:${address.port}` })
      })
    })
  }

  async close(): Promise<void> {
    if (!this.#open) return
    const { http, sockets } = this.#open
    sockets.close()
    await new Promise<void>(done => {
      http.close(() => done())
      if ('closeAllConnections' in http) http.closeAllConnections()
    })
  }
}
