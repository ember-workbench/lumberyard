// The Benchdog flags of `GET /api/flags`: `kb.comments` and `kb.editing` hide their features.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { find, visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { setupKb } from '../helpers/kb.ts'
import { selectInPage } from '../helpers/frame.ts'
import { WorkspaceSidebarHarness, FeatureOffHarness } from '../harnesses/app.ts'
import { InspectorHarness, PageViewHarness } from '../harnesses/page.ts'
import { BEN, CODEGEN } from '../../fake/fixtures.ts'

const Bar = WorkspaceSidebarHarness
const flags = (more: Record<string, boolean> = {}) => ({ ...more })

module('Acceptance | flags', function (hooks) {
  setupApplicationTest(hooks)

  module('both on', function (hooks) {
    setupKb(hooks, { flags: flags() })

    test('the bar has the comments and the notes', async function () {
      await visit('/ember-workbench')
      await new Bar(ember()).links.should.deep.equal(['Pages', 'Comments', 'Notes'])
    })
  })

  module('kb.comments off', function (hooks) {
    const kb = setupKb(hooks, { flags: flags({ 'kb.comments': false }) })

    test('no comment shows: no link, no margin, no highlight, no button', async function (assert) {
      kb.backend.seedThread({
        page: CODEGEN,
        anchor: { section: 'goals', exact: 'One contract for each record' },
        author: BEN,
        comments: [{ author: BEN, body: 'Is this one or two?' }],
      })
      await visit(`/ember-workbench/p/${CODEGEN}`)
      await new Bar(ember()).links.should.deep.equal(['Pages', 'Notes'])
      const view = new PageViewHarness(ember())
      await view.isReady.should.equal(true)
      // The margin is in the inspector, out of the page view.
      await new InspectorHarness(ember()).tabs.should.deep.equal(['Outline', 'Details'])
      assert.strictEqual(find('[data-test-margin]'), null, 'no margin in the document')
      await selectInPage('the same contract', { section: 'summary' })
      await view.canAddComment.should.equal(false)
      assert.notOk(
        kb.backend.requests.some(request =>
          request.startsWith('GET /api/orgs/ember-workbench/threads'),
        ),
        'the app does not load the threads',
      )
    })

    test('/comments says that the comments are off', async function () {
      await visit('/ember-workbench/comments')
      await new FeatureOffHarness(ember()).title.should.equal('Comments are off')
    })
  })

  module('kb.editing off', function (hooks) {
    setupKb(hooks, { flags: flags({ 'kb.editing': false }) })

    test('no note shows: no link, and /notes says that the notes are off', async function () {
      await visit('/ember-workbench/notes')
      await new Bar(ember()).links.should.deep.equal(['Pages', 'Comments'])
      const off = new FeatureOffHarness(ember())
      await off.title.should.equal('Notes are off')
      await off.feature.should.equal('notes')
    })
  })

  module('signed out', function (hooks) {
    setupKb(hooks, { me: null, flags: flags() })

    test('/comments and /notes ask for a user', async function () {
      await visit('/ember-workbench/comments')
      await new FeatureOffHarness(ember()).title.should.equal('Sign in')
      await visit('/ember-workbench/notes')
      await new FeatureOffHarness(ember()).title.should.equal('Sign in')
    })
  })
})
