import { module, test } from 'qunit'
import type { NotificationItem } from '@dovetail-ts/notifications'
import type { Store } from '@warp-drive/core'
import { describeNotification, notificationUrl } from 'kb/lib/notifications'

// A store with only the records that a test gives it.
function storeWith(records: Record<string, object> = {}): Store {
  return {
    peekRecord: ({ type, id }: { type: string; id: string }) => records[`${type}:${id}`] ?? null,
  } as unknown as Store
}

function item(
  verb: string,
  target: { type: string; id: string },
  attributes: Record<string, unknown>,
): NotificationItem {
  return {
    verb,
    actor: { type: 'user', id: 'gh:101' },
    target,
    resource: { attributes },
  } as unknown as NotificationItem
}

const kb = { pageTitle: (id: string) => `Title of ${id}` }

module('Unit | notifications', function () {
  test('the actor name comes from the notification when the store has no user record', function (assert) {
    const reply = item(
      'replied',
      { type: 'document', id: 'n1' },
      { title: 'Release plan', actorName: 'Ana Lima', actorLogin: 'ana' },
    )
    assert.strictEqual(
      describeNotification(reply, storeWith(), kb),
      'Ana Lima replied on Release plan',
    )
  })

  test('the user record wins over the name in the notification', function (assert) {
    const store = storeWith({ 'user:gh:101': { name: 'Ana L.', login: 'ana' } })
    const reply = item(
      'replied',
      { type: 'document', id: 'n1' },
      { title: 'Release plan', actorName: 'Ana Lima' },
    )
    assert.strictEqual(describeNotification(reply, store, kb), 'Ana L. replied on Release plan')
  })

  test('with no name anywhere, it uses the login, then Someone', function (assert) {
    const byLogin = item(
      'commented',
      { type: 'comment-thread', id: 't1' },
      { page: 'millwork/prd-1', actorLogin: 'ana' },
    )
    assert.strictEqual(
      describeNotification(byLogin, storeWith(), kb),
      'ana commented on Title of millwork/prd-1',
    )
    const nobody = item('resolved', { type: 'comment-thread', id: 't1' }, { title: 'Codegen' })
    assert.strictEqual(
      describeNotification(nobody, storeWith(), kb),
      'Someone resolved a thread on Codegen',
    )
  })

  test('with no title, the text names the note or the page of the store', function (assert) {
    const store = storeWith({
      'user:gh:101': { name: '', login: 'ana' },
      'document:n1': { title: 'Release plan' },
      'comment-thread:t1': { page: 'millwork/prd-1' },
    })
    const say = (verb: string, type: string, id: string) =>
      describeNotification(item(verb, { type, id }, { title: 7 }), store, kb)
    assert.strictEqual(say('replied', 'document', 'n1'), 'ana replied on Release plan')
    assert.strictEqual(say('replied', 'document', 'n2'), 'ana replied on a note')
    assert.strictEqual(
      say('commented', 'comment-thread', 't1'),
      'ana commented on Title of millwork/prd-1',
    )
    assert.strictEqual(say('commented', 'comment-thread', 't2'), 'ana commented on a page')
    assert.strictEqual(say('pinned', 'board', 'b1'), 'ana pinned board b1')
  })

  test('the URL of a thread opens its page at the thread, and of a note opens the note', function (assert) {
    const thread = item(
      'commented',
      { type: 'comment-thread', id: 't 1' },
      { page: 'millwork/prd-1' },
    )
    assert.strictEqual(
      notificationUrl(thread, storeWith(), 'ember-workbench'),
      '/ember-workbench/p/millwork/prd-1?thread=t%201',
    )
    const note = item('replied', { type: 'document', id: 'n1' }, {})
    assert.strictEqual(
      notificationUrl(note, storeWith(), 'ember-workbench'),
      '/ember-workbench/notes/n1',
    )
  })

  test('the URL of a notification goes to the team that the server names', function (assert) {
    const note = item('replied', { type: 'document', id: 'n1' }, { org: 'acme-labs' })
    assert.strictEqual(notificationUrl(note, storeWith(), 'ember-workbench'), '/acme-labs/notes/n1')
  })
})
