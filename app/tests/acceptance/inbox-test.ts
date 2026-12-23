// The notifications: the inbox button with the unread count, the inbox, and the toasts.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { ToastBridgeHarness } from '@dovetail-ts/test-support'
import { eventually, setupKb } from '../helpers/kb.ts'
import { WorkspaceSidebarHarness, InboxPopoverHarness } from '../harnesses/app.ts'
import { PageViewHarness } from '../harnesses/page.ts'
import { ANA, BEN, CODEGEN, ONE_CONTRACT } from '../../fake/fixtures.ts'

const Bar = WorkspaceSidebarHarness
const flags = (more: Record<string, boolean> = {}) => ({ ...more })

module('Acceptance | inbox', function (hooks) {
  setupApplicationTest(hooks)
  const kb = setupKb(hooks, { flags: flags() })

  test('a thread on a page of the user comes to the inbox, with a toast', async function (assert) {
    const ben = await kb.client(BEN)
    // Ana owns the page (its owner is "Ana Lima" in the index).
    await visit(`/ember-workbench/p/${ONE_CONTRACT}`)
    const view = new PageViewHarness(ember())
    await view.isReady.should.equal(true)
    const header = new Bar(ember())
    await header.inboxButton.unread.should.equal('0')

    await ben.startThread(
      ONE_CONTRACT,
      {
        section: 'decision',
        exact: 'We keep one contract in the repo.',
        prefix: 'Decision ',
        suffix: ' The client and the server gener',
        pageHash: `sha-${ONE_CONTRACT}-1`,
      },
      'Which repo?',
    )
    await header.inboxButton.unread.should.equal('1')
    const text = 'Ben Okafor commented on One contract for the client and the server'
    const toasts = await eventually(
      () => new ToastBridgeHarness(ember()).toasts(),
      list => list.some(toast => toast.includes(text)),
    )
    assert.true(
      toasts.some(toast => toast.includes(text)),
      'a toast tells it',
    )

    await header.openInbox()
    const inbox = new InboxPopoverHarness(ember()).inbox
    await inbox.notifications.should.deep.equal([text])
    await inbox.markAllRead()
    await header.inboxButton.unread.should.equal('0')
    const unread = await eventually(
      () => kb.backend.live.server.notifications.unreadCount(ANA.id),
      n => n === 0,
    )
    assert.strictEqual(unread, 0, 'the server has it read')
  })

  test('a reply to a comment of the user comes to the inbox', async function () {
    const ben = await kb.client(BEN)
    const thread = kb.backend.seedThread({
      page: CODEGEN,
      anchor: { section: 'goals', exact: 'One contract for each record' },
      author: ANA,
      comments: [{ author: ANA, body: 'Is this one or two?' }],
    })
    await visit(`/ember-workbench/p/${CODEGEN}`)
    const header = new Bar(ember())
    await header.inboxButton.unread.should.equal('0')
    await ben.reply(CODEGEN, thread, 'One.')
    await header.inboxButton.unread.should.equal('1')
    await header.openInbox()
    const inbox = new InboxPopoverHarness(ember()).inbox
    await inbox.notifications.should.deep.equal(['Ben Okafor replied on Codegen from one contract'])
    await inbox.markRead(0)
    await header.inboxButton.unread.should.equal('0')
  })

  test('a signed-out user has no inbox', async function () {
    kb.backend.me = null
    await visit('/ember-workbench')
    const header = new Bar(ember())
    await header.hasInbox.should.equal(false)
  })
})
