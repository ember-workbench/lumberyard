// The records of the fake server (fake/backend.ts): how it reads their parts, and what a write of a
// user may have. Each check gives the reason why the server refuses the write, or null.
import type { JsonObject, JsonValue, Resource } from '@dovetail-ts/protocol'
import { CONTEXT, MAX_EXACT } from 'kb/lib/anchor'

const MAX_BODY = 10000
const MAX_TITLE = 200
const STATUSES = ['draft', 'in-review', 'current', 'superseded']
const THREAD_STATES = ['open', 'resolved', 'outdated']

export const attrs = (resource: Resource | undefined): JsonObject => resource?.attributes ?? {}

export function relId(resource: Resource | undefined, name: string): string | null {
  const data = resource?.relationships?.[name]?.data
  return data && !Array.isArray(data) ? data.id : null
}

export const userRef = (id: string) => ({ data: { type: 'user', id } })

/** The count of characters, as the server counts them: an emoji is one. */
export const characters = (text: string): number => [...text].length

/** True for the body of a comment: a text of 1 to 10000 characters. */
export const isBody = (body: JsonValue | undefined): body is string =>
  typeof body === 'string' && body.trim() !== '' && characters(body) <= MAX_BODY

export const isThreadState = (state: JsonValue | undefined): state is string =>
  typeof state === 'string' && THREAD_STATES.includes(state)

/** What is wrong in the title or the status of a note. */
export function noteProblem({ title, status }: JsonObject): string | null {
  if (typeof title !== 'string' || !title.trim() || characters(title) > MAX_TITLE)
    return 'A title has 1 to 200 characters.'
  if (typeof status !== 'string' || !STATUSES.includes(status)) return 'The status is not known.'
  return null
}

const text = <T>(value: JsonValue | undefined, none: T): string | T =>
  typeof value === 'string' ? value : none

/** The attributes of a note that its writer sets. */
export const noteAttributes = (fields: JsonObject): JsonObject => ({
  title: text(fields['title'], ''),
  kind: 'note',
  project: text(fields['project'], 'workbench'),
  group: text(fields['group'], ''),
  parent: text(fields['parent'], null),
  status: text(fields['status'], ''),
})

/** The kinds of a comment event. */
export const isEventKind = (kind: JsonValue | undefined): kind is string =>
  kind === 'commented' || kind === 'replied' || kind === 'resolved'

const isObject = (value: JsonValue | undefined): value is JsonObject =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const isSection = (section: JsonValue | undefined): boolean =>
  section === null || (typeof section === 'string' && section !== '' && section.length <= 256)

const isExact = (exact: JsonValue | undefined): boolean =>
  typeof exact === 'string' && exact !== '' && exact.length <= MAX_EXACT

const isContext = (part: JsonValue | undefined): boolean =>
  typeof part === 'string' && part.length <= CONTEXT

/** What is wrong in the anchor of a new thread (server/src/writes.ts, `checkAnchor`). */
export function anchorProblem(anchor: JsonValue | undefined): string | null {
  if (!isObject(anchor)) return 'A thread needs its anchor.'
  const { section, exact, prefix, suffix, pageHash } = anchor
  if (!isSection(section)) return 'The section is the id of a section of the page, or null.'
  if (!isExact(exact)) return `The exact text has 1 to ${MAX_EXACT} characters.`
  if (!isContext(prefix) || !isContext(suffix))
    return `The prefix and the suffix have at most ${CONTEXT} characters.`
  if (typeof pageHash !== 'string' || pageHash.length > 128)
    return 'The pageHash is the sha256 of the page.'
  return null
}
