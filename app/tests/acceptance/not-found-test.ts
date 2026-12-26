// A URL that no route has: the app shows its bar, and the links go to the configured team.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { currentURL, find, visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { setupKb } from '../helpers/kb.ts'
import { AppHeaderHarness } from '../harnesses/app.ts'

module('Acceptance | not found', function (hooks) {
  setupApplicationTest(hooks)
  setupKb(hooks, { flags: { 'kb.viewer-v2': true } })

  test('the app opens on a URL that no route has, and goes on to the team', async function (assert) {
    await visit('/no/such/route')
    assert.strictEqual(currentURL(), '/no/such/route')
    await new AppHeaderHarness(ember()).links.should.deep.equal(['Pages'])
    assert.strictEqual(find('[data-test-nav="pages"]')?.getAttribute('href'), '/ember-workbench')
    await visit('/ember-workbench')
    assert.ok(find('[data-test-workspace-sidebar]'), 'the flags of the team apply then')
  })
})
