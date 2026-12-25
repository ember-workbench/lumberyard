// The records and their ops (lib/records.ts): the stubs for the links of a record.
import { module, test } from 'qunit'
import type { JsonApiDocument, StoreOp } from '@dovetail-ts/protocol'
import { skipTypes, withLinkage } from 'kb/lib/records'

const ref = (type: string, id: string) => ({ type, id })

module('Unit | records', function () {
  test('withLinkage adds one stub for each record that a document names and does not have', function (assert) {
    const comment = {
      ...ref('comment', 'c1'),
      relationships: {
        thread: { data: ref('comment-thread', 't1') },
        author: { data: ref('user', 'gh:1') },
        readers: { data: [ref('user', 'gh:1'), ref('user', 'gh:2')] },
        parent: { data: null },
      },
    }
    const ana = { ...ref('user', 'gh:1'), attributes: { login: 'ana' } }
    assert.deepEqual(withLinkage({ data: comment, included: [ana] } as JsonApiDocument), {
      data: comment,
      included: [ana, ref('comment-thread', 't1'), ref('user', 'gh:2')],
    } as JsonApiDocument)
    assert.deepEqual(
      withLinkage({ data: [comment, comment] } as JsonApiDocument).included,
      [ref('comment-thread', 't1'), ref('user', 'gh:1'), ref('user', 'gh:2')],
      'a list, with no included',
    )
  })

  test('withLinkage gives the same document when it has no link', function (assert) {
    for (const document of [
      { data: ref('user', 'gh:1') },
      { data: null },
      { data: [] },
    ] as JsonApiDocument[])
      assert.strictEqual(withLinkage(document), document)
  })

  test('skipTypes keeps the records of the types from the sink', function (assert) {
    const applied: StoreOp[] = []
    const sink = skipTypes({ apply: op => applied.push(op) }, ['notification'])
    const upsert = (data: unknown) => ({ op: 'upsert', document: { data } }) as StoreOp
    const drop = (type: string) => ({ op: 'delete', ref: ref(type, '1') }) as StoreOp
    const kept = [
      upsert(ref('user', '1')),
      upsert([ref('notification', '1'), ref('user', '1')]),
      upsert([]),
      upsert(null),
      drop('user'),
    ]
    const skipped = [
      upsert(ref('notification', '1')),
      upsert([ref('notification', '1')]),
      drop('notification'),
    ]
    for (const op of [...kept, ...skipped]) sink.apply(op)
    assert.deepEqual(applied, kept)
  })
})
