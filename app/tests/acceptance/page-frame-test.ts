// The page in the frame with its real sandbox: an origin of its own. The other tests give the page
// the origin of the test (helpers/kb.ts).
import { visit } from '@ember/test-helpers'
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import ApiService from 'kb/services/api'
import { fakeApi } from '../../fake/api.ts'
import { CODEGEN } from '../../fake/fixtures.ts'
import { eventually, setupKb } from '../helpers/kb.ts'
import { pageEvent } from 'kb/lib/frame-messages'

module('Acceptance | the sandbox of the page', function (hooks) {
  setupApplicationTest(hooks)
  const kb = setupKb(hooks)

  test('the page works with no access to the app', async function (assert) {
    this.owner.register('service:api', fakeApi(kb.backend))
    const events: string[] = []
    const listen = (event: MessageEvent) => {
      const ours = pageEvent(event.data)
      if (ours) events.push(`${ours.type} from ${event.origin}`)
    }
    window.addEventListener('message', listen)
    try {
      await visit(`/ember-workbench/p/${CODEGEN}`)
      const frame = document.querySelector<HTMLIFrameElement>('[data-test-page-frame]')
      assert.strictEqual(frame?.getAttribute('sandbox'), new ApiService(this.owner).frameSandbox)
      assert.false(frame?.sandbox.contains('allow-same-origin'))
      assert.false(frame?.sandbox.contains('allow-top-navigation'))
      const ready = () => document.querySelector('[data-test-page-frame-box]')
      await eventually(
        () => (events.length ? ready()?.getAttribute('data-ready') : null),
        value => value === 'true',
      )
      assert.strictEqual(ready()?.getAttribute('data-ready'), 'true', 'the runtime of the page')
      assert.deepEqual(events, ['loaded from null'], 'our script')
      assert.strictEqual(frame?.contentDocument, null)
    } finally {
      window.removeEventListener('message', listen)
    }
  })
})
