// The host of the app (kb/lib/host): the prefix of the server paths, the root of the URLs, and the
// sign-in and the sign-out. Lumberyard alone has no prefix. A host app that mounts the engine has.
import { module, test } from 'qunit'
import { setupTest } from 'ember-qunit'
import type { LumberyardHost } from 'kb/lib/host'
import type ApiService from 'kb/services/api'
import type SessionService from 'kb/services/session'

module('Unit | host', function (hooks) {
  setupTest(hooks)

  let realFetch: typeof fetch
  let requests: string[]
  let signOuts: number

  hooks.beforeEach(function () {
    realFetch = window.fetch
    requests = []
    signOuts = 0
    window.fetch = input => {
      requests.push(String(input))
      return Promise.resolve(new Response(null, { status: 204 }))
    }
  })

  hooks.afterEach(function () {
    window.fetch = realFetch
  })

  module('Lumberyard alone', function () {
    test('the server has no prefix, and the sign-in is on the server', function (assert) {
      const api = this.owner.lookup('service:api') as ApiService
      const session = this.owner.lookup('service:session') as SessionService
      assert.strictEqual(api.frameUrl('a/b c'), '/api/orgs/ember-workbench/pages/a/b%20c?kb=1')
      assert.strictEqual(api.socketUrl, `ws://${location.host}/dovetail/ws`)
      assert.strictEqual(api.teamUrl('acme-labs'), '/acme-labs')
      assert.strictEqual(session.signInUrl, '/auth/github')
      assert.strictEqual(session.signInLabel, 'Sign in with GitHub')
      assert.strictEqual(session.home, 'ember-workbench')
      assert.deepEqual(api.dovetailOptions(), { dbName: 'dovetail' }, 'the writes that wait stay')
    })
  })

  module('in a host app', function (hooks) {
    hooks.beforeEach(function () {
      const host: LumberyardHost = {
        api: '/api/lumberyard',
        root: '/lumberyard/',
        signInUrl: '/sign-in',
        team: 'acme-labs',
        signOut: () => {
          signOuts++
          return Promise.resolve()
        },
      }
      this.owner.register('service:lumberyard-host', host, { instantiate: false })
    })

    test('each URL of the server starts with the prefix of the host', async function (assert) {
      const api = this.owner.lookup('service:api') as ApiService
      await api.json('/api/me')
      await api.pageHtml('a/b')
      assert.deepEqual(requests, [
        '/api/lumberyard/api/me',
        '/api/lumberyard/api/orgs/ember-workbench/pages/a/b?kb=1',
      ])
      assert.strictEqual(
        api.frameUrl('a/b'),
        '/api/lumberyard/api/orgs/ember-workbench/pages/a/b?kb=1',
      )
      assert.strictEqual(api.logoUrl('/api/livery/logo/1'), '/api/lumberyard/api/livery/logo/1')
      assert.strictEqual(api.socketUrl, `ws://${location.host}/api/lumberyard/dovetail/ws`)
    })

    test('the local data has a name of its own in the origin of the host', function (assert) {
      const api = this.owner.lookup('service:api') as ApiService
      assert.deepEqual(api.dovetailOptions(), { dbName: 'lumberyard' })
    })

    test('a guest goes to the team of the host', function (assert) {
      const session = this.owner.lookup('service:session') as SessionService
      assert.strictEqual(session.home, 'acme-labs')
    })

    test('a team is under the root of the host', function (assert) {
      const api = this.owner.lookup('service:api') as ApiService
      assert.strictEqual(api.teamUrl('a b'), '/lumberyard/a%20b')
    })

    test('the host does the sign-in and the sign-out', async function (assert) {
      const session = this.owner.lookup('service:session') as SessionService
      assert.strictEqual(session.signInUrl, '/sign-in')
      assert.strictEqual(session.signInLabel, 'Sign in')
      assert.false(session.devLogin, 'a host with no dev sign-in')
      await session.signOut()
      assert.strictEqual(signOuts, 1)
      assert.deepEqual(requests, [], 'Lumberyard sends no sign-out of its own')
    })
  })
})
