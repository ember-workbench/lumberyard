// The comment threads of the pages (CONTRACT.md, "comment-thread" and "comment"): the reads of
// the store, and the writes. Each write is optimistic: Dovetail applies it to the store at once
// and puts it in its queue (IndexedDB), so it works offline and goes out when online.
import Service, { service } from '@ember/service'
import type { DovetailService } from '@dovetail-ts/ember'
import type { JsonApiDocument } from '@dovetail-ts/protocol'
import type { Anchor } from 'kb/lib/anchor'
import { ThreadState } from 'kb/lib/enums'
import { orgApi } from 'kb/lib/org'
import {
  commentOp,
  commentsOf,
  createThreadOp,
  pageRoom,
  threadStateOp,
  uuid,
  withLinkage,
} from 'kb/lib/records'
import type { Comment, CommentThread, StoreService } from 'kb/lib/records'
import type ApiService from './api.ts'
import type SessionService from './session.ts'

export default class CommentsService extends Service {
  @service declare api: ApiService
  @service declare dovetail: DovetailService
  @service declare store: StoreService
  @service declare session: SessionService

  /** Each thread of the store. */
  get allThreads(): CommentThread[] {
    return [...this.store.peekAll<CommentThread>('comment-thread')]
  }

  /** Each comment of the store. */
  get allComments(): Comment[] {
    return [...this.store.peekAll<Comment>('comment')]
  }

  /**
   * The open threads of the pages of the team, in the store: the home page and the Comments link. The
   * store gets them from `loadOpen`, and the `kb` room keeps them live. The room sends the
   * threads and not their comments, so the count does not look at the comments, as the list of
   * the Comments screen does not.
   */
  get openThreads(): CommentThread[] {
    return this.allThreads.filter(t => t.page && (t.state ?? ThreadState.Open) === ThreadState.Open)
  }

  get openCount(): number {
    return this.openThreads.length
  }

  #openLoad: Promise<void> | null = null

  /** Loads the open threads of the team one time. A failed load gives no count, and can go again. */
  loadOpen(): Promise<void> {
    this.#openLoad ??= this.api
      .json<JsonApiDocument>(orgApi('/threads?state=open'))
      .then(document => this.receive(document))
      .catch(() => {
        this.#openLoad = null
      })
    return this.#openLoad
  }

  /** Puts a document of threads, comments and users into the store, through the ledger. */
  receive(document: JsonApiDocument): void {
    const ledger = this.dovetail.sync?.ledger
    if (ledger) ledger.receive({ op: 'upsert', document })
    else this.store.push(withLinkage(document) as Parameters<StoreService['push']>[0])
  }

  /** The threads of a page that have a comment (a thread with no comment is not shown). */
  threadsOf(pageId: string): CommentThread[] {
    const comments = this.allComments
    const withComment = new Set(comments.map(c => c.thread?.id))
    return this.allThreads.filter(t => t.page === pageId && withComment.has(t.id))
  }

  /** The comments of a thread, the oldest first. */
  commentsOf(threadId: string): Comment[] {
    return commentsOf(this.allComments, threadId)
  }

  thread(id: string): CommentThread | null {
    return this.store.peekRecord<CommentThread>({ type: 'comment-thread', id })
  }

  comment(id: string): Comment | null {
    return this.store.peekRecord<Comment>({ type: 'comment', id })
  }

  /** True when the signed-in user wrote the comment. */
  isMine(comment: Comment): boolean {
    const me = this.session.user
    return me !== null && comment.author?.id === me.id
  }

  #me() {
    const me = this.session.user
    if (!me) throw new Error('Sign in to comment.')
    return me
  }

  /** Starts a thread: the thread, then its first comment (two writes). Gives the thread id. */
  async createThread(pageId: string, anchor: Anchor, body: string): Promise<string> {
    const me = this.#me()
    const id = uuid()
    const room = pageRoom(pageId)
    await this.dovetail.write(room, createThreadOp(id, pageId, anchor, me))
    await this.dovetail.write(room, commentOp(uuid(), id, body.trim(), me))
    return id
  }

  /** Adds a comment to a thread. Gives the comment id. */
  async reply(threadId: string, body: string): Promise<string> {
    const me = this.#me()
    const thread = this.thread(threadId)
    if (!thread) throw new Error('The thread is not loaded.')
    const id = uuid()
    await this.dovetail.write(pageRoom(thread.page), commentOp(id, threadId, body.trim(), me))
    return id
  }

  /** Changes the body of an own comment. */
  async edit(commentId: string, body: string): Promise<void> {
    const me = this.#me()
    const comment = this.comment(commentId)
    const thread = comment?.thread
    if (!comment || !thread || !this.isMine(comment)) return
    await this.dovetail.write(
      pageRoom(thread.page),
      commentOp(commentId, thread.id, body.trim(), me),
    )
  }

  /** Deletes an own comment: the record stays, with no body and `deleted: true`. */
  async remove(commentId: string): Promise<void> {
    const me = this.#me()
    const comment = this.comment(commentId)
    const thread = comment?.thread
    if (!comment || !thread || !this.isMine(comment)) return
    await this.dovetail.write(pageRoom(thread.page), commentOp(commentId, thread.id, '', me, true))
  }

  async resolveThread(threadId: string): Promise<void> {
    await this.#setState(threadId, 'resolved')
  }

  async reopenThread(threadId: string): Promise<void> {
    await this.#setState(threadId, 'open')
  }

  async #setState(threadId: string, state: 'open' | 'resolved'): Promise<void> {
    this.#me()
    const thread = this.thread(threadId)
    if (!thread) return
    await this.dovetail.write(pageRoom(thread.page), threadStateOp(thread, state))
  }
}

declare module '@ember/service' {
  interface Registry {
    comments: CommentsService
  }
}
