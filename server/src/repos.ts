// The SQL of the records: users, threads, comments, documents and comment events.
import type { Anchor } from './anchor.ts'
import type { Db } from './db.ts'
import type {
  Comment,
  CommentEvent,
  DocumentStatus,
  EventKind,
  KbDocument,
  KbUser,
  PublishState,
  Thread,
  ThreadState,
} from './types.ts'

type Time = Date | string

const iso = (value: Time): string => new Date(value).toISOString()
const isoOrNull = (value: Time | null): string | null => (value === null ? null : iso(value))

type UserRow = { id: string; login: string; name: string; avatar_url: string }
type ThreadRow = {
  id: string
  page: string
  anchor: Anchor
  state: ThreadState
  anchor_lost: boolean
  checked_hash: string
  author_id: string
  resolved_by_id: string | null
  created_at: Time
  resolved_at: Time | null
}
type CommentRow = {
  id: string
  thread_id: string
  body: string
  deleted: boolean
  author_id: string
  created_at: Time
  edited_at: Time | null
}
type DocumentRow = {
  id: string
  title: string
  project: string
  grp: string
  parent: string | null
  status: DocumentStatus
  owner_id: string
  created_at: Time
  updated_at: Time
  publish: PublishState
  pr_repo: string | null
  pr_number: number | null
  pr_branch: string | null
  base_hash: string | null
}

/** The fields of a note that a user can change, and their columns. */
const NOTE_COLUMNS = [
  ['title', 'title'],
  ['project', 'project'],
  ['group', 'grp'],
  ['parent', 'parent'],
  ['status', 'status'],
  ['ownerId', 'owner_id'],
] as const

export const NOTE_FIELDS = NOTE_COLUMNS.map(([field]) => field)

type EventRow = {
  id: string
  document_id: string
  thread_id: string
  comment_id: string
  kind: EventKind
  author_id: string
  created_at: Time
}

const toUser = (r: UserRow): KbUser => ({
  id: r.id,
  login: r.login,
  name: r.name,
  avatarUrl: r.avatar_url,
})

const toThread = (r: ThreadRow): Thread => ({
  id: r.id,
  page: r.page,
  anchor: r.anchor,
  state: r.state,
  anchorLost: r.anchor_lost,
  checkedHash: r.checked_hash,
  authorId: r.author_id,
  resolvedById: r.resolved_by_id,
  createdAt: iso(r.created_at),
  resolvedAt: isoOrNull(r.resolved_at),
})

const toComment = (r: CommentRow): Comment => ({
  id: r.id,
  threadId: r.thread_id,
  body: r.body,
  deleted: r.deleted,
  authorId: r.author_id,
  createdAt: iso(r.created_at),
  editedAt: isoOrNull(r.edited_at),
})

const toDocument = (r: DocumentRow): KbDocument => ({
  id: r.id,
  title: r.title,
  kind: 'note',
  project: r.project,
  group: r.grp,
  parent: r.parent,
  status: r.status,
  ownerId: r.owner_id,
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
  publish: r.publish,
  prRepo: r.pr_repo,
  prNumber: r.pr_number,
  prBranch: r.pr_branch,
  baseHash: r.base_hash,
})

const toEvent = (r: EventRow): CommentEvent => ({
  id: r.id,
  documentId: r.document_id,
  threadId: r.thread_id,
  commentId: r.comment_id,
  kind: r.kind,
  authorId: r.author_id,
  createdAt: iso(r.created_at),
})

export class Repos {
  readonly db: Db
  /** The database of the users: the shared one, also for a tenant on a team database. */
  readonly usersDb: Db

  constructor(db: Db, usersDb: Db = db) {
    this.db = db
    this.usersDb = usersDb
  }

  // ---- users ----

  async upsertUser(user: KbUser): Promise<KbUser> {
    const { rows } = await this.usersDb.query<UserRow>(
      `insert into users (id, login, name, avatar_url) values ($1, $2, $3, $4)
       on conflict (id) do update set login = excluded.login, name = excluded.name,
         avatar_url = excluded.avatar_url, updated_at = now()
       returning id, login, name, avatar_url`,
      [user.id, user.login, user.name, user.avatarUrl],
    )
    return toUser(rows[0] as UserRow)
  }

  /** Adds a user that is not there yet. A user that is there keeps the name of the sign-in. */
  async ensureUser(user: KbUser): Promise<void> {
    await this.usersDb.query(
      `insert into users (id, login, name, avatar_url) values ($1, $2, $3, $4) on conflict (id) do nothing`,
      [user.id, user.login, user.name, user.avatarUrl],
    )
  }

  async user(id: string): Promise<KbUser | null> {
    const { rows } = await this.usersDb.query<UserRow>('select * from users where id = $1', [id])
    return rows[0] ? toUser(rows[0]) : null
  }

  async users(ids: Iterable<string>): Promise<KbUser[]> {
    const list = [...new Set(ids)]
    if (list.length === 0) return []
    const { rows } = await this.usersDb.query<UserRow>(
      'select * from users where id = any($1::text[]) order by id',
      [list],
    )
    return rows.map(toUser)
  }

  /** The user with this GitHub login (any case), the newest sign-in first. */
  async userByLogin(login: string): Promise<KbUser | null> {
    const { rows } = await this.usersDb.query<UserRow>(
      'select * from users where lower(login) = lower($1) order by updated_at desc limit 1',
      [login],
    )
    return rows[0] ? toUser(rows[0]) : null
  }

  // ---- threads ----

  async thread(id: string): Promise<Thread | null> {
    const { rows } = await this.db.query<ThreadRow>('select * from threads where id = $1', [id])
    return rows[0] ? toThread(rows[0]) : null
  }

  async threads(filter: { page?: string; state?: ThreadState } = {}): Promise<Thread[]> {
    const { rows } = await this.db.query<ThreadRow>(
      `select * from threads where ($1::text is null or page = $1) and ($2::text is null or state = $2)
       order by created_at, id`,
      [filter.page ?? null, filter.state ?? null],
    )
    return rows.map(toThread)
  }

  async insertThread(t: Thread): Promise<void> {
    await this.db.query(
      `insert into threads (id, page, anchor, state, anchor_lost, checked_hash, author_id, resolved_by_id,
         created_at, resolved_at) values ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9, $10)`,
      [
        t.id,
        t.page,
        JSON.stringify(t.anchor),
        t.state,
        t.anchorLost,
        t.checkedHash,
        t.authorId,
        t.resolvedById,
        t.createdAt,
        t.resolvedAt,
      ],
    )
  }

  /** Saves the fields that can change: the state, the resolve and the anchor check. */
  async updateThread(t: Thread): Promise<void> {
    await this.db.query(
      `update threads set state = $2, anchor_lost = $3, checked_hash = $4, resolved_by_id = $5,
         resolved_at = $6 where id = $1`,
      [t.id, t.state, t.anchorLost, t.checkedHash, t.resolvedById, t.resolvedAt],
    )
  }

  /**
   * Saves the result of an anchor check, and gives the thread as it is after that, or null when
   * it is not there. It reads the state in the same statement and does not write the resolve, so
   * a resolve or a reopen at the same time stays.
   */
  async saveCheck(id: string, lost: boolean, checkedHash: string): Promise<Thread | null> {
    const { rows } = await this.db.query<ThreadRow>(
      `update threads set anchor_lost = $2, checked_hash = $3,
         state = case when state = 'resolved' then state when $2 then 'outdated' else 'open' end
       where id = $1 returning *`,
      [id, lost, checkedHash],
    )
    return rows[0] ? toThread(rows[0]) : null
  }

  // ---- comments ----

  async comment(id: string): Promise<Comment | null> {
    const { rows } = await this.db.query<CommentRow>('select * from comments where id = $1', [id])
    return rows[0] ? toComment(rows[0]) : null
  }

  /** The comments of the threads, the oldest first. */
  async commentsOf(threadIds: Iterable<string>): Promise<Comment[]> {
    const list = [...new Set(threadIds)]
    if (list.length === 0) return []
    const { rows } = await this.db.query<CommentRow>(
      'select * from comments where thread_id = any($1::text[]) order by created_at, id',
      [list],
    )
    return rows.map(toComment)
  }

  async insertComment(c: Comment): Promise<void> {
    await this.db.query(
      `insert into comments (id, thread_id, body, deleted, author_id, created_at, edited_at)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [c.id, c.threadId, c.body, c.deleted, c.authorId, c.createdAt, c.editedAt],
    )
  }

  /**
   * Saves the text and the delete of a comment. False when the comment is deleted now and the
   * change does not delete it (a deleted comment stays deleted), or when it is not there.
   */
  async updateComment(c: Comment): Promise<boolean> {
    const { rows } = await this.db.query(
      `update comments set body = $2, deleted = $3, edited_at = $4
       where id = $1 and (not deleted or $3) returning id`,
      [c.id, c.body, c.deleted, c.editedAt],
    )
    return rows.length > 0
  }

  // ---- documents ----

  async document(id: string): Promise<KbDocument | null> {
    const { rows } = await this.db.query<DocumentRow>('select * from documents where id = $1', [id])
    return rows[0] ? toDocument(rows[0]) : null
  }

  /** The documents, the last changed first. */
  async documents(filter: { publishState?: PublishState['state'] } = {}): Promise<KbDocument[]> {
    const { rows } = await this.db.query<DocumentRow>(
      `select * from documents where ($1::text is null or publish->>'state' = $1)
       order by updated_at desc, id`,
      [filter.publishState ?? null],
    )
    return rows.map(toDocument)
  }

  async insertDocument(d: KbDocument): Promise<void> {
    await this.db.query(
      `insert into documents (id, title, kind, project, grp, parent, status, owner_id, created_at, updated_at,
         publish, pr_repo, pr_number, pr_branch, base_hash)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, $14, $15)`,
      [
        d.id,
        d.title,
        d.kind,
        d.project,
        d.group,
        d.parent,
        d.status,
        d.ownerId,
        d.createdAt,
        d.updatedAt,
        JSON.stringify(d.publish),
        d.prRepo,
        d.prNumber,
        d.prBranch,
        d.baseHash,
      ],
    )
  }

  /**
   * Saves the fields of a note that differ from `before`, the note as the server read it. So a
   * change of another field and a publish at the same time stay. Gives the note as it is after
   * that, or null when it is not there.
   */
  async updateDocument(d: KbDocument, before: KbDocument): Promise<KbDocument | null> {
    const changed = NOTE_COLUMNS.filter(([field]) => d[field] !== before[field])
    const sets = changed.map(([, column], i) => `, ${column} = $${i + 3}`).join('')
    const { rows } = await this.db.query<DocumentRow>(
      `update documents set updated_at = $2${sets} where id = $1 returning *`,
      [d.id, d.updatedAt, ...changed.map(([field]) => d[field])],
    )
    return rows[0] ? toDocument(rows[0]) : null
  }

  /** Saves the publish state and the pull request only, so a change of the note at the same time stays. */
  async updatePublish(
    id: string,
    fields: Pick<KbDocument, 'publish' | 'prRepo' | 'prNumber' | 'prBranch' | 'baseHash'>,
  ): Promise<void> {
    await this.db.query(
      `update documents set publish = $2::jsonb, pr_repo = $3, pr_number = $4, pr_branch = $5, base_hash = $6
       where id = $1`,
      [
        id,
        JSON.stringify(fields.publish),
        fields.prRepo,
        fields.prNumber,
        fields.prBranch,
        fields.baseHash,
      ],
    )
  }

  /**
   * Sets the end state of the pull request of a note. `read` is the note as the server read it
   * before it asked GitHub. False when the note is not `open` any more, or when it has another
   * pull request or another page than `read` (a new publish), so that publish keeps its state.
   */
  async settlePull(
    read: KbDocument,
    publish: PublishState,
    baseHash: string | null,
  ): Promise<boolean> {
    const { rows } = await this.db.query(
      `update documents set publish = $2::jsonb, base_hash = $3
       where id = $1 and publish->>'state' = 'open' and pr_number = $4
         and publish->>'hash' is not distinct from $5 returning id`,
      [read.id, JSON.stringify(publish), baseHash, read.prNumber, read.publish.hash],
    )
    return rows.length > 0
  }

  /**
   * Sets the publish state to `pending`, and gives the note as it is then. Null when another
   * publish of the note is in progress.
   */
  async claimPublish(id: string): Promise<KbDocument | null> {
    const { rows } = await this.db.query<DocumentRow>(
      `update documents set publish = publish || '{"state": "pending", "error": null}'::jsonb
       where id = $1 and publish->>'state' <> 'pending' returning *`,
      [id],
    )
    return rows[0] ? toDocument(rows[0]) : null
  }

  // ---- comment events ----

  async commentEvent(id: string): Promise<CommentEvent | null> {
    const { rows } = await this.db.query<EventRow>('select * from comment_events where id = $1', [
      id,
    ])
    return rows[0] ? toEvent(rows[0]) : null
  }

  /** The events of one thread of a note, the oldest first. */
  async commentEventsOf(documentId: string, threadId: string): Promise<CommentEvent[]> {
    const { rows } = await this.db.query<EventRow>(
      'select * from comment_events where document_id = $1 and thread_id = $2 order by created_at, id',
      [documentId, threadId],
    )
    return rows.map(toEvent)
  }

  async insertCommentEvent(e: CommentEvent): Promise<void> {
    await this.db.query(
      `insert into comment_events (id, document_id, thread_id, comment_id, kind, author_id, created_at)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [e.id, e.documentId, e.threadId, e.commentId, e.kind, e.authorId, e.createdAt],
    )
  }
}
