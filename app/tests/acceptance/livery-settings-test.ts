// The settings of the team livery at /<org>/settings/livery (PRD Re-skin and Team Livery, FR-12,
// FR-13, FR-14, NFR-4): owners only, the live contrast check, the save, the errors of the
// server on their fields, the logo upload and "Use the repo livery".
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { currentURL, settled, visit } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { setupKb } from '../helpers/kb.ts'
import { audit, computed } from '../helpers/workspace.ts'
import {
  FeatureOffHarness,
  TeamListHarness,
  TeamMenuHarness,
  WorkspaceSidebarHarness,
} from '../harnesses/app.ts'
import { LiverySettingsHarness } from '../harnesses/livery.ts'
import { ACME_LIVERY, PNG_LOGO } from '../../fake/fixtures.ts'
import type LayoutService from 'kb/services/layout'

const ON = { 'kb.team-livery': true }
const REPO = { repo: 'acme/handbook', name: 'Acme Labs', accent: '#2f5bd3', accentDark: '#8fb0ff' }
const URL = '/ember-workbench/settings/livery'

/** The label of the field that has the focus, or ''. */
const focusedLabel = () =>
  ((document.activeElement as HTMLInputElement | null)?.labels?.[0]?.textContent ?? '').trim()

const answer =
  (status: number, body: unknown = null) =>
  () =>
    // No body: no JSON content type, as the answer of a proxy.
    body === null
      ? new Response(null, { status })
      : new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/vnd.api+json' },
        })

/** A file of `size` bytes that starts with `head`. */
const file = (head: Uint8Array, size: number, name: string, type: string) => {
  const bytes = new Uint8Array(Math.max(size, head.length))
  bytes.set(head)
  return new File([bytes], name, { type })
}

module('Acceptance | livery settings', function (hooks) {
  setupApplicationTest(hooks)

  module('an owner', function (hooks) {
    const kb = setupKb(hooks, { flags: ON, owners: ['ana'], repoLivery: REPO })

    test('the team menu opens the settings, which start with the effective livery', async function (assert) {
      await visit('/ember-workbench')
      await new TeamMenuHarness(ember()).open()
      const list = new TeamListHarness(ember())
      await list.canChangeLivery.should.equal(true)
      await list.openLivery()
      assert.strictEqual(currentURL(), URL)
      const form = new LiverySettingsHarness(ember())
      await form.source.should.equal('Now from: the repo acme/handbook')
      await form.value('Team name').should.equal('Acme Labs')
      await form.value('Accent').should.equal('#2f5bd3')
      await form.canUseRepo.should.equal(false)
    })

    test('an accent with too little contrast marks the field and turns Save off (FR-13)', async function () {
      await visit(URL)
      const form = new LiverySettingsHarness(ember())
      await form.fill('Accent', '#7fa2f0')
      await form.invalid('Accent').should.equal('true')
      await form.errors.should.deep.equal(['2.5:1 on white is too low: use a darker accent.'])
      await form.canSave.should.equal(false)
      await form.fill('Accent', '#1d4ed8')
      await form.invalid('Accent').should.equal(null)
      await form.canSave.should.equal(true)
    })

    test('a paper with too little contrast for the text marks the field and turns Save off (FR-13)', async function () {
      await visit(URL)
      const form = new LiverySettingsHarness(ember())
      await form.fill('Paper', '#cccccc')
      await form.invalid('Paper').should.equal('true')
      await form.errors.should.deep.equal([
        '4.2:1 with the muted text #5b5b5b is too low: use a lighter paper.',
      ])
      await form.canSave.should.equal(false)
    })

    test('a save writes the team livery, and the owner sees it at once (FR-12, FR-18)', async function (assert) {
      await visit(URL)
      const form = new LiverySettingsHarness(ember())
      await form.fill('Accent', '#1d4ed8')
      await form.save()
      await form.status.should.equal('Saved.')
      await form.source.should.equal('Now from: this team')
      assert.true(kb.backend.requests.includes('PUT /api/orgs/ember-workbench/livery'))
      assert.strictEqual(kb.backend.livery?.accent, '#1d4ed8')
      assert.strictEqual(computed('html', '--ly-accent'), '#1d4ed8')
      await form.canUseRepo.should.equal(true)
      await form.fill('Accent', '#1e40af')
      // A change removes "Saved.".
      await form.status.should.equal('')
    })

    test('a save that the server refuses with 403, or with a 422 that names no field, shows the message', async function () {
      await visit(URL)
      const form = new LiverySettingsHarness(ember())
      kb.backend.owners.delete('ana')
      await form.save()
      await form.formError.should.equal('Only an owner can change the livery.')
      kb.backend.owners.add('ana')
      kb.backend.overrides.set(
        'PUT /livery',
        answer(422, {
          errors: [{ status: '422', title: 'Not valid', detail: 'The attributes are an object.' }],
        }),
      )
      await form.save()
      await form.formError.should.equal('The attributes are an object.')
    })

    test('the preview shows the draft, and keeps the saved colour for a colour that fails', async function (assert) {
      await visit(URL)
      const form = new LiverySettingsHarness(ember())
      await form.fill('Team name', 'Acme Research')
      await form.previewName.should.equal('Acme Research')
      await form.fill('Accent', '#1d4ed8')
      assert.strictEqual(computed('.kb-livery-preview', '--ly-accent'), '#1d4ed8')
      await form.fill('Accent', '#7fa2f0')
      assert.strictEqual(computed('.kb-livery-preview', '--ly-accent'), '#2f5bd3')
    })

    test('an error of the server shows on its field, and goes away when the field changes', async function (assert) {
      await visit(URL)
      const form = new LiverySettingsHarness(ember())
      await form.fill('Team name', 'Acme​Labs')
      await form.save()
      await form.invalid('Team name').should.equal('true')
      await form.errors.should.deep.equal([
        'Remove the control, zero-width and direction characters from the name.',
      ])
      assert.strictEqual(focusedLabel(), 'Team name', 'the focus goes to the field')
      await form.fill('Team name', 'Acme Labs')
      await form.invalid('Team name').should.equal(null)
    })

    test('a PNG logo shows in the sidebar in place of the mark (FR-14)', async function (assert) {
      await visit(URL)
      const form = new LiverySettingsHarness(ember())
      const logo = file(PNG_LOGO, 40 * 1024, 'logo.png', 'image/png')
      await form.upload(logo)
      await new WorkspaceSidebarHarness(ember()).brandLogo.should.equal('')
      await form.logoError.should.equal('')
      await form.source.should.equal('Now from: this team')
      await form.upload(logo)
      const puts = kb.backend.requests.filter(
        r => r === 'PUT /api/orgs/ember-workbench/livery/logo',
      )
      assert.strictEqual(puts.length, 2, 'the same file can go again')
    })

    test('an owner removes the logo, and the mark comes back (FR-14)', async function (assert) {
      await visit(URL)
      const form = new LiverySettingsHarness(ember())
      const sidebar = new WorkspaceSidebarHarness(ember())
      await form.canRemoveLogo.should.equal(false)
      await form.upload(file(PNG_LOGO, 40 * 1024, 'logo.png', 'image/png'))
      await sidebar.brandLogo.should.equal('')
      await form.canRemoveLogo.should.equal(true)
      await form.removeLogo()
      await sidebar.brandLogo.should.equal(null)
      await sidebar.brandMark.should.equal(await form.value('Mark'))
      await form.canRemoveLogo.should.equal(false)
      assert.true(
        kb.backend.requests.includes('DELETE /api/orgs/ember-workbench/livery/logo'),
        'the server deletes the logo',
      )
      await form.source.should.equal('Now from: this team')
    })

    test('the screen shows the message of the server for a logo that it refuses (FR-14)', async function (assert) {
      await visit(URL)
      const form = new LiverySettingsHarness(ember())
      await form.upload(file(PNG_LOGO, 300 * 1024, 'big.png', 'image/png'))
      await form.logoError.should.equal('Use a file of 256 KB or less.')
      assert.false(
        kb.backend.requests.includes('PUT /api/orgs/ember-workbench/livery/logo'),
        'a large file does not go to the server',
      )
      // The bytes of a JPEG in a file with the name and the type of a PNG.
      await form.upload(file(new Uint8Array([0xff, 0xd8, 0xff]), 1024, 'logo.png', 'image/png'))
      await form.logoError.should.equal('Use a PNG or an SVG file.')
      const svg = new TextEncoder().encode(
        '<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>',
      )
      await form.upload(file(svg, 0, 'logo.svg', 'image/svg+xml'))
      await form.logoError.should.equal('The SVG has a script element. Remove it and upload again.')
      await new WorkspaceSidebarHarness(ember()).brandLogo.should.equal(null)
      // A 415 with no JSON body, as a proxy can send it.
      kb.backend.overrides.set('PUT /livery/logo', answer(415))
      await form.upload(file(PNG_LOGO, 1024, 'logo.png', 'image/png'))
      await form.logoError.should.equal('Use a PNG or an SVG file.')
    })

    test('axe finds no violation with a contrast error, in the light and the dark theme (NFR-4)', async function (assert) {
      await visit(URL)
      const form = new LiverySettingsHarness(ember())
      await form.fill('Accent', '#7fa2f0')
      await form.invalid('Accent').should.equal('true')
      assert.deepEqual(await audit(), [], 'light')
      ;(this.owner.lookup('service:layout') as LayoutService).toggleTheme()
      await settled()
      assert.deepEqual(await audit(), [], 'dark')
    })
  })

  module('an owner with a team livery', function (hooks) {
    const kb = setupKb(hooks, { flags: ON, owners: ['ana'], repoLivery: REPO, livery: ACME_LIVERY })

    test('"Use the repo livery" deletes the team livery (FR-12)', async function (assert) {
      await visit(URL)
      const form = new LiverySettingsHarness(ember())
      await form.source.should.equal('Now from: this team')
      await form.useRepo()
      await form.source.should.equal('Now from: the repo acme/handbook')
      assert.true(kb.backend.requests.includes('DELETE /api/orgs/ember-workbench/livery'))
      assert.strictEqual(kb.backend.livery, null)
      await form.canUseRepo.should.equal(false)
      assert.true(
        document.activeElement?.hasAttribute('data-test-livery-source'),
        'the focus goes to the source line',
      )
    })
  })

  module('an owner of a team with no repo livery', function (hooks) {
    setupKb(hooks, { flags: ON, owners: ['ana'], livery: ACME_LIVERY })

    test('"Use the repo livery" gives the Lumberyard default', async function () {
      await visit(URL)
      const form = new LiverySettingsHarness(ember())
      await form.useRepo()
      await form.source.should.equal('Now from: the Lumberyard default')
      await form.value('Team name').should.equal('Lumberyard')
    })
  })

  module('an owner when the livery does not load', function (hooks) {
    const kb = setupKb(hooks, { flags: ON, owners: ['ana'], livery: ACME_LIVERY })

    test('the screen says so, and has no form that could save the Lumberyard values', async function () {
      kb.backend.overrides.set('GET /livery', answer(500))
      await visit(URL)
      await new FeatureOffHarness(ember()).title.should.equal('The livery did not load')
      await new LiverySettingsHarness(ember()).should.be.absent()
    })
  })

  module('an editor', function (hooks) {
    setupKb(hooks, { flags: ON, repoLivery: REPO })

    test('the team menu has no settings item, and the route says that only owners can change the livery (FR-12)', async function () {
      await visit('/ember-workbench')
      await new TeamMenuHarness(ember()).open()
      await new TeamListHarness(ember()).canChangeLivery.should.equal(false)
      await visit(URL)
      const off = new FeatureOffHarness(ember())
      await off.title.should.equal('Only owners')
      await off.feature.should.equal('livery')
      await new LiverySettingsHarness(ember()).should.be.absent()
    })
  })

  module('the livery flag off', function (hooks) {
    setupKb(hooks, { flags: {}, owners: ['ana'] })

    test('the team menu has no settings item, and the route says that the livery is off', async function () {
      await visit('/ember-workbench')
      await new TeamMenuHarness(ember()).open()
      await new TeamListHarness(ember()).canChangeLivery.should.equal(false)
      await visit(URL)
      await new FeatureOffHarness(ember()).title.should.equal('The team livery is off')
    })
  })
})
