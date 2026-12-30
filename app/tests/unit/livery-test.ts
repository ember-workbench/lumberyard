// The rules of the team livery in the app (PRD Re-skin and Team Livery, FR-13, FR-16, FR-17):
// the colour check, the contrast, and the CSS that the app and the frame get. The CSS comes only
// from the colours that pass the check (the security review of the livery).
import { module, test } from 'qunit'
import { appCss, checkDraft, colour, contrast, frameCss, logoSrc } from 'kb/lib/livery'
import { ACME_LIVERY } from '../../fake/fixtures.ts'

module('Unit | livery', function () {
  test('a colour is #rrggbb; it comes back in lower case, and each other value is null', function (assert) {
    assert.strictEqual(colour('#2F5BD3'), '#2f5bd3')
    for (const bad of ['#fff', 'red', '#2f5bd3;}', '#2f5bd3 ', 'url(x)', '', null, 7])
      assert.strictEqual(colour(bad), null, String(bad))
  })

  test('the contrast of two colours is the WCAG ratio', function (assert) {
    assert.strictEqual(Math.round(contrast('#000000', '#ffffff')), 21)
    assert.true(contrast('#2f5bd3', '#ffffff') >= 4.5, 'the Acme accent passes on white')
    assert.true(contrast('#7fa2f0', '#ffffff') < 4.5, 'a light blue fails on white')
  })

  test('the app CSS sets the accent and the paper in the light theme, and the dark accent in the dark theme (FR-16)', function (assert) {
    const css = appCss(ACME_LIVERY)
    assert.true(
      css.includes(
        "[data-kb-workspace]:is(:root, *)[data-theme='light']{--ly-accent:#2f5bd3;--ly-paper:#f2f4f8}",
      ),
    )
    assert.true(
      css.includes("[data-kb-workspace]:is(:root, *)[data-theme='dark']{--ly-accent:#8fb0ff}"),
    )
    assert.true(css.includes('--ly-highlight:'), 'the highlight comes from the accent')
  })

  test('the frame CSS sets --accent and --paper, and the dark accent for a dark page (FR-17)', function (assert) {
    const css = frameCss(ACME_LIVERY)
    assert.true(css.includes(':root{--accent:#2f5bd3;--paper:#f2f4f8'))
    assert.true(css.includes(':root[data-theme="dark"]{--accent:#8fb0ff'))
    assert.true(css.includes('@media (prefers-color-scheme:dark){:root:not([data-theme="light"])'))
  })

  test('a colour that fails the check is dropped from the CSS, and the name and the mark are never in it', function (assert) {
    const evil = {
      ...ACME_LIVERY,
      name: '}body{display:none',
      mark: '</style>',
      accent: '#2f5bd3;}*{color:red',
      paper: 'red',
    }
    for (const css of [appCss(evil), frameCss(evil)]) {
      assert.false(css.includes('red'), css)
      assert.false(css.includes('display'), css)
      assert.false(css.includes('</style>'), css)
      assert.true(css.includes('#8fb0ff'), 'the good colour stays')
    }
    assert.strictEqual(appCss({ ...evil, accentDark: 'x' }), '', 'no good colour: no CSS')
  })

  test('the logo is a URL of the server, or null', function (assert) {
    const hash = 'a'.repeat(64)
    assert.strictEqual(
      logoSrc(`/api/orgs/acme/livery/logo/${hash}`),
      `/api/orgs/acme/livery/logo/${hash}`,
    )
    assert.strictEqual(logoSrc(`/api/livery/logo/${hash}`), `/api/livery/logo/${hash}`)
    for (const bad of [
      null,
      'javascript:alert(1)',
      `https://evil.test/api/livery/logo/${hash}`,
      `//evil.test/api/livery/logo/${hash}`,
      'data:image/svg+xml,<svg onload=alert(1)>',
      `/api/livery/logo/${hash}?x=1`,
    ])
      assert.strictEqual(logoSrc(bad), null, String(bad))
  })

  test('the check of a draft passes the Acme livery', function (assert) {
    assert.deepEqual(checkDraft(ACME_LIVERY), {})
  })

  test('an accent with too little contrast fails with its ratio, and says to use a darker accent (FR-13)', function (assert) {
    const issues = checkDraft({ ...ACME_LIVERY, accent: '#7fa2f0' })
    assert.deepEqual(Object.keys(issues), ['accent'])
    assert.strictEqual(issues['accent'], '2.5:1 on white is too low: use a darker accent.')
    assert.strictEqual(
      checkDraft({ ...ACME_LIVERY, accentDark: '#2f5bd3' })['accentDark'],
      '2.7:1 on #1f1f23 is too low: use a lighter dark accent.',
    )
  })

  test('the check of a draft refuses an empty name, a long mark and a colour that is not #rrggbb', function (assert) {
    assert.deepEqual(
      checkDraft({ name: ' ', mark: 'ABCD', accent: 'blue', accentDark: '', paper: '#fff' }),
      {
        name: 'Give the team a name of 1 to 40 characters.',
        mark: 'The mark has 1 to 3 letters or digits.',
        accent: 'Use a colour as #rrggbb.',
        accentDark: 'Use a colour as #rrggbb.',
        paper: 'Use a colour as #rrggbb.',
      },
    )
  })

  test('the CSS of the preview is scoped to the preview element', function (assert) {
    const css = appCss(ACME_LIVERY, '.kb-livery-preview')
    assert.true(
      css.includes(
        "[data-kb-workspace]:is(:root, *)[data-theme='light'] .kb-livery-preview{--ly-accent:#2f5bd3;--ly-paper:#f2f4f8}",
      ),
    )
    assert.true(css.includes('[data-kb-workspace]:is(:root, *) .kb-livery-preview{--ly-highlight:'))
  })

  test('a paper with too little contrast for the muted text fails, and says to use a lighter paper (FR-13)', function (assert) {
    assert.deepEqual(checkDraft({ ...ACME_LIVERY, paper: '#cccccc' }), {
      paper: '4.2:1 with the muted text #5b5b5b is too low: use a lighter paper.',
    })
  })

  test('the team part of a logo path has letters, digits, dots, hyphens and underscores only', function (assert) {
    const hash = 'b'.repeat(64)
    assert.strictEqual(
      logoSrc(`/api/orgs/acme_labs.v-2/livery/logo/${hash}`),
      `/api/orgs/acme_labs.v-2/livery/logo/${hash}`,
    )
    for (const org of ['ac%20me', 'ac me', 'a"b', "a'b", 'a(b)'])
      assert.strictEqual(logoSrc(`/api/orgs/${org}/livery/logo/${hash}`), null, org)
  })
})
