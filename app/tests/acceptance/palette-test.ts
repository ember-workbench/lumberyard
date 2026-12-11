// The command palette (`components/palette.gts`): the search over the index, and the commands.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { click, currentURL, fillIn, findAll, visit, waitFor } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { eventually, setupKb } from '../helpers/kb.ts'
import { PageViewHarness } from '../harnesses/page.ts'
import { OFFLINE } from '../../fake/fixtures.ts'

/** The labels of the items of the open palette. */
const labels = () =>
  findAll('[data-test-scribe-item-label]').map(label => label.textContent?.trim() ?? '')

/** Opens the palette, types `text` and waits for an item with `label`. */
async function find(text: string, label: string): Promise<string[]> {
  await click('[data-test-palette-open]')
  await fillIn('[data-test-scribe-palette] input', text)
  return eventually(labels, list => list.includes(label), 2000)
}

module('Acceptance | palette', function (hooks) {
  setupApplicationTest(hooks)
  setupKb(hooks)

  test('a page of the index opens from the palette', async function (assert) {
    await visit('/ember-workbench')
    const list = await find('offline', 'Offline writes that always arrive')
    const at = list.indexOf('Offline writes that always arrive')
    assert.true(at >= 0, 'the search finds the page')
    await click(findAll('[data-test-scribe-item-label]')[at] as Element)
    assert.strictEqual(currentURL(), `/ember-workbench/p/${OFFLINE}`)
  })

  test('a section of a page opens from the palette, at the section', async function (assert) {
    await visit('/ember-workbench')
    const list = await find('write queue', 'The write queue')
    await click(
      findAll('[data-test-scribe-item-label]')[list.indexOf('The write queue')] as Element,
    )
    assert.strictEqual(currentURL(), `/ember-workbench/p/${OFFLINE}?section=queue`)
    const view = new PageViewHarness(ember())
    await view.isReady.should.equal(true)
    await view.frame.went.should.equal('queue')
  })

  test('the palette says when nothing matches', async function (assert) {
    await visit('/ember-workbench')
    await click('[data-test-palette-open]')
    await fillIn('[data-test-scribe-palette] input', 'zzzzqqq')
    await waitFor('[data-test-scribe-palette-empty]')
    assert.deepEqual(labels(), [])
  })

  test('the palette finds the pages when the app opened on a URL with no team', async function (assert) {
    await visit('/no/such/route')
    await visit('/ember-workbench')
    const list = await find('offline', 'Offline writes that always arrive')
    assert.true(list.includes('Offline writes that always arrive'), list.join(', '))
  })

  test('the commands are those that the user can run', async function (assert) {
    await visit('/ember-workbench')
    await click('[data-test-palette-open]')
    assert.deepEqual(labels(), ['Go to page', 'New note', 'Open comments', 'Sign out'])
    await click(findAll('[data-test-scribe-item-label]')[1] as Element)
    assert.strictEqual(currentURL(), '/ember-workbench/notes/new')
    await click('[data-test-palette-open]')
    await click(
      findAll('[data-test-scribe-item-label]')[labels().indexOf('Open comments')] as Element,
    )
    assert.strictEqual(currentURL(), '/ember-workbench/comments')
  })

  module('signed out, with the comments and the notes off', function (hooks) {
    setupKb(hooks, { me: null, flags: { 'kb.comments': false, 'kb.editing': false } })

    test('the palette has the search and the sign-in', async function (assert) {
      await visit('/ember-workbench')
      await click('[data-test-palette-open]')
      assert.deepEqual(labels(), ['Go to page', 'Sign in with GitHub'])
    })
  })
})
