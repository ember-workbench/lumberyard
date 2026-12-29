// Another user on the fake server: an own Dovetail client (connection, sync client with an own
// queue, presence), with no app. The tests use it as the second person in the room.
import {
  Connection,
  DocSession,
  LOCAL_LOCKS,
  PresenceRoom,
  SyncClient,
  WriteQueue,
  openDovetailDB,
} from '@dovetail-ts/core'
import type { StoreSink } from '@dovetail-ts/core'
import { MemoryDocStorage } from '@dovetail-ts/crdt'
import type { YjsDocHandle } from '@dovetail-ts/crdt-yjs'
import { yjsEngine } from '@dovetail-ts/crdt-yjs'
import type { Resource, StoreOp } from '@dovetail-ts/protocol'
import { createDovetail } from '@dovetail-ts/tiptap'
import type { Dovetail, Thread } from '@dovetail-ts/tiptap'
import { yjsBinding } from '@dovetail-ts/tiptap/yjs'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import {
  commentEventOp,
  commentOp,
  createThreadOp,
  docRoom,
  pageRoom,
  threadStateOp,
  uuid,
} from 'kb/lib/records'
import type { CommentThread } from 'kb/lib/records'
import type { Anchor } from 'kb/lib/anchor'
import { presenceUser } from 'kb/services/session'
import type { KbUser } from 'kb/services/session'
import { NetworkSwitch } from './backend.ts'
import type { FakeBackend } from './backend.ts'

const key = (type: string, id: string) => `${type}:${id}`

/** Waits until `read` gives a value (not undefined, null or false). */
export async function waitFor<T>(
  read: () => T | undefined | null | false,
  timeout = 4000,
): Promise<T> {
  const end = Date.now() + timeout
  for (;;) {
    const value = read()
    if (value !== undefined && value !== null && value !== false) return value
    if (Date.now() > end) throw new Error('waitFor: the value did not come in time.')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

export class FakeClient {
  readonly user: KbUser
  readonly network = new NetworkSwitch()
  readonly connection: Connection
  /** The records that the feeds gave this client, by `type:id`. */
  readonly records = new Map<string, Resource>()
  #backend: FakeBackend
  #sync: SyncClient | undefined
  #stops: (() => void)[] = []
  #presence = new Map<string, PresenceRoom>()

  constructor(backend: FakeBackend, user: KbUser) {
    this.#backend = backend
    this.user = user
    this.connection = new Connection({
      transport: () => backend.connect(),
      getToken: () => `fake:${user.id}`,
      network: this.network,
      backoff: { base: 20, max: 200 },
    })
  }

  /** Opens the queue, starts the sync client and connects. */
  async start(): Promise<this> {
    const name = this.#backend.database(`client-${this.user.login}`)
    const db = await openDovetailDB(name)
    const sync = new SyncClient({
      connection: this.connection,
      sink: this.#sink,
      queue: new WriteQueue(db),
      locks: LOCAL_LOCKS,
      lockName: name,
      channel: undefined,
      backoff: { base: 20, max: 200 },
    })
    this.#sync = sync
    await sync.start()
    this.connection.connect()
    return this
  }

  get sync(): SyncClient {
    if (!this.#sync) throw new Error('Start the client first.')
    return this.#sync
  }

  /** Joins the store feed of a room. */
  subscribe(room: string): void {
    this.#stops.push(this.sync.subscribe(room))
  }

  write(room: string, op: StoreOp): Promise<string> {
    return this.sync.write(room, op)
  }

  record(type: string, id: string): Resource | undefined {
    return this.records.get(key(type, id))
  }

  all(type: string): Resource[] {
    return [...this.records.values()].filter(record => record.type === type)
  }

  /** Starts a thread on a page: the thread, then its first comment. Gives the thread id. */
  async startThread(pageId: string, anchor: Anchor, body: string): Promise<string> {
    const id = uuid()
    await this.write(pageRoom(pageId), createThreadOp(id, pageId, anchor, this.user))
    await this.write(pageRoom(pageId), commentOp(uuid(), id, body, this.user))
    return id
  }

  /** Adds a comment to a thread of a page. Gives the comment id. */
  async reply(pageId: string, threadId: string, body: string): Promise<string> {
    const id = uuid()
    await this.write(pageRoom(pageId), commentOp(id, threadId, body, this.user))
    return id
  }

  /** Resolves or reopens a thread that this client has from a feed. */
  async setState(threadId: string, state: 'open' | 'resolved'): Promise<void> {
    const record =
      this.record('comment-thread', threadId) ?? this.#backend.get('comment-thread', threadId)
    if (!record) throw new Error(`No thread ${threadId}.`)
    const attributes = record.attributes ?? {}
    const thread = {
      id: record.id,
      page: String(attributes['page']),
      anchor: attributes['anchor'],
    } as unknown as CommentThread
    await this.write(pageRoom(thread.page), threadStateOp(thread, state))
  }

  /** The presence of this user in a room with no document. */
  presence(room: string): PresenceRoom {
    let presence = this.#presence.get(room)
    if (!presence) {
      presence = new PresenceRoom({
        connection: this.connection,
        room,
        user: presenceUser(this.user),
      })
      this.#presence.set(room, presence)
    }
    return presence
  }

  /** The Yjs document `body` of a room, synced, with the presence on its awareness. */
  async doc(
    room: string,
  ): Promise<{ handle: YjsDocHandle; session: DocSession; presence: PresenceRoom }> {
    const handle = yjsEngine().create()
    const session = new DocSession({
      connection: this.connection,
      room,
      doc: 'body',
      handle,
      storage: new MemoryDocStorage(),
    })
    await session.start()
    const presence = new PresenceRoom({
      awareness: handle.awareness,
      user: presenceUser(this.user),
    })
    this.#stops.push(() => {
      presence.destroy()
      void session.destroy()
    })
    return { handle, session, presence }
  }

  /**
   * A note open in a headless Tiptap editor, as the app has it: the document `body` of the room
   * `doc:<id>` (or the `file:` room of a text), the Dovetail features (threads), and the presence of the user in it.
   */
  async note(noteId: string, room = docRoom(noteId)): Promise<FakeNoteEditor> {
    const { handle, presence } = await this.doc(room)
    const features = createDovetail({ handle, binding: yjsBinding, user: presenceUser(this.user) })
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: [StarterKit.configure({ undoRedo: false }), features.extension],
    })
    this.#stops.push(() => editor.destroy())
    return new FakeNoteEditor(noteId, editor, features, presence, (op: StoreOp) =>
      this.write(room, op),
    )
  }

  /** Waits until this client has the record. */
  waitForRecord(type: string, id: string): Promise<Resource> {
    return waitFor(() => this.record(type, id))
  }

  /** Stops the client. */
  async stop(): Promise<void> {
    for (const stop of this.#stops.splice(0)) stop()
    for (const presence of this.#presence.values()) presence.destroy()
    this.#presence.clear()
    await this.#sync?.stop()
    this.connection.close()
  }

  readonly #sink: StoreSink = {
    apply: (op: StoreOp) => {
      if (op.op === 'delete') {
        this.records.delete(key(op.ref.type, op.ref.id))
        return
      }
      const { data, included = [] } = op.document
      const list = data === null ? [] : Array.isArray(data) ? data : [data]
      for (const record of [...list, ...included])
        this.records.set(key(record.type, record.id), record)
    },
    peek: ref => this.records.get(key(ref.type, ref.id)),
  }
}

/**
 * The editor of a note for a client with no app. The comments are Dovetail threads; each one
 * also writes a `comment-event`, as the app does.
 */
export class FakeNoteEditor {
  // skillsaw-exempt CQ-PARAM: the class is exported, and a change of its constructor is not a refactor
  constructor(
    readonly noteId: string,
    readonly editor: Editor,
    readonly features: Dovetail,
    readonly presence: PresenceRoom,
    readonly write: (op: StoreOp) => Promise<string>,
  ) {}

  /** The text of the note. */
  text(): string {
    return this.editor.getText()
  }

  /** Types `text` at the end of the last paragraph. */
  type(text: string): void {
    const end = this.editor.state.doc.content.size - 1
    this.editor.chain().setTextSelection(end).insertContent(text).run()
  }

  /** Selects the first `text` in the note. */
  select(text: string): void {
    let range: { from: number; to: number } | null = null
    this.editor.state.doc.descendants((node, pos) => {
      if (range || !node.isText) return !range
      const at = node.text?.indexOf(text) ?? -1
      if (at !== -1) range = { from: pos + at, to: pos + at + text.length }
      return false
    })
    if (!range) throw new Error(`The note has no "${text}".`)
    this.editor.commands.setTextSelection(range)
  }

  threads(): Thread[] {
    return this.features.threads.list()
  }

  /** Starts a thread on `text`, and writes its comment event. Gives the thread. */
  async comment(text: string, body: string): Promise<Thread> {
    this.select(text)
    const thread = this.features.threads.create(body)
    await this.write(
      commentEventOp(this.noteId, thread.id, thread.comments[0]?.id ?? '', 'commented'),
    )
    return thread
  }

  async reply(threadId: string, body: string): Promise<void> {
    const comment = this.features.threads.reply(threadId, body)
    await this.write(commentEventOp(this.noteId, threadId, comment.id, 'replied'))
  }

  async resolve(threadId: string): Promise<void> {
    this.features.threads.resolve(threadId)
    const thread = this.threads().find(t => t.id === threadId)
    await this.write(
      commentEventOp(this.noteId, threadId, thread?.comments.at(-1)?.id ?? '', 'resolved'),
    )
  }
}
