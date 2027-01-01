// Comment threads on a page: select, add, highlight, live updates from another user, edit and
// delete of own comments, resolve and reopen, the offline queue, outdated threads, presence.
import { module, test } from 'qunit'
import { pageRoom } from 'kb/lib/records'
import { setupApplicationTest } from 'ember-qunit'
import { currentURL, visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { eventually, setupKb } from '../helpers/kb.ts'
import { clickInPage, painted, pixelsUnderTheView, selectInPage } from '../helpers/frame.ts'
import type CommentsService from 'kb/services/comments'
import { WorkspaceSidebarHarness } from '../harnesses/app.ts'
import { PageViewHarness } from '../harnesses/page.ts'
import { ANA, BEN, CODEGEN, PAGE_TEXT } from '../../fake/fixtures.ts'
import { waitFor } from '../../fake/client.ts'

const ROOM = pageRoom(CODEGEN)

module('Acceptance | comments', function (hooks) {
  setupApplicationTest(hooks)
  const kb = setupKb(hooks)

  async function openPage(query = '') {
    await visit(`/ember-workbench/p/${CODEGEN}${query}`)
    const view = new PageViewHarness(ember())
    await view.isReady.should.equal(true)
    return view
  }

  test('a selection gets a comment: a thread in the margin, and a highlight in the page', async function (assert) {
    const view = await openPage()
    const margin = view.margin
    await margin.openCount.should.equal('0 open')
    await selectInPage('the same contract', { section: 'summary' })
    await view.canAddComment.should.equal(true)
    await view.addComment()
    await margin.hasDraft.should.equal(true)
    assert.deepEqual(await painted('kb-draft'), ['the same contract'], 'the draft text is marked')
    await margin.comment('Which contract is it?')

    await margin.quotes.should.deep.equal(['the same contract'])
    await margin.sections.should.deep.equal(['Summary'])
    await margin.thread(0).comments.should.deep.equal(['Which contract is it?'])
    await margin.thread(0).authors.should.deep.equal(['Ana Lima'])
    await margin.thread(0).isFocused.should.equal(true)
    await margin.openCount.should.equal('1 open')
    assert.deepEqual(
      await eventually(
        () => painted('kb-thread-active'),
        v => v.length === 1,
      ),
      ['the same contract'],
      'the thread in focus is painted',
    )

    // The server has the thread and its comment, with the anchor of the contract.
    const [thread] = await eventually(
      () => kb.backend.all('comment-thread'),
      v => v.length === 1,
    )
    assert.deepEqual(thread?.attributes?.['anchor'], {
      section: 'summary',
      exact: 'the same contract',
      prefix: ' The client and the server read ',
      suffix: ', so they agree on each record.',
      pageHash: `sha-${CODEGEN}-1`,
    })
    assert.strictEqual(
      thread?.relationships?.['author']?.data && 'id' in thread.relationships['author'].data
        ? thread.relationships['author'].data.id
        : null,
      ANA.id,
    )
    const comments = await eventually(
      () => kb.backend.all('comment'),
      v => v.length === 1,
    )
    assert.strictEqual(comments[0]?.attributes?.['body'], 'Which contract is it?')
    assert.strictEqual(currentURL(), `/ember-workbench/p/${CODEGEN}?thread=${thread?.id ?? ''}`)
  })

  test('the anchor comes from the HTML of the page, not from the page that its scripts changed', async function (assert) {
    const view = await openPage()
    // The script of the page put a "Share" button in each heading: the text of the frame is
    // "Summary Share Millwork reads …", and the HTML has "Summary Millwork reads …".
    await selectInPage('Millwork reads one OpenAPI contract', { section: 'summary' })
    await view.addComment()
    await view.margin.comment('Only one?')
    const [thread] = await eventually(
      () => kb.backend.all('comment-thread'),
      v => v.length === 1,
    )
    assert.deepEqual(thread?.attributes?.['anchor'], {
      section: 'summary',
      exact: 'Millwork reads one OpenAPI contract',
      prefix: 'Summary ',
      suffix: ' and writes the schemas, the enu',
      pageHash: `sha-${CODEGEN}-1`,
    })
    await view.margin.thread(0).state.should.equal('open')
    assert.deepEqual(
      await eventually(
        () => painted('kb-thread-active'),
        v => v.length === 1,
      ),
      ['Millwork reads one OpenAPI contract'],
      'the text is painted in the page',
    )

    // The diagram that the page drew has text that the HTML does not have: no comment on it.
    await selectInPage('contract → Generated', { section: 'design' })
    await view.selectionNote.should.equal('Select text in the page, not in a diagram.')
    await view.canAddComment.should.equal(false)
  })

  test('the button and the note are in the view when the selection is at its end', async function (assert) {
    const view = await openPage()
    await selectInPage('One contract for each record', { section: 'goals', block: 'end' })
    await view.canAddComment.should.equal(true)
    assert.strictEqual(pixelsUnderTheView('[data-test-add-comment]'), 0)

    await selectInPage('contract → Generated', { section: 'design', block: 'end' })
    await view.selectionNote.should.equal('Select text in the page, not in a diagram.')
    assert.strictEqual(pixelsUnderTheView('[data-test-selection-note]'), 0)
  })

  test('an empty comment is not sent', async function () {
    kb.backend.seedThread({
      page: CODEGEN,
      anchor: { section: 'goals', exact: 'One contract for each record' },
      author: BEN,
      comments: [{ author: BEN, body: 'Is this one or two?' }],
    })
    const view = await openPage()
    await view.margin.thread(0).replyEmpty.should.equal('Write a comment.')
  })

  test('a reply and an edit that do not go through keep their text', async function (assert) {
    kb.backend.seedThread({
      page: CODEGEN,
      anchor: { section: 'goals', exact: 'One contract for each record' },
      author: ANA,
      comments: [{ author: ANA, body: 'Is this one or two?' }],
    })
    const view = await openPage()
    const comments = this.owner.lookup('service:comments') as CommentsService
    const fail = () => Promise.reject(new Error('The queue is full.'))
    comments.reply = fail
    comments.edit = fail
    const thread = view.margin.thread(0)
    const text = () => document.querySelector<HTMLTextAreaElement>('[data-test-thread] textarea')
    await thread.reply('A long reply.')
    await thread.error.should.equal('The queue is full.')
    assert.strictEqual(text()?.value, 'A long reply.')
    await thread.cancel()
    await thread.comment(0).edit('Is this one, two or three?')
    await thread.error.should.equal('The queue is full.')
    assert.strictEqual(text()?.value, 'Is this one, two or three?')
  })

  test('a long quote is cut at a whole character', async function () {
    const exact = `${'a'.repeat(239)}🎉${'b'.repeat(20)}`
    kb.backend.seedThread({
      page: CODEGEN,
      anchor: { section: 'design', exact },
      author: BEN,
      comments: [{ author: BEN, body: 'Why?' }],
    })
    const view = await openPage()
    await view.margin.thread(0).quote.should.equal(`${'a'.repeat(239)}…`)
  })

  test('another reader sees a new thread live, and the two reply to each other', async function (assert) {
    const ben = await kb.client(BEN)
    ben.subscribe(ROOM)
    const view = await openPage()
    const margin = view.margin

    // Ben starts a thread: Ana sees it at once, with its highlight.
    const threadId = await ben.startThread(
      CODEGEN,
      {
        section: 'design',
        exact: 'a Millwork value',
        prefix: 'e object, such as an anchor, is ',
        suffix: ': it has no id of its own.',
        pageHash: `sha-${CODEGEN}-1`,
      },
      'Is a value always inline?',
    )
    await margin.quotes.should.deep.equal(['a Millwork value'])
    await margin.thread(0).comments.should.deep.equal(['Is a value always inline?'])
    await margin.thread(0).authors.should.deep.equal(['Ben Okafor'])
    assert.deepEqual(
      await eventually(
        () => painted('kb-thread'),
        v => v.length === 1,
      ),
      ['a Millwork value'],
    )

    // Ana replies: Ben gets the comment.
    await margin.thread(0).reply('Yes, in the record.')
    await margin
      .thread(0)
      .comments.should.deep.equal(['Is a value always inline?', 'Yes, in the record.'])
    const reply = await waitFor(() =>
      ben.all('comment').find(c => c.attributes?.['body'] === 'Yes, in the record.'),
    )
    assert.ok(reply, 'Ben has the reply of Ana')

    // Ben replies again: Ana sees it.
    await ben.reply(CODEGEN, threadId, 'Thanks!')
    await margin
      .thread(0)
      .comments.should.deep.equal(['Is a value always inline?', 'Yes, in the record.', 'Thanks!'])
    await margin.thread(0).authors.should.deep.equal(['Ben Okafor', 'Ana Lima', 'Ben Okafor'])
  })

  test('only the author of a comment can edit or delete it', async function (assert) {
    kb.backend.seedThread({
      page: CODEGEN,
      anchor: { section: 'goals', exact: 'One contract for each record' },
      author: BEN,
      comments: [
        { author: BEN, body: 'Is this one or two?' },
        { author: ANA, body: 'One, I think' },
      ],
    })
    const view = await openPage()
    const thread = view.margin.thread(0)
    await thread.comments.should.deep.equal(['Is this one or two?', 'One, I think'])
    await thread.comment(0).canChange.should.equal(false)
    await thread.comment(1).canChange.should.equal(true)

    await thread.comment(1).edit('One. The ADR says so.')
    await thread.comments.should.deep.equal(['Is this one or two?', 'One. The ADR says so.'])
    await thread.comment(1).isEdited.should.equal(true)

    await thread.comment(1).keep()
    await thread.comments.should.deep.equal(['Is this one or two?', 'One. The ADR says so.'])

    await thread.comment(1).delete()
    await thread.comments.should.deep.equal(['Is this one or two?', 'Comment deleted.'])
    await thread.comment(1).canChange.should.equal(false)
    const own = await eventually(
      () => kb.backend.all('comment').find(c => c.attributes?.['deleted'] === true),
      v => v !== undefined,
    )
    assert.deepEqual(
      [own?.attributes?.['body'], own?.attributes?.['deleted']],
      ['', true],
      'the server keeps the record, with no body',
    )
  })

  test('a thread is resolved and reopened, and the other reader sees it', async function (assert) {
    const ben = await kb.client(BEN)
    ben.subscribe(ROOM)
    const id = kb.backend.seedThread({
      page: CODEGEN,
      anchor: { section: 'goals', exact: 'The generated files are committed.' },
      author: BEN,
      comments: [{ author: BEN, body: 'Do we commit them?' }],
    })
    const view = await openPage()
    const margin = view.margin
    await margin.thread(0).state.should.equal('open')
    assert.deepEqual(
      await eventually(
        () => painted('kb-thread'),
        v => v.length === 1,
      ),
      ['The generated files are committed.'],
    )

    await margin.thread(0).resolve()
    await margin.threadCount.should.equal(0)
    await margin.openCount.should.equal('0 open')
    assert.deepEqual(
      await eventually(
        () => painted('kb-thread'),
        v => v.length === 0,
      ),
      [],
      'no highlight',
    )
    const resolved = await waitFor(
      () => ben.record('comment-thread', id)?.attributes?.['state'] === 'resolved',
    )
    assert.true(resolved, 'Ben sees the thread resolved')

    await margin.showResolved()
    await margin.thread(0).state.should.equal('resolved')
    await margin.thread(0).stateLabel.should.equal('Resolved')
    await margin.thread(0).canReply.should.equal(false)
    await margin.thread(0).reopen()
    await margin.thread(0).state.should.equal('open')
    await margin.openCount.should.equal('1 open')
    const reopened = await waitFor(
      () => ben.record('comment-thread', id)?.attributes?.['state'] === 'open',
    )
    assert.true(reopened, 'Ben sees the thread open again')
  })

  test('a reply written offline waits in the queue, and goes out when online', async function (assert) {
    const ben = await kb.client(BEN)
    ben.subscribe(ROOM)
    kb.backend.seedThread({
      page: CODEGEN,
      anchor: { section: 'goals', exact: 'One contract for each record' },
      author: BEN,
      comments: [{ author: BEN, body: 'Is this one or two?' }],
    })
    const view = await openPage()
    const side = new WorkspaceSidebarHarness(ember())
    await side.sync.should.equal('Saved')

    kb.backend.network.set(false)
    await side.sync.should.equal('Offline')
    await view.margin.thread(0).reply('Written on the train')
    await view.margin
      .thread(0)
      .comments.should.deep.equal(['Is this one or two?', 'Written on the train'])
    await side.sync.should.equal('Offline, 1 to send')
    assert.strictEqual(
      kb.backend.all('comment').length,
      1,
      'the server does not have the reply yet',
    )

    kb.backend.network.set(true)
    await side.sync.should.equal('Saved')
    const sent = await waitFor(() =>
      ben.all('comment').find(c => c.attributes?.['body'] === 'Written on the train'),
    )
    assert.ok(sent, 'Ben has the reply')
    assert.strictEqual(kb.backend.all('comment').length, 2, 'the server has the reply')
  })

  test('a thread whose text is not in the page any more shows on its section as outdated', async function (assert) {
    kb.backend.seedThread({
      page: CODEGEN,
      anchor: { section: 'goals', exact: 'a sentence that the page lost' },
      author: BEN,
      comments: [{ author: BEN, body: 'Is this still true?' }],
    })
    kb.backend.seedThread({
      page: CODEGEN,
      anchor: { section: 'design', exact: 'one file for each kind of output' },
      author: BEN,
      comments: [{ author: BEN, body: 'One file each?' }],
    })
    kb.backend.seedThread({
      page: CODEGEN,
      anchor: { section: 'summary', exact: 'The client and the server' },
      author: BEN,
      comments: [{ author: BEN, body: 'The server says so.' }],
      state: 'outdated',
    })
    const view = await openPage()
    const margin = view.margin
    await margin.sections.should.deep.equal(['Summary', 'Goals and non-goals', 'Proposed design'])
    await margin.quotes.should.deep.equal([
      'The client and the server',
      'a sentence that the page lost',
      'one file for each kind of output',
    ])
    await margin.thread(0).state.should.equal('outdated')
    await margin.thread(1).state.should.equal('outdated')
    await margin.thread(1).isOutdated.should.equal(true)
    await margin.thread(1).stateLabel.should.equal('Outdated')
    await margin.thread(2).state.should.equal('open')
    assert.deepEqual(
      await eventually(
        () => painted('kb-thread'),
        v => v.length === 1,
      ),
      ['one file for each kind of output'],
      'only the thread whose text is there is painted',
    )
  })

  test('the server makes a thread outdated when its text leaves the page, and open when it is back', async function (assert) {
    const id = kb.backend.seedThread({
      page: CODEGEN,
      anchor: { section: 'goals', exact: 'The generated files are committed.' },
      author: BEN,
      comments: [{ author: BEN, body: 'Do we commit them?' }],
    })
    const view = await openPage()
    const margin = view.margin
    await margin.thread(0).state.should.equal('open')

    // A new version of the page, with no such sentence: the server checks the anchors again.
    const goals = ['One contract for each record. The files are made at build time.']
    kb.backend.changePage(CODEGEN, { summary: [], goals, design: [] }, `sha-${CODEGEN}-2`)
    await margin.thread(0).state.should.equal('outdated')
    await margin.thread(0).isOutdated.should.equal(true)
    await margin.sections.should.deep.equal(['Goals and non-goals'])

    // A resolve and a reopen of a lost thread give `outdated` again.
    await margin.thread(0).resolve()
    await margin.showResolved()
    await margin.thread(0).state.should.equal('resolved')
    await margin.thread(0).reopen()
    await margin.thread(0).state.should.equal('outdated')
    assert.strictEqual(kb.backend.get('comment-thread', id)?.attributes?.['state'], 'outdated')

    // The sentence is back: the thread is open again.
    kb.backend.changePage(CODEGEN, PAGE_TEXT[CODEGEN] ?? {}, `sha-${CODEGEN}-3`)
    await margin.thread(0).state.should.equal('open')
  })

  test('a click on a highlight focuses its thread', async function (assert) {
    kb.backend.seedThread({
      page: CODEGEN,
      anchor: { section: 'summary', exact: 'the schemas, the enums and the validators' },
      author: BEN,
      comments: [{ author: BEN, body: 'All three?' }],
    })
    const second = kb.backend.seedThread({
      page: CODEGEN,
      anchor: { section: 'design', exact: 'one file for each kind of output' },
      author: BEN,
      comments: [{ author: BEN, body: 'One file each?' }],
    })
    const view = await openPage()
    await view.margin.threadCount.should.equal(2)
    await eventually(
      () => painted('kb-thread'),
      v => v.length === 2,
    )
    await clickInPage('kind of output', { section: 'design' })
    await view.margin.focused.should.equal('one file for each kind of output')
    assert.strictEqual(currentURL(), `/ember-workbench/p/${CODEGEN}?thread=${second}`)
    assert.deepEqual(
      await eventually(
        () => painted('kb-thread-active'),
        v => v.length === 1,
      ),
      ['one file for each kind of output'],
    )
  })

  test('the margin shows who reads the page, and who types', async function (assert) {
    const ben = await kb.client(BEN)
    const presence = ben.presence(ROOM)
    const view = await openPage()
    await view.margin.people.should.include('Ben Okafor')
    presence.typing()
    await view.margin.typing.should.equal('Ben Okafor is typing')
    presence.stopTyping()

    // Ana types a comment: Ben sees it.
    await selectInPage('the same contract', { section: 'summary' })
    await view.addComment()
    await view.margin.type('Hmm')
    const typing = await waitFor(() =>
      presence.state.peers.find(peer => peer.user.name === 'Ana Lima' && peer.typing),
    )
    assert.ok(typing, 'Ben sees that Ana types')
  })

  test('a signed-out reader sees no comment and cannot add one', async function () {
    kb.backend.me = null
    const view = await openPage()
    await view.margin.notice.should.equal('Sign in to read and write comments.')
    await selectInPage('the same contract', { section: 'summary' })
    await view.canAddComment.should.equal(false)
  })
})
