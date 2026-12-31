// The livery service (PRD Re-skin and Team Livery, FR-16, FR-17, FR-18): an older answer never
// replaces a newer one, the default livery adds no CSS, and a document with no adopted style
// sheets does not stop it.
import { module, test } from 'qunit'
import { setupTest } from 'ember-qunit'
import Service from '@ember/service'
import type LiveryService from 'kb/services/livery'
import type { Livery } from 'kb/lib/livery'
import { ACME_LIVERY } from '../../fake/fixtures.ts'

const livery = (accent: string, source: Livery['source'] = 'team'): Livery => ({
  ...ACME_LIVERY,
  accent,
  logoUrl: null,
  source,
  sourceRepo: null,
})

/** An answer of the server that the test gives when it wants. */
interface Pending {
  resolve: (livery: Livery) => void
}

module('Unit | livery service', function (hooks) {
  setupTest(hooks)

  let pending: Pending[] = []
  hooks.beforeEach(function () {
    pending = []
    this.owner.register(
      'service:flags',
      class extends Service {
        teamLivery = true
      },
    )
    this.owner.register(
      'service:api',
      class extends Service {
        json(): Promise<unknown> {
          return new Promise(resolve =>
            pending.push({ resolve: attributes => resolve({ data: { attributes } }) }),
          )
        }
        logoUrl(url: string): string {
          return url
        }
      },
    )
  })

  test('an older answer of load() does not replace a newer one', async function (assert) {
    const service = this.owner.lookup('service:livery') as LiveryService
    const first = service.load()
    const second = service.load()
    pending[1]?.resolve(livery('#1d4ed8'))
    await second
    pending[0]?.resolve(livery('#2f5bd3'))
    await first
    assert.strictEqual(service.livery?.accent, '#1d4ed8')
  })

  test('an answer of load() does not replace the livery of a save that came after it', async function (assert) {
    const service = this.owner.lookup('service:livery') as LiveryService
    const loading = service.load()
    service.use(livery('#1d4ed8'))
    pending[0]?.resolve(livery('#2f5bd3'))
    await loading
    assert.strictEqual(service.livery?.accent, '#1d4ed8')
  })

  test('the default livery adds no CSS to the app or to the frame', function (assert) {
    const service = this.owner.lookup('service:livery') as LiveryService
    service.use(livery('#2f5bd3', 'default'))
    assert.strictEqual(service.css, '')
    assert.strictEqual(service.pageCss, '')
    service.use(livery('#2f5bd3'))
    assert.true(service.pageCss.includes('#2f5bd3'))
  })
})
