// The files of the fake server: the drive of `@inlay-ts/storage` in memory, and the stored updates
// of the rooms. The two share the updates, as on the server (server/src/drive.ts).
import { yjsEngine } from '@dovetail-ts/crdt-yjs'
import { fromBase64, toBase64 } from '@dovetail-ts/protocol'
import type { DocPersistence } from '@dovetail-ts/server/browser'
import { MemoryTarget, createStorage, driveOf } from '@inlay-ts/storage'
import type { Drive } from '@inlay-ts/storage'
import { fileRoom } from 'kb/lib/records'

const DOC = 'body'
const OWNER = 'team'

export class FakeFiles implements DocPersistence {
  readonly drive: Drive
  readonly #updates = new Map<string, string[]>()
  /** The rooms that a person can join: each one is of a document that is not in the trash. */
  readonly #open = new Set<string>()

  constructor() {
    const engine = yjsEngine()
    const drive = driveOf(createStorage(new MemoryTarget()), OWNER, {
      open: async id => {
        const handle = engine.create()
        for (const update of this.load(fileRoom(id), DOC)) handle.applyUpdate(fromBase64(update))
        return handle
      },
      start: async (id, update) => {
        this.append(fileRoom(id), DOC, toBase64(update))
        this.#open.add(fileRoom(id))
      },
      delete: async id => void this.#updates.delete(this.#key(fileRoom(id), DOC)),
    })
    this.drive = {
      ...drive,
      remove: async id => {
        const entry = await drive.remove(id)
        this.#open.delete(fileRoom(id))
        return entry
      },
      restore: async id => {
        const entry = await drive.restore(id)
        if (entry.type !== 'folder') this.#open.add(fileRoom(id))
        return entry
      },
    }
  }

  isOpen(room: string): boolean {
    return this.#open.has(room)
  }

  append(room: string, doc: string, update: string): void {
    this.#updates.set(this.#key(room, doc), [...this.load(room, doc), update])
  }

  load(room: string, doc: string): string[] {
    return this.#updates.get(this.#key(room, doc)) ?? []
  }

  #key(room: string, doc: string): string {
    return `${room} ${doc}`
  }
}
