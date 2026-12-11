// The teams (PRD WI-3): the URLs of a team, the team menu, and what each role can do. The fake
// server has the configured team (`ember-workbench`, with the pages: Ana is an editor and Ben a
// member) and two teams of the GitHub App: Acme Labs (Ana is a member) and Secret (Cal owns it).
// Dee has no team.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { currentURL, find, visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { eventually, setupKb } from '../helpers/kb.ts'
import { selectInPage } from '../helpers/frame.ts'
import { FeatureOffHarness, TeamListHarness, TeamMenuHarness } from '../harnesses/app.ts'
import { NoteHarness, NotesListHarness, PublishPanelHarness } from '../harnesses/notes.ts'
import { PageViewHarness } from '../harnesses/page.ts'
import type { FakeBackendOptions } from '../../fake/backend.ts'
import { ANA, BEN, CAL, CODEGEN, USERS } from '../../fake/fixtures.ts'
import type { KbUser } from 'kb/services/session'

/** A person with no team: no role in the configured team, and no install of the app. */
const DEE: KbUser = { id: 'gh:104', login: 'dee', name: 'Dee Park', avatarUrl: '' }

const TEAMS: FakeBackendOptions = {
  users: [...USERS, DEE],
  editors: ['ana'],
  members: ['ben'],
  teams: [
    { org: 'acme-labs', name: 'Acme Labs', roles: { ana: 'member' } },
    { org: 'secret', name: 'Secret', roles: { cal: 'owner' } },
  ],
}

const INSTALL = 'https://github.com/apps/lumberyard/installations/new'

module('Acceptance | teams', function (hooks) {
  setupApplicationTest(hooks)

  module('the URLs and the menu', function (hooks) {
    const kb = setupKb(hooks, TEAMS)

    test('/ goes to the configured team', async function (assert) {
      await visit('/')
      assert.strictEqual(currentURL(), '/ember-workbench')
      await new TeamMenuHarness(ember()).name.should.equal('Ember Workbench')
    })

    test('the menu lists the teams of the user, with the role in each', async function () {
      await visit('/ember-workbench')
      await new TeamMenuHarness(ember()).open()
      const list = new TeamListHarness(ember())
      await list.teams.should.deep.equal(['Ember Workbench Editor', 'Acme Labs Member'])
      await list.current.should.equal('ember-workbench')
      await list.canAddTeam.should.equal(true)
    })

    test('another team loads the app again, at the URL of the team', async function (assert) {
      await visit('/ember-workbench')
      await new TeamMenuHarness(ember()).open()
      await new TeamListHarness(ember()).choose('Acme Labs')
      assert.deepEqual(kb.backend.reloads, ['/acme-labs'])
    })

    test('"Add a team" goes to the install of the GitHub App', async function (assert) {
      await visit('/ember-workbench')
      await new TeamMenuHarness(ember()).open()
      await new TeamListHarness(ember()).addTeam()
      assert.deepEqual(kb.backend.reloads, [INSTALL])
    })

    test('a link to another team loads the app again, at that team', async function (assert) {
      await visit('/ember-workbench')
      // One load of the app shows one team: the router stops the transition, and the app loads.
      await visit('/acme-labs').catch((error: unknown) => {
        assert.strictEqual((error as Error).message, 'TransitionAborted')
      })
      assert.deepEqual(kb.backend.reloads, ['/acme-labs'])
    })

    test('a team reads its own index and flags', async function (assert) {
      await visit('/acme-labs')
      await new TeamMenuHarness(ember()).name.should.equal('Acme Labs')
      assert.strictEqual(find('[data-test-empty-title]')?.textContent, 'No pages yet')
      assert.true(kb.backend.requests.includes('GET /api/orgs/acme-labs/index'), 'the index')
      assert.true(kb.backend.requests.includes('GET /api/orgs/acme-labs/flags'), 'the flags')
      assert.false(
        kb.backend.requests.some(request => request.startsWith('GET /api/orgs/ember-workbench/')),
        'nothing of the configured team',
      )
    })

    test('a private team of other people is not there', async function (assert) {
      await visit('/secret')
      const missing = new FeatureOffHarness(ember())
      await missing.title.should.equal('No such team')
      assert.true(kb.backend.requests.includes('GET /api/orgs/secret/index'))
    })

    test('a team that is not there says so', async function () {
      await visit('/no-such-team')
      await new FeatureOffHarness(ember()).title.should.equal('No such team')
    })
  })

  module('with no GitHub App', function (hooks) {
    setupKb(hooks, { ...TEAMS, install: null })

    test('the menu has no "Add a team"', async function () {
      await visit('/ember-workbench')
      await new TeamMenuHarness(ember()).open()
      await new TeamListHarness(ember()).canAddTeam.should.equal(false)
    })
  })

  module('an editor', function (hooks) {
    const kb = setupKb(hooks, TEAMS)

    test('makes, changes and publishes notes', async function (assert) {
      const id = kb.backend.seedDocument({ title: 'Release checklist', owner: BEN })
      await visit('/ember-workbench/notes')
      await new NotesListHarness(ember()).total.should.equal('1 note')
      assert.notStrictEqual(find('[data-test-notes-new]'), null, 'the "New note" link')
      await visit(`/ember-workbench/notes/${id}`)
      const note = new NoteHarness(ember())
      await note.isReadOnly.should.equal(false)
      await note.canEditDetails.should.equal(true)
      await new PublishPanelHarness(ember()).hasButton.should.equal(true)
    })
  })

  module('a member', function (hooks) {
    const kb = setupKb(hooks, { ...TEAMS, me: BEN })

    test('reads the comments and comments on a page', async function (assert) {
      await visit(`/ember-workbench/p/${CODEGEN}`)
      const view = new PageViewHarness(ember())
      await view.isReady.should.equal(true)
      await view.margin.notice.should.equal('')
      await selectInPage('the same contract', { section: 'summary' })
      await view.canAddComment.should.equal(true)
      await view.addComment()
      await view.margin.comment('A member can comment.')
      const threads = await eventually(
        () => kb.backend.all('comment-thread'),
        list => list.length === 1,
      )
      assert.strictEqual(threads.length, 1, 'the server has the thread of the member')
    })

    test('reads the notes, and cannot make, change or publish one', async function (assert) {
      const id = kb.backend.seedDocument({ title: 'Release checklist', owner: ANA })
      await visit('/ember-workbench/notes')
      await new NotesListHarness(ember()).total.should.equal('1 note')
      assert.strictEqual(find('[data-test-notes-new]'), null, 'no "New note" link')
      await visit(`/ember-workbench/notes/${id}`)
      const note = new NoteHarness(ember())
      await note.title.should.equal('Release checklist')
      await note.isReadOnly.should.equal(true)
      await note.canEditDetails.should.equal(false)
      await new PublishPanelHarness(ember()).hasButton.should.equal(false)
    })
  })

  module('an owner', function (hooks) {
    setupKb(hooks, { ...TEAMS, me: CAL })

    test('owns a team of the GitHub App, and makes notes in it', async function (assert) {
      await visit('/secret/notes')
      await new TeamMenuHarness(ember()).name.should.equal('Secret')
      await new NotesListHarness(ember()).isEmpty.should.equal(true)
      assert.notStrictEqual(find('[data-test-notes-new]'), null, 'the "New note" link')
      await new TeamMenuHarness(ember()).open()
      await new TeamListHarness(ember()).teams.should.deep.equal([
        'Ember Workbench Reader',
        'Secret Owner',
      ])
    })
  })

  module('a person with no team', function (hooks) {
    const kb = setupKb(hooks, { ...TEAMS, me: DEE })

    test('reads the pages, and not the comments', async function (assert) {
      await visit(`/ember-workbench/p/${CODEGEN}`)
      const view = new PageViewHarness(ember())
      await view.isReady.should.equal(true)
      await view.margin.notice.should.equal('Only the people of this team can read the comments.')
      await selectInPage('the same contract', { section: 'summary' })
      await view.canAddComment.should.equal(false)
      assert.false(
        kb.backend.requests.some(request => request.includes('/threads')),
        'the app does not ask for the threads',
      )
    })

    test('/comments and /notes are only for the team', async function () {
      await visit('/ember-workbench/comments')
      await new FeatureOffHarness(ember()).title.should.equal('Only for the team')
      await visit('/ember-workbench/notes')
      await new FeatureOffHarness(ember()).title.should.equal('Only for the team')
    })

    test('the menu shows the configured team, where the person is a reader', async function () {
      await visit('/ember-workbench')
      await new TeamMenuHarness(ember()).open()
      const list = new TeamListHarness(ember())
      await list.teams.should.deep.equal(['Ember Workbench Reader'])
      await list.canAddTeam.should.equal(true)
    })

    test('a private team is not there', async function () {
      await visit('/secret')
      await new FeatureOffHarness(ember()).title.should.equal('No such team')
    })
  })

  module('signed out', function (hooks) {
    setupKb(hooks, { ...TEAMS, me: null })

    test('the bar has no team menu', async function (assert) {
      await visit('/ember-workbench')
      assert.strictEqual(find('[data-test-team-menu]'), null)
    })

    test('a private team is not there', async function () {
      await visit('/secret')
      await new FeatureOffHarness(ember()).title.should.equal('No such team')
    })
  })
})
