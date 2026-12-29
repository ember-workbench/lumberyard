// The files of the team (ADR-0011): the Drive of Inlay on the routes of Lumberyard, and a document
// that two people write at the same time.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { currentURL, find, visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { openDoc, records } from '@inlay-ts/core'
import { DriveHarness, OutlineHarness } from '@inlay-ts/test-support'
import { fileRoom } from 'kb/lib/records'
import { eventually, setupKb } from '../helpers/kb.ts'
import { audit } from '../helpers/workspace.ts'
import { WorkspaceSidebarHarness } from '../harnesses/app.ts'
import { FileHarness } from '../harnesses/files.ts'
import { ANA, BEN } from '../../fake/fixtures.ts'

const FILES = '/ember-workbench/files'
const ON = { 'lumberyard.files': true }

module('Acceptance | files', function (hooks) {
  setupApplicationTest(hooks)

  module('an editor', function (hooks) {
    const kb = setupKb(hooks, { flags: ON })

    test('the sidebar opens the files, and a new outline opens for the people of the team', async function (assert) {
      await visit('/ember-workbench')
      await new WorkspaceSidebarHarness(ember()).go('Files')
      assert.strictEqual(currentURL(), FILES)
      const drive = new DriveHarness(ember())
      await drive.state.should.equal('ready')
      assert.deepEqual(await audit(), [])

      await drive.newDocument('Outline', 'Release plan')
      const file = new FileHarness(ember())
      await file.name.should.equal('Release plan')
      await file.kind.should.equal('outline')
      assert.true(currentURL().startsWith(`${FILES}/`))

      await file.press('Add an item')
      const outline = new OutlineHarness(ember())
      await outline.write('Tag the release')
      await outline.key('Escape')
      await outline.lines.should.deep.equal(['Tag the release'])
      assert.deepEqual(await audit(), [])

      const id = currentURL().slice(FILES.length + 1)
      const ben = await kb.client(BEN)
      const { handle } = await ben.doc(fileRoom(id))
      const titles = await eventually(
        () =>
          records(handle.map('records:outline'))
            .children(null)
            .map(item => item['title']),
        seen => seen[0] === 'Tag the release',
      )
      assert.deepEqual(titles, ['Tag the release'], 'Ben has the item of Ana')
      const items = openDoc(handle, 'outline')
      items.put({ id: 'notes', title: 'Write the notes' })
      await outline.lines.should.deep.equal(['Tag the release', 'Write the notes'])
      await file.people.should.include('Ben Okafor')

      await file.press('Undo')
      await outline.lines.should.deep.equal(['Write the notes'])

      await file.back()
      await drive.names.should.deep.equal(['Release plan'])
    })

    test('two people write a text at the same time', async function (assert) {
      const { id } = await kb.backend.drive.newDocument('Meeting text', 'text')
      const ben = await kb.client(BEN)
      const text = await ben.note(id, fileRoom(id))
      await visit(`${FILES}/${id}`)
      const file = new FileHarness(ember())
      await file.name.should.equal('Meeting text')
      await file.kind.should.equal('text')
      await file.editor.type('Ana starts.')
      assert.strictEqual(
        await eventually(
          () => text.text(),
          seen => seen.includes('Ana starts.'),
        ),
        'Ana starts.',
      )
      text.type(' Ben adds.')
      await file.editor.content.should.equal('Ana starts. Ben adds.')
      assert.deepEqual(await audit(), [])
    })

    test('a file in the trash, and an id that is not there, have no page', async function () {
      const { id } = await kb.backend.drive.newDocument('Old plan', 'outline')
      await kb.backend.drive.remove(id)
      const file = new FileHarness(ember())
      await visit(`${FILES}/${id}`)
      await file.isMissing.should.equal(true)
      const folder = await kb.backend.drive.newFolder('Offsite')
      for (const other of ['nothing', folder.id, 'Bad_ID']) {
        await visit(`${FILES}/${other}`)
        await file.isMissing.should.equal(true)
      }
    })

    test('a file in a folder opens from its link', async function () {
      const folder = await kb.backend.drive.newFolder('Offsite')
      const { id } = await kb.backend.drive.newDocument('Agenda', 'outline', folder.id)
      await visit(`${FILES}/${id}`)
      await new FileHarness(ember()).name.should.equal('Agenda')
    })

    test('a change that the server refuses gives a message, and the file takes no more changes', async function () {
      for (const type of ['outline', 'text'] as const) {
        const { id } = await kb.backend.drive.newDocument('Agenda', type)
        kb.backend.editors.add(ANA.login)
        await visit(`${FILES}/${id}`)
        const file = new FileHarness(ember())
        await file.kind.should.equal(type)
        await file.refusal.should.equal('')
        kb.backend.editors.delete(ANA.login)
        kb.backend.members.add(ANA.login)
        if (type === 'outline') await file.press('Add an item')
        else await file.editor.type('Not saved.')
        await file.refusal.should.equal(
          'The server refused your last change, so it is not saved. Copy what you need, then load the page again.',
        )
        if (type === 'outline') await new OutlineHarness(ember()).readOnly.should.be.true()
        else await file.isEditable.should.equal(false)
      }
    })

    test('a file that the server does not open gives a message', async function () {
      const entry = await kb.backend.drive.newDocument('Agenda', 'outline')
      const answer = (entries: unknown[]) => () => new Response(JSON.stringify({ entries }))
      await kb.backend.drive.remove(entry.id)
      // The file went to the trash between the list and the room.
      kb.backend.overrides.set(`GET /drive/entries/${entry.id}/folders`, answer([]))
      kb.backend.overrides.set('GET /drive/entries', answer([entry]))
      await visit(`${FILES}/${entry.id}`)
      await new FileHarness(ember()).refusal.should.equal(
        'The server did not open this file. Load the page again.',
      )
    })

    test('a server that fails gives an error with no change of the page', async function () {
      const { id } = await kb.backend.drive.newDocument('Agenda', 'outline')
      kb.backend.overrides.set(
        `GET /drive/entries/${id}/folders`,
        () => new Response('', { status: 500 }),
      )
      await visit(`${FILES}/${id}`)
      await new FileHarness(ember()).error.should.equal(
        'The file did not load. Load the page again.',
      )
    })
  })

  module('a member', function (hooks) {
    const kb = setupKb(hooks, { flags: ON, me: ANA, editors: [], members: [ANA.login] })

    test('reads the files and changes nothing', async function (assert) {
      const outline = await kb.backend.drive.newDocument('Agenda', 'outline')
      const text = await kb.backend.drive.newDocument('Meeting text', 'text')
      await visit(FILES)
      const drive = new DriveHarness(ember())
      await drive.names.should.deep.equal(['Agenda', 'Meeting text'])
      await drive.canChange.should.be.false()

      const file = new FileHarness(ember())
      await visit(`${FILES}/${outline.id}`)
      await file.isReadOnly.should.equal(true)
      await new OutlineHarness(ember()).readOnly.should.be.true()
      await visit(`${FILES}/${text.id}`)
      await file.kind.should.equal('text')
      await file.isEditable.should.equal(false)
      await file.refusal.should.equal('')
      // A screen reader reads the text: it is in the accessibility tree.
      assert.strictEqual(find('[data-test-file-body] [inert], [inert] [data-test-file-body]'), null)
      assert.false(find('[data-test-file-body]')?.hasAttribute('inert'))
    })
  })

  module('with the files off', function (hooks) {
    setupKb(hooks)

    test('the sidebar has no Files link, and the page says it', async function (assert) {
      await visit(FILES)
      await new WorkspaceSidebarHarness(ember()).links.should.deep.equal([
        'Pages',
        'Comments',
        'Notes',
      ])
      assert.strictEqual(
        document.querySelector('[data-test-feature-off-title]')?.textContent,
        'Files are off',
      )
    })
  })
})
