// One fake server for many frames and tabs of one origin, over a BroadcastChannel: the two frames
// of the landing page share it. The first frame holds the server (`serveChannel`). Each other
// frame finds it (`findHost`), and sends its HTTP requests and its Dovetail messages to it
// (`ChannelBackend`). Each message names its server, and its request or its connection.
import type {
  ClientMessage,
  ClientTransport,
  CloseInfo,
  ServerMessage,
} from '@dovetail-ts/protocol'
import { uuid } from 'kb/lib/records'
import { FakeBackend } from './backend.ts'
import type { FakeBackendOptions } from './backend.ts'

type Message =
  | { kind: 'hello'; from: string }
  | { kind: 'here'; to: string; host: string }
  | {
      kind: 'fetch'
      host: string
      id: string
      path: string
      method: string
      body: string | null
      as: string | null
    }
  | { kind: 'response'; id: string; status: number; type: string; body: string }
  | { kind: 'open' | 'close'; host: string; conn: string }
  | { kind: 'send'; host: string; conn: string; message: ClientMessage }
  | { kind: 'opened'; conn: string }
  | { kind: 'message'; conn: string; message: ServerMessage }
  | { kind: 'closed'; conn: string; info: CloseInfo }

type ConnMessage = Extract<Message, { kind: 'opened' | 'message' | 'closed' }>

/** The answer of the server to an HTTP request of another frame, as the person of that frame. */
async function answerOf(
  backend: FakeBackend,
  request: Extract<Message, { kind: 'fetch' }>,
): Promise<Message> {
  const init: RequestInit = { method: request.method }
  if (request.body !== null) init.body = request.body
  const me = request.as ? (backend.user(request.as) ?? null) : null
  const response = await backend.fetch(request.path, init, me)
  const type = response.headers.get('content-type') ?? ''
  const body = await response.text()
  return { kind: 'response', id: request.id, status: response.status, type, body }
}

/** Answers the other frames on the channel `name` with `backend`. Gives a function that stops. */
export function serveChannel(backend: FakeBackend, name: string): () => void {
  const host = uuid()
  const channel = new BroadcastChannel(name)
  const post = (message: Message) => channel.postMessage(message)
  const conns = new Map<string, ClientTransport>()

  /** Connects to the server for a connection of another frame. */
  const open = async (conn: string): Promise<void> => {
    const transport = backend.connect()
    conns.set(conn, transport)
    transport.onMessage(message => post({ kind: 'message', conn, message }))
    transport.onClose(info => {
      conns.delete(conn)
      post({ kind: 'closed', conn, info })
    })
    try {
      await transport.open()
      post({ kind: 'opened', conn })
    } catch {
      conns.delete(conn)
      post({ kind: 'closed', conn, info: { code: 1011, reason: 'No open', wasClean: false } })
    }
  }

  channel.onmessage = async ({ data }: MessageEvent<Message>) => {
    if (data.kind === 'hello') return post({ kind: 'here', to: data.from, host })
    if (!('host' in data) || data.host !== host) return
    if (data.kind === 'fetch') {
      post(await answerOf(backend, data))
    } else if (data.kind === 'open') {
      await open(data.conn)
    } else if (data.kind === 'send') {
      conns.get(data.conn)?.send(data.message)
    } else if (data.kind === 'close') {
      conns.get(data.conn)?.close()
    }
  }

  return () => {
    for (const transport of conns.values()) transport.close()
    channel.close()
  }
}

/** The id of a server on the channel `name`, or null when none answers in `timeout` ms. */
export function findHost(name: string, timeout = 5000): Promise<string | null> {
  const channel = new BroadcastChannel(name)
  const from = uuid()
  return new Promise(resolve => {
    const done = (host: string | null) => {
      clearInterval(hello)
      clearTimeout(end)
      channel.close()
      resolve(host)
    }
    channel.onmessage = ({ data }: MessageEvent<Message>) => {
      if (data.kind === 'here' && data.to === from) done(data.host)
    }
    const ask = () => channel.postMessage({ kind: 'hello', from } satisfies Message)
    const hello = setInterval(ask, 200)
    const end = setTimeout(() => done(null), timeout)
    ask()
  })
}

/**
 * A fake server that sends its HTTP requests and its Dovetail connections to the server `host` on
 * the channel `name`, for its own user (`me`). The sign-in routes (`/auth/...`) stay in this
 * frame, so each frame has its own user. The page HTML is local: each frame has the same pages.
 */
export class ChannelBackend extends FakeBackend {
  readonly #channel: BroadcastChannel
  readonly #host: string
  readonly #answers = new Map<string, (response: Response) => void>()
  readonly #conns = new Map<string, (message: ConnMessage) => void>()

  constructor(name: string, host: string, options: FakeBackendOptions = {}) {
    super(options)
    this.#host = host
    this.#channel = new BroadcastChannel(name)
    this.#channel.onmessage = ({ data }: MessageEvent<Message>) => {
      if (data.kind === 'response') {
        const body = data.status === 204 ? null : data.body
        this.#answers.get(data.id)?.(
          new Response(body, { status: data.status, headers: { 'content-type': data.type } }),
        )
        this.#answers.delete(data.id)
      } else if (data.kind === 'opened' || data.kind === 'message' || data.kind === 'closed') {
        this.#conns.get(data.conn)?.(data)
      }
    }
  }

  override fetch(input: string, init: RequestInit = {}, me = this.me): Promise<Response> {
    if (new URL(input, 'http://kb.test').pathname.startsWith('/auth/'))
      return super.fetch(input, init, me)
    const id = uuid()
    return new Promise(resolve => {
      this.#answers.set(id, resolve)
      this.#post({
        kind: 'fetch',
        host: this.#host,
        id,
        path: input,
        method: (init.method ?? 'GET').toUpperCase(),
        body: typeof init.body === 'string' ? init.body : null,
        as: me?.id ?? null,
      })
    })
  }

  override connect(): ClientTransport {
    return new ChannelTransport(this.#host, this.#conns, message => this.#post(message))
  }

  /** Leaves the channel, then destroys this fake server. */
  async leave(): Promise<void> {
    this.#channel.close()
    await this.destroy()
  }

  #post(message: Message): void {
    this.#channel.postMessage(message)
  }
}

/**
 * A Dovetail connection to the server of another frame.
 *
 * shortcut: when the frame with the server closes, this connection does not see it, and its writes
 * stop with no error. Add a heartbeat from the server if the demo gets more than the landing page.
 */
class ChannelTransport implements ClientTransport {
  isOpen = false
  readonly #conn = uuid()
  readonly #messages = new Set<(message: ServerMessage) => void>()
  readonly #closes = new Set<(info: CloseInfo) => void>()

  constructor(
    private readonly host: string,
    private readonly conns: Map<string, (message: ConnMessage) => void>,
    private readonly post: (message: Message) => void,
  ) {}

  open(): Promise<void> {
    return new Promise((resolve, reject) => {
      const conn = this.#conn
      // The frame of the server is gone, or it did not load yet: the connection tries again.
      const timer = setTimeout(() => {
        this.#end({ code: 1006, reason: 'No answer from the server', wasClean: false })
        reject(new Error('The server on the channel did not answer.'))
      }, 3000)
      this.conns.set(conn, data => {
        if (data.kind === 'opened') {
          clearTimeout(timer)
          this.isOpen = true
          resolve()
        } else if (data.kind === 'message') {
          for (const listener of [...this.#messages]) listener(data.message)
        } else {
          clearTimeout(timer)
          const wasOpen = this.isOpen
          this.#end(data.info)
          if (!wasOpen) reject(new Error(data.info.reason || 'The server closed the connection.'))
        }
      })
      this.post({ kind: 'open', host: this.host, conn })
    })
  }

  send(message: ClientMessage): void {
    if (!this.isOpen) throw new Error('The transport is not open.')
    this.post({ kind: 'send', host: this.host, conn: this.#conn, message })
  }

  close(code = 1000, reason = ''): void {
    if (!this.conns.has(this.#conn)) return
    this.post({ kind: 'close', host: this.host, conn: this.#conn })
    this.#end({ code, reason, wasClean: true })
  }

  onMessage(listener: (message: ServerMessage) => void): () => void {
    this.#messages.add(listener)
    return () => this.#messages.delete(listener)
  }

  onClose(listener: (info: CloseInfo) => void): () => void {
    this.#closes.add(listener)
    return () => this.#closes.delete(listener)
  }

  #end(info: CloseInfo): void {
    if (!this.conns.delete(this.#conn)) return
    this.isOpen = false
    for (const listener of [...this.#closes]) listener(info)
  }
}
