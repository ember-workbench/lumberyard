// The files of one tenant (ADR-0011, CONTRACT.md "The drive"). `@inlay-ts/storage` gives the
// folders, the versions and the trash. This file gives it the tables of the tenant, and the live
// state of each document: the Yjs updates of its room.
import { yjsEngine } from '@dovetail-ts/crdt-yjs'
import { fromBase64, toBase64 } from '@dovetail-ts/protocol'
import { createStorage, driveOf } from '@inlay-ts/storage'
import type { Drive } from '@inlay-ts/storage'
import { PostgresCatalog, PostgresTarget } from '@inlay-ts/storage/postgres'
import type { Db } from './db.ts'
import type { SqlDocPersistence } from './stores.ts'

/** The doc of a `file:` room. */
const DOC = 'body'
const roomOf = (id: string) => `file:${id}`

export interface TenantDrive {
  files: Drive
  /** True when the entry of a `file:` room is a document that is not in the trash. */
  isOpen(room: string): Promise<boolean>
}

/** The storage of the tenant on `db`, and the drive on it. `docs` is on `db` too. */
function filesOn(tenantId: string, db: Db, docs: SqlDocPersistence) {
  const engine = yjsEngine()
  // shortcut: the bytes are in Postgres, move them to a bucket when the files make it too large
  const storage = createStorage(new PostgresTarget(db), { catalog: new PostgresCatalog(db) })
  const files = driveOf(storage, tenantId, {
    open: async id => {
      // The updates first: nobody closes a handle that this function made and did not give.
      const updates = await docs.load(roomOf(id), DOC)
      const handle = engine.create()
      for (const update of updates) handle.applyUpdate(fromBase64(update))
      return handle
    },
    start: (id, update) => docs.append(roomOf(id), DOC, toBase64(update)),
    delete: id => docs.delete(roomOf(id)),
  })
  return { storage, files }
}

/** The drive of the tenant `tenantId`. `db` and `docs` are of this tenant only. */
export function tenantDrive(tenantId: string, db: Db, docs: SqlDocPersistence): TenantDrive {
  const { storage, files } = filesOn(tenantId, db, docs)

  /** Does a work of more than one write: all of it, or nothing. */
  const whole = <T>(work: (files: Drive) => Promise<T>, id?: string): Promise<T> =>
    db.transaction(async tx => {
      // Another change of the entry waits for the end. A save cannot bring back an entry that a
      // delete takes, and a delete cannot take an entry that a restore brings back.
      if (id !== undefined)
        await tx.query('select 1 from inlay_storage_entries where id = $1 for update', [id])
      return work(filesOn(tenantId, tx, docs.on(tx)).files)
    })

  return {
    files: {
      ...files,
      newDocument: (...document) => whole(on => on.newDocument(...document)),
      saveVersion: id => whole(on => on.saveVersion(id), id),
      purge: id => whole(on => on.purge(id), id),
    },
    isOpen: async room => {
      const entry = await storage.entry(tenantId, room.slice('file:'.length))
      return entry !== undefined && entry.type !== 'folder' && entry.deletedAt === undefined
    },
  }
}
