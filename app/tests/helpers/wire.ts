// A connection to the fake server with no client library: it sends one write, and gives the answer
// of the server (`ack` or `reject`). The tests of the write rules of the fake use it.
import type { AckMessage, ErrorMessage, RejectMessage, StoreOp } from '@dovetail-ts/protocol'
import type { KbUser } from 'kb/services/session'
import type { FakeBackend } from '../../fake/backend.ts'

export type Answer = AckMessage | RejectMessage | ErrorMessage

export class Wire {
  #answers = new Map<string, (answer: Answer) => void>()
  #count = 0

  private constructor(private readonly transport: ReturnType<FakeBackend['connect']>) {
    transport.onMessage(message => {
      if (message.type === 'ack' || message.type === 'reject' || message.type === 'error')
        this.#answers.get(message.ref ?? '')?.(message)
    })
  }

  /** Connects as `user`. */
  static async open(backend: FakeBackend, user: KbUser): Promise<Wire> {
    const transport = backend.connect()
    const wire = new Wire(transport)
    await transport.open()
    const welcome = new Promise<void>(resolve => {
      transport.onMessage(message => {
        if (message.type === 'welcome') resolve()
      })
    })
    transport.send({ type: 'hello', versions: [1], token: `fake:${user.id}` })
    await welcome
    return wire
  }

  /** Joins `room`, then writes `op` in it. Gives the answer of the server. */
  async write(room: string, op: StoreOp): Promise<Answer> {
    await this.#ask(id => this.transport.send({ type: 'join', id, room }))
    return this.#ask(id => this.transport.send({ type: 'write', id, room, op }))
  }

  #ask(send: (id: string) => void): Promise<Answer> {
    const id = `w${++this.#count}`
    return new Promise(resolve => {
      this.#answers.set(id, resolve)
      send(id)
    })
  }

  close(): void {
    this.transport.close()
  }
}
