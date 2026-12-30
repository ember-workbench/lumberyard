// A change of person with no page load: a host app can sign a person out, and another person in,
// while the engine stays in memory. The live client is of the first person, so the app loads again.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { visit } from '@ember/test-helpers'
import { setupKb } from '../helpers/kb.ts'
import type FlagsService from 'kb/services/flags'
import { ANA, BEN } from '../../fake/fixtures.ts'
import type { KbUser } from 'kb/services/session'
import type SessionService from 'kb/services/session'

module('Acceptance | a change of person', function (hooks) {
  setupApplicationTest(hooks)
  const kb = setupKb(hooks, { me: ANA })

  const changes: [string, KbUser | null, string[]][] = [
    ['another person', BEN, ['/']],
    ['nobody', null, ['/']],
    ['the same person', ANA, []],
  ]
  for (const [who, me, reloads] of changes)
    test(`the server names ${who}`, async function (assert) {
      await visit('/ember-workbench')
      const session = this.owner.lookup('service:session') as SessionService
      kb.backend.me = me
      await session.load()
      assert.deepEqual(kb.backend.reloads, reloads)
      assert.strictEqual(session.user?.id, reloads.length ? undefined : ANA.id)
    })

  // A person comes back to the engine: it reads the user and the flags again.
  const failures: [string, () => Promise<Response>][] = [
    ['the network is off', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the server answers 503', () => Promise.resolve(new Response(null, { status: 503 }))],
  ]
  for (const [when, fetch] of failures)
    test(`${when}: the person stays signed in, with the same flags`, async function (assert) {
      await visit('/ember-workbench')
      const session = this.owner.lookup('service:session') as SessionService
      const flags = this.owner.lookup('service:flags') as FlagsService
      assert.true(flags.comments)
      const real = kb.backend.fetch
      kb.backend.fetch = fetch
      try {
        await session.load()
        await flags.load()
      } finally {
        kb.backend.fetch = real
      }
      assert.strictEqual(session.user?.id, ANA.id)
      assert.true(session.canEdit)
      assert.true(flags.comments)
      assert.deepEqual(kb.backend.reloads, [])
    })
})
