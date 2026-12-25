// The validators of the forms (lib/validators.ts): the comment, the dev sign-in and the note.
import { module, test } from 'qunit'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import { MAX_COMMENT, commentValidator } from 'kb/lib/validators'

/** The messages of a check, and [] for a good value. */
async function messages<T>(schema: StandardSchemaV1<T>, value: unknown): Promise<string[]> {
  const result = await schema['~standard'].validate(value)
  return (result.issues ?? []).map(issue => issue.message)
}

module('Unit | validators', function () {
  test('a comment has 1 to 10000 characters', async function (assert) {
    assert.deepEqual(await messages(commentValidator, { body: '  ' }), ['Write a comment.'])
    assert.deepEqual(await messages(commentValidator, { body: 'a'.repeat(MAX_COMMENT) }), [])
    assert.deepEqual(await messages(commentValidator, { body: 'a'.repeat(MAX_COMMENT + 1) }), [
      'A comment has at most 10000 characters.',
    ])
  })

  test('an emoji is one character of a comment, as for the server', async function (assert) {
    assert.deepEqual(await messages(commentValidator, { body: '🎉'.repeat(MAX_COMMENT) }), [])
    assert.deepEqual(await messages(commentValidator, { body: '🎉'.repeat(MAX_COMMENT + 1) }), [
      'A comment has at most 10000 characters.',
    ])
  })
})
