// The team livery in the workspace and in the pages of the frame (PRD Re-skin and Team Livery,
// FR-16, FR-17, FR-18), behind the flag `kb.team-livery`, which needs `kb.viewer-v2`.
import { module, test } from 'qunit'
import { setupApplicationTest } from 'ember-qunit'
import { settled, visit } from '@ember/test-helpers'
import { eventually } from '../helpers/kb.ts'
import { ember } from '@harnessed-ts/ember'
import { setupKb } from '../helpers/kb.ts'
import { pageDocument, painted } from '../helpers/frame.ts'
import { audit } from '../helpers/workspace.ts'
import { WorkspaceSidebarHarness } from '../harnesses/app.ts'
import { PageViewHarness } from '../harnesses/page.ts'
import { ACME_LIVERY, BEN, CODEGEN, ONE_CONTRACT, PNG_LOGO } from '../../fake/fixtures.ts'
import { LAYOUT_KEYS } from 'kb/services/layout'
import type LayoutService from 'kb/services/layout'
import LiveryService from 'kb/services/livery'
import type { FakeBackend } from '../../fake/backend.ts'

const root = () => document.documentElement
const token = (element: Element, name: string) =>
  getComputedStyle(element).getPropertyValue(name).trim()
const ON = { 'kb.viewer-v2': true, 'kb.team-livery': true }
const liveryRequests = (requests: string[]) => requests.filter(r => r.includes('/livery'))
const liveryStyle = () => document.querySelector('style[data-kb-livery]')

/** The CSS text of the rule of the open threads in the highlight sheet of the page. */
const threadRule = (doc: Document) =>
  [...doc.adoptedStyleSheets]
    .flatMap(sheet => [...sheet.cssRules])
    .map(rule => rule.cssText)
    .find(text => text.includes('::highlight(kb-thread)')) ?? ''

/** True when a CSS text has the colour `hex`, as hex or as `rgb()` numbers. */
const hasColour = (text: string, hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
  return text.includes(hex) || text.includes(`${r}, ${g}, ${b}`)
}

/** The computed background colour of a probe element with `value`: one form for each colour. */
const background = (value: string) => {
  const probe = document.createElement('div')
  probe.style.backgroundColor = value
  document.body.append(probe)
  const colour = getComputedStyle(probe).backgroundColor
  probe.remove()
  return colour
}

/** True when two colours have the same numbers, to 0.001: the browser rounds them. */
const near = (a: string, b: string) => {
  const numbers = (colour: string) => (colour.match(/-?[\d.]+/g) ?? []).map(Number)
  const [x, y] = [numbers(a), numbers(b)]
  return x.length === y.length && x.every((n, i) => Math.abs(n - (y[i] ?? NaN)) < 0.001)
}

/** A thread on a passage of the summary of the codegen page. */
const seedThread = (backend: FakeBackend) =>
  backend.seedThread({
    page: CODEGEN,
    anchor: { section: 'summary', exact: 'the schemas, the enums and the validators' },
    author: BEN,
    comments: [{ author: BEN, body: 'All three?' }],
  })

module('Acceptance | team livery', function (hooks) {
  setupApplicationTest(hooks)

  module('the livery flag without the workspace', function (hooks) {
    const kb = setupKb(hooks, { flags: { 'kb.team-livery': true }, livery: ACME_LIVERY })

    test('the app does not read the livery, and keeps its colours', async function (assert) {
      await visit('/ember-workbench')
      assert.deepEqual(liveryRequests(kb.backend.requests), [])
      assert.strictEqual(liveryStyle(), null, 'no livery style')
    })
  })

  module('the workspace without the livery flag', function (hooks) {
    const kb = setupKb(hooks, { flags: { 'kb.viewer-v2': true }, livery: ACME_LIVERY })

    test('the sidebar shows Lumberyard, and the app does not read the livery', async function (assert) {
      await visit('/ember-workbench')
      await new WorkspaceSidebarHarness(ember()).brandName.should.equal('Lumberyard')
      assert.deepEqual(liveryRequests(kb.backend.requests), [])
      assert.strictEqual(token(root(), '--ly-accent'), '#8a5a2b')
    })
  })

  module('both flags on', function (hooks) {
    const kb = setupKb(hooks, { flags: ON, livery: ACME_LIVERY })

    test('the workspace uses the accent and the paper of the team in the light theme (FR-16)', async function (assert) {
      await visit('/ember-workbench')
      assert.strictEqual(token(root(), '--ly-accent'), '#2f5bd3')
      assert.strictEqual(token(root(), '--ly-paper'), '#f2f4f8')
      assert.true(
        token(root(), '--ly-highlight').includes('#2f5bd3'),
        'a highlight from the accent',
      )
      const sidebar = new WorkspaceSidebarHarness(ember())
      await sidebar.brandName.should.equal('Acme Labs')
      await sidebar.brandMark.should.equal('AL')
      await sidebar.brandLogo.should.equal(null)
      await sidebar.hasBrandButton('Acme Labs Ember Workbench').should.equal(true)
    })

    test('in the dark theme, the active tree row uses the dark accent #8fb0ff (FR-16)', async function (assert) {
      localStorage.setItem(LAYOUT_KEYS.theme, 'dark')
      await visit(`/ember-workbench/p/${CODEGEN}`)
      const row = document.querySelector('.kb-tree--side [aria-current="page"]')
      assert.ok(row, 'the active row')
      assert.strictEqual(token(row as Element, '--ly-accent'), '#8fb0ff')
      assert.strictEqual(token(root(), '--ly-paper'), '#141416', 'the dark paper stays')
    })

    test('the page in the frame gets the accent and the paper of the team; the page file does not change (FR-17)', async function (assert) {
      await visit(`/ember-workbench/p/${CODEGEN}`)
      await new PageViewHarness(ember()).isReady.should.equal(true)
      const doc = await pageDocument()
      assert.strictEqual(token(doc.documentElement, '--accent'), '#2f5bd3')
      assert.strictEqual(token(doc.documentElement, '--paper'), '#f2f4f8')
      assert.strictEqual(doc.querySelectorAll('style').length, 1, 'no new element in the page')
      doc.documentElement.dataset['theme'] = 'dark'
      assert.strictEqual(token(doc.documentElement, '--accent'), '#8fb0ff', 'a dark page')
    })

    test('the highlights in the frame take a livery that comes after the page painted, and the theme', async function (assert) {
      seedThread(kb.backend)
      await visit(`/ember-workbench/p/${CODEGEN}`)
      await eventually(
        () => painted('kb-thread'),
        list => list.length === 1,
      )
      const doc = await pageDocument()
      assert.true(hasColour(threadRule(doc), '#2f5bd3'), threadRule(doc))
      kb.backend.livery = { ...ACME_LIVERY, accent: '#1d4ed8' }
      await (this.owner.lookup('service:livery') as LiveryService).load()
      await settled()
      assert.true(hasColour(threadRule(doc), '#1d4ed8'), threadRule(doc))
      ;(this.owner.lookup('service:layout') as LayoutService).toggleTheme()
      await settled()
      assert.true(hasColour(threadRule(doc), '#8fb0ff'), threadRule(doc))
    })

    test('a member sees a new accent on the next page load (FR-18)', async function (assert) {
      await visit(`/ember-workbench/p/${CODEGEN}`)
      assert.strictEqual(token(root(), '--ly-accent'), '#2f5bd3')
      kb.backend.livery = { ...ACME_LIVERY, accent: '#1d4ed8' }
      await visit(`/ember-workbench/p/${ONE_CONTRACT}`)
      assert.strictEqual(token(root(), '--ly-accent'), '#1d4ed8')
      await new PageViewHarness(ember()).isReady.should.equal(true)
      assert.strictEqual(token((await pageDocument()).documentElement, '--accent'), '#1d4ed8')
    })

    test('axe finds no violation on a page with the livery, in both themes', async function (assert) {
      await visit(`/ember-workbench/p/${CODEGEN}`)
      await new PageViewHarness(ember()).isReady.should.equal(true)
      const layout = this.owner.lookup('service:layout') as LayoutService
      assert.deepEqual(await audit(), [], 'light')
      layout.toggleTheme()
      await settled()
      assert.deepEqual(await audit(), [], 'dark')
    })
  })

  module('a team with a logo', function (hooks) {
    setupKb(hooks, { flags: ON, livery: { ...ACME_LIVERY, logo: PNG_LOGO } })

    test('the sidebar shows the logo as an img, and the link has the team name once (FR-16)', async function (assert) {
      await visit('/ember-workbench')
      const sidebar = new WorkspaceSidebarHarness(ember())
      await sidebar.brandLogo.should.equal('')
      await sidebar.hasBrandButton('Acme Labs Ember Workbench').should.equal(true)
      await sidebar.brandMark.should.equal('')
      const img = document.querySelector('[data-test-brand-logo]')
      assert.strictEqual(img?.tagName, 'IMG')
    })
  })

  module('a team with no livery data', function (hooks) {
    const kb = setupKb(hooks, { flags: ON })

    test('the default livery keeps the brand and the colours of Lumberyard', async function (assert) {
      await visit('/ember-workbench')
      assert.true(liveryRequests(kb.backend.requests).length > 0)
      assert.strictEqual(token(root(), '--ly-accent'), '#8a5a2b')
      const sidebar = new WorkspaceSidebarHarness(ember())
      await sidebar.brandName.should.equal('Lumberyard')
      await sidebar.brandMark.should.equal('')
      assert.strictEqual(liveryStyle(), null, 'no livery style')
      const [found, reskin] = [
        background('var(--ly-highlight)'),
        background('color-mix(in oklab, #f0b35a 35%, transparent)'),
      ]
      assert.true(near(found, reskin), `the highlight of the re-skin: ${found}`)
    })
  })

  module('a reader who is not signed in (FR-15)', function (hooks) {
    setupKb(hooks, { flags: ON, me: null, livery: ACME_LIVERY })

    test('gets the livery of the team', async function (assert) {
      await visit('/ember-workbench')
      assert.strictEqual(token(root(), '--ly-accent'), '#2f5bd3')
      await new WorkspaceSidebarHarness(ember()).brandName.should.equal('Acme Labs')
    })
  })

  module('a livery that cannot go into the page', function (hooks) {
    const kb = setupKb(hooks, { flags: ON, livery: ACME_LIVERY })

    test('does not stop the page: the frame gives its document, and the highlights show', async function (assert) {
      this.owner.register(
        'service:livery',
        class extends LiveryService {
          applyTo(): void {
            throw new Error('No adopted style sheets in this browser.')
          }
        },
      )
      seedThread(kb.backend)
      await visit(`/ember-workbench/p/${CODEGEN}`)
      const list = await eventually(
        () => painted('kb-thread'),
        found => found.length === 1,
      )
      assert.deepEqual(list, ['the schemas, the enums and the validators'])
    })
  })
})
