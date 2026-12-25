// The Standard Schema validators of the forms (Formwright `@validator`).
//
// The note form uses the validator that Millwork codegen made from the contract
// (`validators.Document`: the title is 1 to 200 characters, the kind and the status are values of
// their enums). The comment rule "1 to 10000 characters" has a minimum that the contract cannot
// say for the attribute (a deleted comment has an empty body), so the composer has its own.
import type { StandardSchemaV1 } from '@standard-schema/spec'
import { validators } from 'kb/generated/validators'

/** The longest comment (CONTRACT.md, "comment"). */
export const MAX_COMMENT = 10000

type Issue = StandardSchemaV1.Issue
type Check<T> = (value: T) => Issue[]

/** A Standard Schema from a check of an object. */
function schema<T extends object>(check: Check<T>): StandardSchemaV1<T> {
  return {
    '~standard': {
      version: 1,
      vendor: 'kb',
      validate(value: unknown) {
        const issues = check(value as T)
        return issues.length ? { issues } : { value: value as T }
      },
    },
  }
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')

/** The comment composer and the edit form: `{ body }`, 1 to 10000 characters. */
export const commentValidator = schema<{ body: string }>(model => {
  const body = text(model.body).trim()
  if (!body) return [{ message: 'Write a comment.', path: ['body'] }]
  // The server counts code points too: an emoji is one character.
  if ([...body].length > MAX_COMMENT)
    return [{ message: `A comment has at most ${MAX_COMMENT} characters.`, path: ['body'] }]
  return []
})

/** The dev sign-in: a GitHub login. */
export const loginValidator = schema<{ login: string }>(model =>
  /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(text(model.login).trim())
    ? []
    : [{ message: 'Give a GitHub login.', path: ['login'] }],
)

/** What the note form says for an issue of the generated validator, by the field. */
const NOTE_MESSAGES: Record<string, string> = {
  title: 'Give the note a title, of 1 to 200 characters.',
  project: 'Pick a project.',
  status: 'Pick a status.',
}

type NoteInput = StandardSchemaV1.InferInput<typeof validators.Document>
type NoteResult = StandardSchemaV1.Result<StandardSchemaV1.InferOutput<typeof validators.Document>>

/** The issues of the generated validator, with a message for people (`[millwork] title: …`). */
function readable(result: NoteResult): NoteResult {
  if (!result.issues) return result
  return {
    issues: result.issues.map(issue => {
      const first = issue.path?.[0]
      const field = typeof first === 'object' && first !== null ? first.key : first
      const message = typeof field === 'string' ? NOTE_MESSAGES[field] : undefined
      return message ? { ...issue, message } : issue
    }),
  }
}

/**
 * The note form: the validator that Millwork made from the contract (`validators.Document`), with
 * the messages of the app.
 */
export const noteValidator: StandardSchemaV1<
  NoteInput,
  StandardSchemaV1.InferOutput<typeof validators.Document>
> = {
  '~standard': {
    version: 1,
    vendor: 'kb',
    validate(value: unknown) {
      const result = validators.Document['~standard'].validate(value)
      return result instanceof Promise ? result.then(readable) : readable(result)
    },
  },
}
