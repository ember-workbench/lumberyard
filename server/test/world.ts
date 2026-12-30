// The domain objects of the server on a test database, with a recording feed.
import { randomUUID } from 'node:crypto'
import { cp, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { JsonObject, Relationship, StoreOp } from '@dovetail-ts/protocol'
import type { WriteResult } from '@dovetail-ts/server'
import type { Anchor } from '../src/anchor.ts'
import { tenantDb } from '../src/db.ts'
import type { Db } from '../src/db.ts'
import { RecordingFeed } from '../src/feed.ts'
import { IndexSource } from '../src/index-source.ts'
import { loadPeople } from '../src/people.ts'
import type { People } from '../src/people.ts'
import { Reanchor } from '../src/reanchor.ts'
import { Repos } from '../src/repos.ts'
import { CONFIGURED_TENANT } from '../src/tenant-hub.ts'
import type { KbUser } from '../src/types.ts'
import { Writes } from '../src/writes.ts'
import { stepClock } from './helpers.ts'

export const FIXTURES = new URL('./fixtures/', import.meta.url).pathname
export const PRD = 'millwork/prd/2026-11-20-codegen'
export const ADR = 'millwork/adr/0001-one-contract'
export const PRD_HASH = '80faf6e8745179dc21ed02afc2bd6a374909dbef5a228d5fc7078a6754cc62d0'

export const ANA: KbUser = {
  id: 'gh:101',
  login: 'ana',
  name: 'Ana Lima',
  avatarUrl: 'https://avatars.example/ana',
}
export const BO: KbUser = { id: 'gh:102', login: 'bo', name: 'Bo Lund', avatarUrl: '' }
export const CY: KbUser = { id: 'gh:103', login: 'cy', name: 'Cy Diaz', avatarUrl: '' }

/** A copy of the fixtures in a new folder, so a test can change a page. */
export async function fixtureCopy(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'kb-fixtures-'))
  await cp(FIXTURES, dir, { recursive: true })
  return dir
}

export interface World {
  db: Db
  repos: Repos
  index: IndexSource
  feed: RecordingFeed
  reanchor: Reanchor
  writes: Writes
  people: People
  errors: unknown[]
  write(user: KbUser | null, room: string, op: StoreOp): Promise<WriteResult>
}

/** Empties the tables, loads the index of `dir`, and adds Ana, Bo and Cy. */
export async function world(db: Db, dir = FIXTURES): Promise<World> {
  // Each other tenant goes, with its data: a test starts with the configured tenant only.
  await db.query('delete from tenants where id <> $1', [CONFIGURED_TENANT])
  for (const table of [
    'webhook_deliveries',
    'memberships',
    'notifications',
    'doc_updates',
    'comment_events',
    'documents',
    'comments',
    'threads',
    'inlay_storage_blobs',
    'inlay_storage_entries',
    'users',
  ])
    await db.query(`delete from ${table}`)
  const repos = new Repos(tenantDb(db, CONFIGURED_TENANT))
  for (const user of [ANA, BO, CY]) await repos.upsertUser(user)
  const index = new IndexSource({ location: join(dir, 'index.json') })
  await index.load()
  const people = await loadPeople(join(dir, 'people.json'))
  const feed = new RecordingFeed()
  const errors: unknown[] = []
  const onError = (error: unknown) => void errors.push(error)
  const reanchor = new Reanchor({ repos, index, feed, onError })
  const writes = new Writes({
    repos,
    index,
    feed,
    reanchor,
    people: () => people,
    now: stepClock(),
    onError,
  })
  return {
    db,
    repos,
    index,
    feed,
    reanchor,
    writes,
    people,
    errors,
    write: (user, room, op) => writes.handle({ user, session: 's-1', id: randomUUID(), room, op }),
  }
}

export const anchorOf = (
  exact: string,
  section: string | null = 'summary',
  pageHash = PRD_HASH,
): Anchor => ({
  section,
  exact,
  prefix: '',
  suffix: '',
  pageHash,
})

export function upsert(
  type: string,
  id: string,
  attributes: JsonObject,
  relationships?: Record<string, Relationship>,
): StoreOp {
  return {
    op: 'upsert',
    document: { data: { type, id, attributes, ...(relationships ? { relationships } : {}) } },
  }
}

export const threadOp = (
  id: string,
  attributes: JsonObject,
  relationships?: Record<string, Relationship>,
) => upsert('comment-thread', id, attributes, relationships)

export const commentOp = (id: string, threadId: string | null, attributes: JsonObject) =>
  upsert(
    'comment',
    id,
    attributes,
    threadId === null ? undefined : { thread: { data: { type: 'comment-thread', id: threadId } } },
  )

export const newThread = (
  anchor: Anchor = anchorOf('This PRD makes one contract the source of the three.'),
) => ({
  page: PRD,
  anchor: { ...anchor },
})

/** The data of an ack, as one resource. Throws on a reject. */
export function okData(result: WriteResult) {
  if (!result.ok) throw new Error(`rejected ${result.status}: ${JSON.stringify(result.errors)}`)
  const data = result.document?.data
  if (!data || Array.isArray(data)) throw new Error('no resource in the ack')
  return data
}

/** The status and the first error pointer of a reject. Throws on an ack. */
export function rejected(result: WriteResult): {
  status: number
  pointer: string | undefined
  detail: string | undefined
} {
  if (result.ok) throw new Error(`acked: ${JSON.stringify(result.document)}`)
  return {
    status: result.status,
    pointer: result.errors[0]?.source?.pointer,
    detail: result.errors[0]?.detail,
  }
}
