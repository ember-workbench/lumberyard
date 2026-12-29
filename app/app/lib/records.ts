// The records of the store (CONTRACT.md "Records") and the store ops that change them. A write is
// a Dovetail `write` of a `StoreOp`; the client makes the ids (UUID v4), and the server sets the
// author and the times. The ops below carry the author too, so the optimistic record shows it
// at once; the server sets it again.
import type { Store } from '@warp-drive/core'
import type { StoreSink } from '@dovetail-ts/core'
import type { JsonApiDocument, Resource, StoreOp } from '@dovetail-ts/protocol'
import type { Comment, CommentThread, Document, User } from 'kb/generated/schemas'
import type { Anchor } from './anchor.ts'
import type { KbUser } from 'kb/services/session'
import { currentOrg } from './org.ts'

export type { Comment, CommentThread, Document, User }

/** The store service of the app (`useRecommendedStore`). */
export type StoreService = Store

// A room starts with the slug of its team (CONTRACT.md "Dovetail rooms"): the current team.
/** The page room of a page: the threads, the comments and the users of the page. */
export const pageRoom = (pageId: string) => `${currentOrg()}/page:${pageId}`
/** The room of a note: the document, its comment events, and the Yjs body. */
export const docRoom = (documentId: string) => `${currentOrg()}/doc:${documentId}`
/** The room of a file of the drive: the live state of an Inlay document. */
export const fileRoom = (fileId: string) => `${currentOrg()}/file:${fileId}`
/** The room of the lists: each document and each thread. */
export const kbRoom = () => `${currentOrg()}/kb`

/** A room of the current tenant with no slug (`page:<id>`, `doc:<id>`, `kb`), or null. */
export function innerRoom(room: string): string | null {
  const org = currentOrg()
  return room.startsWith(`${org}/`) ? room.slice(org.length + 1) : null
}

export const uuid = (): string => globalThis.crypto.randomUUID()

const user = (id: string) => ({ data: { type: 'user', id } })

/**
 * The user resource of the signed-in user, for the `included` of an op. The relationships of the
 * records are in links mode: the store takes a record only with the users that it names.
 */
const included = (me: KbUser) => [userDocument(me).data]

/** A JSON:API attribute value of an anchor. */
function anchorJson(anchor: Anchor) {
  return {
    section: anchor.section,
    exact: anchor.exact,
    prefix: anchor.prefix,
    suffix: anchor.suffix,
    pageHash: anchor.pageHash,
  }
}

/** The op that makes a thread. Write its first comment after it. */
export function createThreadOp(id: string, pageId: string, anchor: Anchor, me: KbUser): StoreOp {
  return {
    op: 'upsert',
    document: {
      data: {
        type: 'comment-thread',
        id,
        attributes: { page: pageId, anchor: anchorJson(anchor), state: 'open' },
        relationships: { author: user(me.id) },
      },
      included: included(me),
    },
  }
}

/** The anchor of a thread record, as the wire has it (the record has no section as undefined). */
export function anchorOf(thread: Pick<CommentThread, 'anchor'>): Anchor {
  const anchor = thread.anchor
  return {
    section: anchor?.section ?? null,
    exact: anchor?.exact ?? '',
    prefix: anchor?.prefix ?? '',
    suffix: anchor?.suffix ?? '',
    pageHash: anchor?.pageHash ?? '',
  }
}

/** The op that resolves or reopens a thread. The page and the anchor do not change. */
export function threadStateOp(thread: CommentThread, state: 'open' | 'resolved'): StoreOp {
  return {
    op: 'upsert',
    document: {
      data: {
        type: 'comment-thread',
        id: thread.id,
        attributes: { page: thread.page, anchor: anchorJson(anchorOf(thread)), state },
      },
    },
  }
}

/** The `data` of a document or of a relationship (a list, one, or none) as a list. */
function listOf<T>(data: T | T[] | null | undefined): T[] {
  if (Array.isArray(data)) return data
  return data ? [data] : []
}

/**
 * A document with a stub (type and id, no fields) in `included` for each record that its records
 * name and that it does not have. The relationships of the records are in links mode (Millwork),
 * and in a dev build the store takes a record only when each record that it names is in the
 * same document. The server sends a comment with no thread in `included`, and the optimistic
 * ledger of Dovetail puts each record alone (`{ data }`). A stub changes no field of the store.
 * This is the codec of the Dovetail store sink.
 */
export function withLinkage(document: JsonApiDocument): JsonApiDocument {
  const has = new Set((document.included ?? []).map(r => `${r.type}:${r.id}`))
  const stubs: Resource[] = []
  for (const record of listOf(document.data)) {
    const named = Object.values(record.relationships ?? {}).flatMap(r => listOf(r.data))
    for (const ref of named) {
      const key = `${ref.type}:${ref.id}`
      if (has.has(key)) continue
      has.add(key)
      stubs.push({ type: ref.type, id: ref.id })
    }
  }
  return stubs.length
    ? { ...document, included: [...(document.included ?? []), ...stubs] }
    : document
}

/**
 * A sink that does not give the store the records of `types`. The notifications are records of
 * the inbox of Dovetail (its sink keeps them); the store has no schema for them, and the read
 * marks of the inbox go through the ledger to the store sink too.
 */
export function skipTypes(sink: StoreSink, types: readonly string[]): StoreSink {
  const skipped = (op: StoreOp) => {
    if (op.op === 'delete') return types.includes(op.ref.type)
    const records = listOf(op.document.data)
    return records.length > 0 && records.every(record => types.includes(record.type))
  }
  return {
    apply: op => {
      if (!skipped(op)) sink.apply(op)
    },
    peek: ref => (types.includes(ref.type) ? undefined : sink.peek?.(ref)),
  }
}

/** The name of a user record, for the screen. */
export function nameOf(user: User | null | undefined): string {
  return user?.name || user?.login || 'Someone'
}

/** The op that writes a comment: a new one, an edit (same id) or a soft delete. */
// skillsaw-exempt CQ-PARAM: the services and the tests call it with these five, and a change of the signature is not a refactor
export function commentOp(
  id: string,
  threadId: string,
  body: string,
  me: KbUser,
  deleted = false,
): StoreOp {
  return {
    op: 'upsert',
    document: {
      data: {
        type: 'comment',
        id,
        attributes: { body: deleted ? '' : body, deleted },
        relationships: {
          thread: { data: { type: 'comment-thread', id: threadId } },
          author: user(me.id),
        },
      },
      included: included(me),
    },
  }
}

/** The op that puts the signed-in user in the store, so the records can name it at once. */
export function userDocument(me: KbUser) {
  return {
    data: {
      type: 'user',
      id: me.id,
      attributes: { login: me.login, name: me.name, avatarUrl: me.avatarUrl },
    },
  }
}

/** The writable attributes of a note. */
export interface NoteFields {
  title: string
  project: string
  group: string
  parent: string | null
  status: string
}

/**
 * The op that makes or changes a note. The server sets `publish` and the times, and keeps the
 * owner of a note that it has. `ownerId` is the owner of a note that changes; a new note is of
 * the user.
 */
export function documentOp(id: string, fields: NoteFields, me: KbUser, ownerId = me.id): StoreOp {
  return {
    op: 'upsert',
    document: {
      data: {
        type: 'document',
        id,
        attributes: {
          title: fields.title,
          kind: 'note',
          project: fields.project,
          group: fields.group,
          parent: fields.parent,
          status: fields.status,
        },
        relationships: { owner: user(ownerId) },
      },
      included: included(me),
    },
  }
}

/** The fields of a note record, for its form and its op. */
export function noteFields(note: Document): NoteFields {
  return {
    title: note.title ?? '',
    project: note.project ?? 'workbench',
    group: note.group ?? '',
    parent: note.parent ?? null,
    status: note.status?.value ?? 'draft',
  }
}

/** The op of a comment event on a note: the server sends the notifications from it. */
export function commentEventOp(
  documentId: string,
  threadId: string,
  commentId: string,
  kind: 'commented' | 'replied' | 'resolved',
): StoreOp {
  return {
    op: 'upsert',
    document: {
      data: {
        type: 'comment-event',
        id: uuid(),
        attributes: { document: documentId, threadId, commentId, kind },
      },
    },
  }
}

/** The comments of a thread, the oldest first. A comment with no time yet is the newest. */
export function commentsOf(comments: readonly Comment[], threadId: string): Comment[] {
  const time = (c: Comment) => (c.createdAt ? Date.parse(c.createdAt) : Number.MAX_SAFE_INTEGER)
  return comments.filter(c => c.thread?.id === threadId).sort((a, b) => time(a) - time(b))
}
