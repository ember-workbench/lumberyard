// The Storage dialog of an owner (PRD Storage and Hosting Modes, WI-2, FR-2, FR-10, ADR-0008):
// the database of the team and the place of its records, behind `lumberyard.storage-modes`.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { checkA11y } from '@jig-ts/ember'
import { setupKb } from '../helpers/kb.ts'
import { TeamListHarness, TeamMenuHarness } from '../harnesses/app.ts'
import { StorageDialogHarness } from '../harnesses/storage.ts'

const ON = { 'kb.viewer-v2': true, 'lumberyard.storage-modes': true }
const URL = 'postgres://team:secret@db.example.com:5432/lumberyard'

async function openDialog(): Promise<StorageDialogHarness> {
  await visit('/ember-workbench')
  await new TeamMenuHarness(ember()).open()
  await new TeamListHarness(ember()).openStorage()
  return new StorageDialogHarness(ember())
}

module('Acceptance | storage', function (hooks) {
  setupApplicationTest(hooks)

  module('an owner', function (hooks) {
    const kb = setupKb(hooks, { flags: ON, owners: ['ana'] })

    test('the dialog shows the storage of the team, and Neon and Supabase come later', async function (assert) {
      await visit('/ember-workbench')
      await new TeamMenuHarness(ember()).open()
      await new TeamListHarness(ember()).canChangeStorage.should.equal(true)
      await new TeamListHarness(ember()).openStorage()
      const dialog = new StorageDialogHarness(ember())
      await dialog.database.should.equal('hosted')
      await dialog.record.should.equal('postgres')
      await dialog.isDisabled('Neon Coming soon').should.equal(true)
      await dialog.isDisabled('Supabase Coming soon').should.equal(true)
      await dialog.hasUrlField.should.equal(false)
      assert.true(kb.backend.requests.includes('GET /api/orgs/ember-workbench/storage'))
    })

    test('a Postgres URL links a team database, and the dialog shows the move until it ends', async function (assert) {
      const dialog = await openDialog()
      await dialog.choose('Postgres URL')
      await dialog.canSave.should.equal(false)
      await dialog.fillUrl(URL)
      await dialog.save()
      await dialog.state.should.equal(
        'The data moves to the team database. The team can read, and cannot write, until it ends.',
      )
      assert.deepEqual(kb.backend.storage.database?.state, 'copying')
      kb.backend.finishMove()
      await dialog.state.should.equal('The team uses its own Postgres.')
    })

    test('a read of the state that fails while the rows move goes again', async function () {
      const dialog = await openDialog()
      await dialog.choose('Postgres URL')
      await dialog.fillUrl(URL)
      await dialog.save()
      const { backend } = kb
      const answer = backend.fetch.bind(backend)
      let reads = 0
      backend.fetch = (...args) => {
        if (!String(args[0]).endsWith('/storage') || reads++) return answer(...args)
        return Promise.reject(new TypeError('Failed to fetch'))
      }
      await dialog.error.should.equal('Failed to fetch')
      kb.backend.finishMove()
      await dialog.state.should.equal('The team uses its own Postgres.')
      await dialog.error.should.equal('')
    })

    test('the records can go to Claude', async function (assert) {
      const dialog = await openDialog()
      await dialog.choose('Claude keeps them')
      await dialog.save()
      await dialog.record.should.equal('claude')
      assert.strictEqual(kb.backend.storage.record, 'claude')
      assert.true(kb.backend.requests.includes('PATCH /api/orgs/ember-workbench/storage'))
      assert.false(
        kb.backend.requests.includes('PUT /api/orgs/ember-workbench/storage/database'),
        'the database did not change',
      )
    })

    test('a team database can move back to the hosted database', async function () {
      kb.backend.storage.database = { provider: 'url', project: '', state: 'linked', error: '' }
      const dialog = await openDialog()
      await dialog.database.should.equal('url')
      await dialog.choose('Hosted')
      await dialog.save()
      await dialog.state.should.equal(
        'The data moves back to the hosted database. The team can read, and cannot write, until it ends.',
      )
      kb.backend.finishMove()
      await dialog.state.should.equal('')
      await dialog.database.should.equal('hosted')
    })

    test('the dialog shows the error of the server, and a failed move', async function () {
      const dialog = await openDialog()
      await dialog.choose('Postgres URL')
      await dialog.fillUrl('mysql://db.example.com/x')
      await dialog.save()
      await dialog.error.should.equal('The URL is not a Postgres URL.')
      await dialog.fillUrl(URL)
      await dialog.save()
      kb.backend.finishMove('The database is not empty.')
      await dialog.state.should.equal('The move failed: The database is not empty.')
    })

    test('axe finds no violation in the dialog', async function (assert) {
      await openDialog()
      await new StorageDialogHarness(ember()).database.should.equal('hosted')
      const violations = await checkA11y(document.body)
      assert.deepEqual(
        violations
          .filter(v => v.id !== 'landmark-no-duplicate-main')
          .flatMap(v => v.targets.map(target => `${v.id}: ${target}`)),
        [],
      )
    })
  })

  module('an own deploy with KB_RECORD and no KB_DATABASE_KEY', function (hooks) {
    setupKb(hooks, {
      flags: ON,
      owners: ['ana'],
      storage: { fixedRecord: true, databases: false },
    })

    test('the dialog shows why each change cannot go', async function () {
      const dialog = await openDialog()
      await dialog.choose('Claude keeps them')
      await dialog.save()
      await dialog.error.should.equal('KB_RECORD sets the record setting of this deploy.')
      await dialog.choose('Postgres keeps them')
      await dialog.choose('Postgres URL')
      await dialog.fillUrl(URL)
      await dialog.save()
      await dialog.error.should.equal('Set KB_DATABASE_KEY to link a team database.')
    })
  })

  module('a member', function (hooks) {
    setupKb(hooks, { flags: ON })

    test('the team menu has no Storage item', async function () {
      await visit('/ember-workbench')
      await new TeamMenuHarness(ember()).open()
      await new TeamListHarness(ember()).canChangeStorage.should.equal(false)
    })
  })

  module('the flag off', function (hooks) {
    setupKb(hooks, { flags: { 'kb.viewer-v2': true }, owners: ['ana'] })

    test('the team menu has no Storage item', async function () {
      await visit('/ember-workbench')
      await new TeamMenuHarness(ember()).open()
      await new TeamListHarness(ember()).canChangeStorage.should.equal(false)
    })
  })
})
