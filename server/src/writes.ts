// `handleWrite` (CONTRACT.md, "Records"): the server is the authority. It sets the author and the
// times, checks the rules, saves, gives back the saved record, feeds it to the other rooms of the
// table, and sends the notifications. A resend of a write (same op after a reconnect) changes
// nothing and sends no notification again.
import type {
  JsonApiDocument,
  JsonApiError,
  JsonObject,
  JsonValue,
  Resource,
  ResourceIdentifier,
} from '@dovetail-ts/protocol'
import type { NotifyPayload, WriteContext, WriteResult } from '@dovetail-ts/server'
import { MAX_EXACT, CONTEXT } from './anchor.ts'
import type { Anchor } from './anchor.ts'
import { isUuid } from './auth.ts'
import { commentDocument, eventDocument, noteDocument, threadDocument } from './documents.ts'
import type { Feed } from './feed.ts'
import type { IndexSource } from './index-source.ts'
import { apiError, isObject } from './jsonapi.ts'
import type { People } from './people.ts'
import type { Reanchor } from './reanchor.ts'
import type { Repos } from './repos.ts'
import { DOCUMENT_STATUSES, EVENT_KINDS, NO_PUBLISH, THREAD_STATES, WORKBENCH } from './types.ts'
import type {
  Comment,
  CommentEvent,
  DocumentStatus,
  EventKind,
  KbDocument,
  KbUser,
  Thread,
  ThreadState,
} from './types.ts'

/** A refused write: its status and JSON:API errors. */
class Refusal extends Error {
  readonly status: number
  readonly errors: JsonApiError[]
  constructor(status: number, errors: JsonApiError[]) {
    super(errors[0]?.detail ?? errors[0]?.title ?? 'Refused')
    this.status = status
    this.errors = errors
  }
}

const invalid = (pointer: string, detail: string) =>
  new Refusal(422, [apiError(422, 'Invalid', detail, pointer)])
const forbidden = (detail: string) => new Refusal(403, [apiError(403, 'Forbidden', detail)])
const notFound = (detail: string) => new Refusal(404, [apiError(404, 'Not found', detail)])

type Room = { kind: 'page'; page: string } | { kind: 'doc'; id: string } | { kind: 'kb' }

export function parseRoom(room: string): Room | null {
  if (room === 'kb') return { kind: 'kb' }
  if (room.startsWith('page:') && room.length > 5) return { kind: 'page', page: room.slice(5) }
  if (room.startsWith('doc:') && isUuid(room.slice(4))) return { kind: 'doc', id: room.slice(4) }
  return null
}

/** The id of a to-one relationship: a string, null (no record), or undefined (not in the write). */
function relationshipId(data: Resource, name: string, type: string): string | null | undefined {
  const relationship = data.relationships?.[name]
  if (relationship === undefined) return undefined
  const ref = relationship.data
  if (ref === null) return null
  if (Array.isArray(ref) || ref.type !== type)
    throw invalid(`/data/relationships/${name}`, `The ${name} is one ${type}.`)
  return ref.id
}

/** Postgres JSON takes no half of a surrogate pair: a cut in the middle of an emoji leaves one. */
const withoutHalfAtStart = (text: string) => text.replace(/^[\udc00-\udfff]/, '')
const withoutHalfAtEnd = (text: string) => text.replace(/[\ud800-\udbff]$/, '')

const characters = (text: string) => [...text].length

function checkText(
  value: JsonValue | undefined,
  pointer: string,
  max: number,
  name: string,
): string {
  if (typeof value !== 'string') throw invalid(pointer, `The ${name} is text.`)
  if (value.trim() === '') throw invalid(pointer, `The ${name} is empty.`)
  if (characters(value) > max)
    throw invalid(pointer, `The ${name} is longer than ${max} characters.`)
  return value
}

const checkName = (value: JsonValue | undefined, pointer: string, name: string) => {
  if (typeof value !== 'string' || value === '' || value.length > 256)
    throw invalid(pointer, `The ${name} is text of 1 to 256 characters.`)
  return value
}

function checkEnum<T extends string>(
  value: JsonValue | undefined,
  list: readonly T[],
  pointer: string,
): T {
  if (typeof value !== 'string' || !(list as readonly string[]).includes(value))
    throw invalid(pointer, `Give one of: ${list.join(', ')}.`)
  return value as T
}

/** Checks the anchor of a new thread. */
export function checkAnchor(value: JsonValue | undefined): Anchor {
  const at = '/data/attributes/anchor'
  if (!isObject(value)) throw invalid(at, 'A thread needs its anchor.')
  const { section, exact, prefix, suffix, pageHash } = value
  if (section !== null && (typeof section !== 'string' || section === '' || section.length > 256))
    throw invalid(`${at}/section`, 'The section is the id of a section of the page, or null.')
  if (typeof exact !== 'string' || exact === '' || exact.length > MAX_EXACT)
    throw invalid(`${at}/exact`, `The exact text has 1 to ${MAX_EXACT} characters.`)
  for (const [name, part] of [
    ['prefix', prefix],
    ['suffix', suffix],
  ] as const) {
    if (typeof part !== 'string' || part.length > CONTEXT)
      throw invalid(`${at}/${name}`, `The ${name} has at most ${CONTEXT} characters.`)
  }
  if (typeof pageHash !== 'string' || pageHash.length > 128)
    throw invalid(`${at}/pageHash`, 'The pageHash is the sha256 of the page in the index.')
  return {
    section,
    exact,
    prefix: withoutHalfAtStart(prefix as string),
    suffix: withoutHalfAtEnd(suffix as string),
    pageHash,
  }
}

/** True when the write has the anchor of the thread, as `checkAnchor` saved it. */
const sameAnchor = (value: JsonValue | undefined, anchor: Anchor) =>
  isObject(value) &&
  value['section'] === anchor.section &&
  value['exact'] === anchor.exact &&
  typeof value['prefix'] === 'string' &&
  withoutHalfAtStart(value['prefix']) === anchor.prefix &&
  typeof value['suffix'] === 'string' &&
  withoutHalfAtEnd(value['suffix']) === anchor.suffix &&
  value['pageHash'] === anchor.pageHash

const user = (id: string): ResourceIdentifier => ({ type: 'user', id })

export interface WritesOptions {
  repos: Repos
  index: IndexSource
  feed: Feed
  reanchor: Reanchor
  /** `people.json`, read at each notification so a reload takes effect. */
  people: () => People
  now?: () => string
  onError?: (error: unknown) => void
}

export class Writes {
  readonly #repos: Repos
  readonly #index: IndexSource
  readonly #feed: Feed
  readonly #reanchor: Reanchor
  readonly #people: () => People
  readonly #now: () => string
  readonly #onError: (error: unknown) => void

  constructor(options: WritesOptions) {
    this.#repos = options.repos
    this.#index = options.index
    this.#feed = options.feed
    this.#reanchor = options.reanchor
    this.#people = options.people
    this.#now = options.now ?? (() => new Date().toISOString())
    this.#onError = options.onError ?? (() => {})
  }

  /** The `handleWrite` hook of Dovetail. */
  async handle(context: WriteContext<KbUser>): Promise<WriteResult> {
    try {
      return { ok: true, document: await this.#apply(context) }
    } catch (error) {
      if (error instanceof Refusal) return { ok: false, status: error.status, errors: error.errors }
      // The ids are unique in all tenants. A new record with the id of a record of another tenant
      // (which this tenant cannot see) breaks the primary key: refuse it, and do not say more.
      if (isUniqueViolation(error))
        return {
          ok: false,
          status: 409,
          errors: [apiError(409, 'Conflict', 'The id is taken.', '/data/id')],
        }
      throw error
    }
  }

  async #apply({ user, room, op }: WriteContext<KbUser>): Promise<JsonApiDocument> {
    if (!user) throw forbidden('Sign in to write.')
    const target = parseRoom(room)
    if (!target) throw invalid('/', `The room ${room} takes no writes.`)
    if (op.op === 'delete') return this.#delete(user, target, op.ref)
    const data = op.document.data
    if (!data || Array.isArray(data)) throw invalid('/data', 'A write has one record.')
    if (!isUuid(data.id)) throw invalid('/data/id', 'The id is a UUID v4, in lower case.')
    const attrs = data.attributes ?? {}
    switch (data.type) {
      case 'comment-thread':
        return this.#thread(user, target, data, attrs)
      case 'comment':
        return this.#comment(user, target, data, attrs)
      case 'document':
        return this.#note(user, target, data, attrs)
      case 'comment-event':
        return this.#event(user, target, data, attrs)
      default:
        throw invalid('/data/type', `The server takes no ${data.type} records.`)
    }
  }

  #pageOf(target: Room, type: string): string {
    if (target.kind !== 'page')
      throw invalid('/data/type', `Write a ${type} in the page: room of its page.`)
    return target.page
  }

  // ---- comment-thread ----

  async #thread(
    actor: KbUser,
    target: Room,
    data: Resource,
    attrs: JsonObject,
  ): Promise<JsonApiDocument> {
    const page = this.#pageOf(target, 'comment-thread')
    const stored = await this.#repos.thread(data.id)
    if (!stored) return this.#newThread(actor, page, data.id, attrs)
    if (stored.page !== page)
      throw invalid('/data/attributes/page', 'The thread is on another page.')
    if ('page' in attrs && attrs['page'] !== stored.page)
      throw invalid('/data/attributes/page', 'The page of a thread is fixed.')
    if ('anchor' in attrs && !sameAnchor(attrs['anchor'], stored.anchor))
      throw invalid('/data/attributes/anchor', 'The anchor of a thread is fixed.')
    let next: Thread = stored
    if ('state' in attrs) {
      const state = checkEnum<ThreadState>(attrs['state'], THREAD_STATES, '/data/attributes/state')
      if (state === 'resolved' && stored.state !== 'resolved') {
        next = { ...stored, state: 'resolved', resolvedById: actor.id, resolvedAt: this.#now() }
      } else if (state !== 'resolved' && stored.state === 'resolved') {
        // A reopen. Only the server sets `outdated`: it comes back when the anchor is lost.
        next = {
          ...stored,
          state: stored.anchorLost ? 'outdated' : 'open',
          resolvedById: null,
          resolvedAt: null,
        }
      }
    }
    const document = await threadDocument(this.#repos, next)
    if (next === stored) return document
    await this.#repos.updateThread(next)
    this.#feed.publish('kb', document)
    if (next.state === 'resolved') {
      await this.#send(
        [stored.authorId],
        actor,
        'resolved',
        { type: 'comment-thread', id: next.id },
        this.#pageAttributes(next.page),
      )
    }
    return document
  }

  async #newThread(
    actor: KbUser,
    page: string,
    id: string,
    attrs: JsonObject,
  ): Promise<JsonApiDocument> {
    const indexPage = this.#index.page(page)
    if (!indexPage) throw invalid('/data/attributes/page', `No page ${page} in the index.`)
    if (attrs['page'] !== page)
      throw invalid('/data/attributes/page', 'The page is the page of the room.')
    const anchor = checkAnchor(attrs['anchor'])
    if ('state' in attrs && attrs['state'] !== 'open')
      throw invalid('/data/attributes/state', 'A new thread is open.')
    let thread: Thread = {
      id,
      page,
      anchor,
      state: 'open',
      anchorLost: false,
      checkedHash: indexPage.sha256,
      authorId: actor.id,
      resolvedById: null,
      createdAt: this.#now(),
      resolvedAt: null,
    }
    if (anchor.pageHash !== indexPage.sha256) {
      // The client made the anchor on another version of the page: check it on this one.
      const lost = await this.#reanchor.lost(page, anchor)
      if (lost === null) thread = { ...thread, checkedHash: anchor.pageHash }
      else if (lost) thread = { ...thread, state: 'outdated', anchorLost: true }
    }
    await this.#repos.insertThread(thread)
    const document = await threadDocument(this.#repos, thread)
    this.#feed.publish('kb', document)
    return document
  }

  // ---- comment ----

  async #comment(
    actor: KbUser,
    target: Room,
    data: Resource,
    attrs: JsonObject,
  ): Promise<JsonApiDocument> {
    const page = this.#pageOf(target, 'comment')
    const threadId = relationshipId(data, 'thread', 'comment-thread')
    const stored = await this.#repos.comment(data.id)
    if (!stored) {
      if (typeof threadId !== 'string')
        throw invalid('/data/relationships/thread', 'A comment needs its thread.')
      const thread = await this.#repos.thread(threadId)
      if (!thread) throw invalid('/data/relationships/thread', 'No such thread.')
      if (thread.page !== page)
        throw invalid('/data/relationships/thread', 'The thread is on another page.')
      if ('deleted' in attrs && attrs['deleted'] !== false)
        throw invalid('/data/attributes/deleted', 'A new comment is not deleted.')
      const comment: Comment = {
        id: data.id,
        threadId,
        body: checkText(attrs['body'], '/data/attributes/body', 10_000, 'body'),
        deleted: false,
        authorId: actor.id,
        createdAt: this.#now(),
        editedAt: null,
      }
      const earlier = await this.#repos.commentsOf([threadId])
      await this.#repos.insertComment(comment)
      await this.#notifyComment(actor, thread, comment, earlier)
      return commentDocument(this.#repos, comment)
    }
    const thread = await this.#repos.thread(stored.threadId)
    if (thread?.page !== page)
      throw invalid('/data/relationships/thread', 'The comment is on another page.')
    if (threadId !== undefined && threadId !== stored.threadId)
      throw invalid('/data/relationships/thread', 'The thread of a comment is fixed.')
    if ('deleted' in attrs && typeof attrs['deleted'] !== 'boolean')
      throw invalid('/data/attributes/deleted', 'Deleted is true or false.')
    if (stored.deleted) {
      if (attrs['deleted'] === false)
        throw invalid('/data/attributes/deleted', 'A deleted comment stays deleted.')
      if ('body' in attrs && attrs['body'] !== '')
        throw invalid('/data/attributes/body', 'A deleted comment cannot change.')
      return commentDocument(this.#repos, stored)
    }
    if (attrs['deleted'] === true) return this.#softDelete(actor, stored)
    if (!('body' in attrs) || attrs['body'] === stored.body)
      return commentDocument(this.#repos, stored)
    if (stored.authorId !== actor.id) throw forbidden('Only the author can change a comment.')
    const next: Comment = {
      ...stored,
      body: checkText(attrs['body'], '/data/attributes/body', 10_000, 'body'),
      editedAt: this.#now(),
    }
    await this.#repos.updateComment(next)
    return commentDocument(this.#repos, next)
  }

  /** A delete keeps the record, with `body: ''` and `deleted: true`. Only the author can delete. */
  async #softDelete(actor: KbUser, stored: Comment): Promise<JsonApiDocument> {
    if (stored.authorId !== actor.id) throw forbidden('Only the author can delete a comment.')
    const next: Comment = { ...stored, body: '', deleted: true }
    await this.#repos.updateComment(next)
    return commentDocument(this.#repos, next)
  }

  async #delete(actor: KbUser, target: Room, ref: ResourceIdentifier): Promise<JsonApiDocument> {
    if (ref.type !== 'comment') {
      if (['comment-thread', 'document', 'comment-event'].includes(ref.type))
        throw forbidden(
          `A ${ref.type} cannot be deleted.${ref.type === 'comment-thread' ? ' Resolve it.' : ''}`,
        )
      throw invalid('/ref/type', `The server takes no ${ref.type} records.`)
    }
    const page = this.#pageOf(target, 'comment')
    const stored = await this.#repos.comment(ref.id)
    if (!stored) throw notFound(`No comment ${ref.id}.`)
    const thread = await this.#repos.thread(stored.threadId)
    if (thread?.page !== page) throw invalid('/ref/id', 'The comment is on another page.')
    if (stored.deleted) return commentDocument(this.#repos, stored)
    return this.#softDelete(actor, stored)
  }

  // ---- document ----

  #project(value: JsonValue | undefined): string {
    if (typeof value === 'string' && (value === WORKBENCH || this.#index.project(value)))
      return value
    throw invalid(
      '/data/attributes/project',
      `The project is a project slug of the index, or ${WORKBENCH}.`,
    )
  }

  #parent(value: JsonValue | undefined): string | null {
    if (value === null) return null
    if (typeof value === 'string' && this.#index.page(value)) return value
    throw invalid('/data/attributes/parent', 'The parent is a page id of the index, or null.')
  }

  async #note(
    actor: KbUser,
    target: Room,
    data: Resource,
    attrs: JsonObject,
  ): Promise<JsonApiDocument> {
    if (target.kind === 'page')
      throw invalid('/data/type', 'Write a document in its doc: room or in kb.')
    if (target.kind === 'doc' && target.id !== data.id)
      throw invalid('/data/id', 'The document is the document of the room.')
    if ('kind' in attrs && attrs['kind'] !== 'note')
      throw invalid('/data/attributes/kind', 'The kind is note.')
    const group = (value: JsonValue | undefined) => {
      if (typeof value !== 'string' || value.length > 200)
        throw invalid('/data/attributes/group', 'The group is text.')
      return value
    }
    const ownerId = relationshipId(data, 'owner', 'user')
    const stored = await this.#repos.document(data.id)
    let note: KbDocument
    if (!stored) {
      if (ownerId !== undefined && ownerId !== actor.id)
        throw invalid('/data/relationships/owner', 'The owner of a new note is its writer.')
      const now = this.#now()
      note = {
        id: data.id,
        title: checkText(attrs['title'], '/data/attributes/title', 200, 'title').trim(),
        kind: 'note',
        project: this.#project(attrs['project']),
        group: group(attrs['group'] ?? ''),
        parent: this.#parent(attrs['parent'] ?? null),
        status: checkEnum<DocumentStatus>(
          attrs['status'] ?? 'draft',
          DOCUMENT_STATUSES,
          '/data/attributes/status',
        ),
        ownerId: actor.id,
        createdAt: now,
        updatedAt: now,
        publish: { ...NO_PUBLISH },
        prRepo: null,
        prNumber: null,
        prBranch: null,
        baseHash: null,
      }
      await this.#repos.insertDocument(note)
    } else {
      note = { ...stored }
      if ('title' in attrs)
        note.title = checkText(attrs['title'], '/data/attributes/title', 200, 'title').trim()
      if ('project' in attrs) note.project = this.#project(attrs['project'])
      if ('group' in attrs) note.group = group(attrs['group'])
      if ('parent' in attrs) note.parent = this.#parent(attrs['parent'])
      if ('status' in attrs)
        note.status = checkEnum<DocumentStatus>(
          attrs['status'],
          DOCUMENT_STATUSES,
          '/data/attributes/status',
        )
      if (note.project !== stored.project && stored.publish.state !== 'none')
        throw invalid('/data/attributes/project', 'The project of a published note is fixed.')
      if (ownerId !== undefined && ownerId !== stored.ownerId) {
        if (stored.ownerId !== actor.id)
          throw forbidden('Only the owner can give the note to another user.')
        if (ownerId === null || !(await this.#repos.user(ownerId)))
          throw invalid('/data/relationships/owner', 'No such user.')
        note.ownerId = ownerId
      }
      const fields = ['title', 'project', 'group', 'parent', 'status', 'ownerId'] as const
      if (fields.every(f => note[f] === stored[f])) return noteDocument(this.#repos, stored)
      note.updatedAt = this.#now()
      await this.#repos.updateDocument(note)
    }
    const document = await noteDocument(this.#repos, note)
    this.#feed.publish(target.kind === 'kb' ? `doc:${note.id}` : 'kb', document)
    return document
  }

  // ---- comment-event ----

  async #event(
    actor: KbUser,
    target: Room,
    data: Resource,
    attrs: JsonObject,
  ): Promise<JsonApiDocument> {
    if (target.kind !== 'doc')
      throw invalid('/data/type', 'Write a comment-event in the doc: room of its note.')
    const documentId =
      typeof attrs['document'] === 'string'
        ? attrs['document']
        : relationshipId(data, 'document', 'document')
    if (documentId !== target.id)
      throw invalid('/data/attributes/document', 'The document is the note of the room.')
    const note = await this.#repos.document(target.id)
    if (!note) throw invalid('/data/attributes/document', 'No such note.')
    const event: CommentEvent = {
      id: data.id,
      documentId: note.id,
      threadId: checkName(attrs['threadId'], '/data/attributes/threadId', 'threadId'),
      commentId: checkName(attrs['commentId'], '/data/attributes/commentId', 'commentId'),
      kind: checkEnum<EventKind>(attrs['kind'], EVENT_KINDS, '/data/attributes/kind'),
      authorId: actor.id,
      createdAt: this.#now(),
    }
    const stored = await this.#repos.commentEvent(data.id)
    if (stored) {
      const same = (['documentId', 'threadId', 'commentId', 'kind'] as const).every(
        f => stored[f] === event[f],
      )
      if (!same || stored.authorId !== actor.id)
        throw invalid('/data', 'A comment-event cannot change.')
      return eventDocument(this.#repos, stored)
    }
    const earlier = await this.#repos.commentEventsOf(note.id, event.threadId)
    await this.#repos.insertCommentEvent(event)
    await this.#send(
      [note.ownerId, ...earlier.map(e => e.authorId)],
      actor,
      event.kind,
      { type: 'document', id: note.id },
      { title: note.title, threadId: event.threadId, commentId: event.commentId },
    )
    return eventDocument(this.#repos, event)
  }

  // ---- notifications ----

  #pageAttributes(pageId: string, body?: string): JsonObject {
    const attributes: JsonObject = {
      page: pageId,
      title: this.#index.page(pageId)?.title ?? pageId,
    }
    if (body !== undefined)
      attributes['excerpt'] = body.length > 140 ? `${withoutHalfAtEnd(body.slice(0, 139))}…` : body
    return attributes
  }

  /** A new thread goes to the owner of the page, a reply to the earlier authors of the thread. */
  async #notifyComment(
    actor: KbUser,
    thread: Thread,
    comment: Comment,
    earlier: Comment[],
  ): Promise<void> {
    const target = { type: 'comment-thread', id: thread.id }
    const attributes = this.#pageAttributes(thread.page, comment.body)
    if (earlier.length === 0) {
      await this.#send(await this.#pageOwners(thread.page), actor, 'commented', target, attributes)
    } else {
      await this.#send(
        earlier.map(c => c.authorId),
        actor,
        'replied',
        target,
        attributes,
      )
    }
  }

  /** The users of the owner names of a page, through `people.json`. */
  async #pageOwners(pageId: string): Promise<string[]> {
    const owner = this.#index.page(pageId)?.owner.trim()
    if (!owner) return []
    const people = this.#people()
    // An owner cell can name more than one person ("Ana Lima, Bo").
    const names = [owner, ...owner.split(/\s*(?:,|;|&|\band\b)\s*/)].filter(Boolean)
    const ids: string[] = []
    for (const login of new Set(
      names.map(n => people.get(n)).filter((l): l is string => Boolean(l)),
    )) {
      const found = await this.#repos.userByLogin(login)
      if (found) ids.push(found.id)
    }
    return ids
  }

  /**
   * Notifies each user once. Never the actor. A failed notification does not fail the write.
   * The attributes carry the actor's name and login, so the inbox can say who did it before
   * (or without) the user record.
   */
  async #send(
    userIds: string[],
    actor: KbUser,
    verb: string,
    target: ResourceIdentifier,
    attributes: JsonObject,
  ): Promise<void> {
    for (const userId of new Set(userIds)) {
      if (userId === actor.id) continue
      const named = { ...attributes, actorName: actor.name || actor.login, actorLogin: actor.login }
      const payload: NotifyPayload = { verb, actor: user(actor.id), target, attributes: named }
      try {
        await this.#feed.notify(userId, payload)
      } catch (error) {
        this.#onError(error)
      }
    }
  }
}

/** A unique violation of Postgres (23505). */
function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505'
}
