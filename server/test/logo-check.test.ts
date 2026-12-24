// The check of a logo (PRD Re-skin and Team Livery, FR-14, NFR-5, DEC-6): the type, the size, and
// the SVG allowlist with a test set of attack files. Each attack must give 422 or 415, never ok.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { LOGO_MAX, checkLogo } from '../src/logo-check.ts'

const SVG = 'image/svg+xml'
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const utf8 = (text: string) => new TextEncoder().encode(text)
const svg = (body: string, attributes = '') =>
  utf8(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"${attributes}>${body}</svg>`)
/** A PNG of `size` bytes: the magic bytes, then an IHDR chunk with the width and the height. */
const png = (size = 64, width = 32, height = 32) => {
  const bytes = new Uint8Array(size)
  bytes.set(PNG_MAGIC)
  const view = new DataView(bytes.buffer)
  view.setUint32(8, 13)
  bytes.set(utf8('IHDR'), 12)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}

/** The safe logos: as a design tool exports them, with no editor data. */
const SAFE: Record<string, string> = {
  'a plain path': '<path d="M0 0h32v32H0z" fill="#2f5bd3"/>',
  'a gradient by id': `<defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#fff"/>
    <stop offset="1" stop-color="#000"/></linearGradient></defs><rect width="32" height="32" fill="url(#g)"/>`,
  'an inner use with xlink': `<defs><circle id="dot" r="4"/></defs>
    <use xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="#dot" x="8" y="8"/><use href="#dot"/>`,
  'a style element with classes': `<style>.a { fill: #2f5bd3; } .b { fill: url(#g) }</style>
    <rect class="a" width="8" height="8"/>`,
  'a style in CDATA': '<style><![CDATA[ .a { fill: red } ]]></style><title>Acme</title>',
  'common CSS functions': `<g transform="translate(2 2) rotate(45) scale(0.5) matrix(1 0 0 1 0 0)">
    <rect fill="rgb(47, 91, 211)" style="stroke: hsl(0, 0%, 0%); stroke-width: calc(1px + 1px)"/></g>
    <text font-family="'Helvetica Neue', sans-serif">AL</text>`,
  'a text and a comment': '<!-- the mark --><text x="4" y="20" font-family="serif">AL</text>',
  'a filter': `<filter id="f"><feGaussianBlur stdDeviation="1"/></filter>
    <g filter="url(#f)" style="opacity: 0.5"><rect width="4" height="4"/></g>`,
}

/** The attacks, and a part of the message that must name what to remove. */
const ATTACKS: [string, string, string][] = [
  ['a script element', '<script>alert(1)</script>', 'a script element'],
  [
    'a script with a prefix',
    '<x:script xmlns:x="http://www.w3.org/2000/svg">alert(1)</x:script>',
    'script',
  ],
  [
    'an HTML script',
    '<h:script xmlns:h="http://www.w3.org/1999/xhtml">alert(1)</h:script>',
    'script',
  ],
  ['an onload attribute', '<rect onload="alert(1)"/>', 'the attribute onload'],
  ['an onclick with a capital', '<rect ONCLICK="alert(1)"/>', 'ONCLICK'],
  [
    'a foreignObject',
    '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>',
    'a foreignObject element',
  ],
  ['a javascript: href on a link', '<a href="javascript:alert(1)"><rect/></a>', 'an a element'],
  ['a javascript: href on use', '<use href="javascript:alert(1)"/>', 'href'],
  ['an encoded javascript: href', '<use href="java&#x73;cript:alert(1)"/>', 'href'],
  ['an outside use', '<use href="https://evil.test/sprite.svg#a"/>', 'href'],
  [
    'an outside use with xlink',
    '<use xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="//evil.test/a.svg#a"/>',
    'xlink:href',
  ],
  ['an image element', '<image href="https://evil.test/a.png"/>', 'an image element'],
  [
    'a feImage',
    '<filter id="f"><feImage href="https://evil.test/a.png"/></filter>',
    'a feImage element',
  ],
  [
    'a set of href',
    '<use href="#a"><set attributeName="href" to="javascript:alert(1)"/></use>',
    'a set element',
  ],
  [
    'an animate',
    '<animate attributeName="href" values="javascript:alert(1)"/>',
    'an animate element',
  ],
  ['an outside url in fill', '<rect fill="url(https://evil.test/a#b)"/>', 'url'],
  ['an outside url in style', '<rect style="fill: url(https://evil.test/a)"/>', 'url'],
  ['a style element with @import', '<style>@import "https://evil.test/a.css";</style>', '@import'],
  [
    'a style element with an outside url',
    '<style>rect { fill: url(//evil.test/a) }</style>',
    'url',
  ],
  [
    'a CSS escape that hides url(',
    '<style>rect { fill: u\\72l(//evil.test/a) }</style>',
    'backslash',
  ],
  ['a CSS escape in a style attribute', '<rect style="fill: u\\72l(//evil.test/a)"/>', 'backslash'],
  [
    'an outside url in CDATA',
    '<style><![CDATA[ rect { fill: url(//evil.test/a) } ]]></style>',
    'url',
  ],
  ['a CSS escape in fill', '<rect fill="u\\72l(//evil.test/a)"/>', 'backslash'],
  [
    'an image-set in a style element',
    '<style>rect { fill: image-set("//evil.test/a" 1x) }</style>',
    'image-set',
  ],
  [
    'an image-set in a style attribute',
    '<rect style="fill: image-set(\'//evil.test/a\' 1x)"/>',
    'image-set',
  ],
  [
    'an element that cuts url( in a style element',
    '<style>rect{fill:ur<g>x</g>l(https://e.example/x)}</style>',
    'style element',
  ],
  [
    'an element that cuts @import in a style element',
    '<style>@imp<title>x</title>ort "https://e.example/a.css";</style>',
    'style element',
  ],
  [
    'an inner style that cuts url(',
    '<style>rect{fill:ur<style></style>l(https://e.example/x)}</style>',
    'style element',
  ],
  ['a src() in a style attribute', '<rect style=\'fill: src("https://e.example/a")\'/>', 'src()'],
  [
    'a cross-fade() in a style element',
    '<style>rect { fill: cross-fade("https://e.example/a" 50%, red) }</style>',
    'cross-fade()',
  ],
  ['an attribute out of the allowlist', '<rect formaction="x"/>', 'the attribute formaction'],
  ['an attribute in another namespace', '<rect xmlns:e="urn:evil" e:href="#a"/>', 'xmlns:e'],
  ['an element out of the allowlist', '<iframe src="https://evil.test"/>', 'an iframe element'],
  ['a metadata element', '<metadata><x/></metadata>', 'a metadata element'],
]

describe('the check of a logo (FR-14)', () => {
  it('takes a PNG by its magic bytes', () => {
    const result = checkLogo(png(), 'image/png')
    assert.ok(result.ok)
    assert.equal(result.type, 'image/png')
  })

  it('takes each safe SVG', () => {
    for (const [name, body] of Object.entries(SAFE)) {
      const result = checkLogo(svg(body), `${SVG}; charset=utf-8`)
      assert.ok(result.ok, `${name}: ${result.ok ? '' : result.detail}`)
      assert.equal(result.type, SVG)
    }
    assert.ok(
      checkLogo(
        utf8(`<?xml version="1.0" encoding="UTF-8"?>\n${new TextDecoder().decode(svg(''))}`),
        SVG,
      ).ok,
    )
  })

  it('refuses a PNG with no IHDR with 415, and a PNG over 4096 pixels with 422', () => {
    const magic = new Uint8Array(64)
    magic.set(PNG_MAGIC)
    assert.equal(checkLogo(magic, 'image/png').ok, false)
    assert.deepEqual(checkLogo(magic, 'image/png'), {
      ok: false,
      status: 415,
      detail: 'The file is not a PNG.',
    })
    for (const [width, height] of [
      [4097, 32],
      [32, 4097],
      [100000, 100000],
    ] as const) {
      const result = checkLogo(png(64, width, height), 'image/png')
      assert.ok(!result.ok && result.status === 422, `${width} x ${height}`)
      assert.match(result.ok ? '' : result.detail, /4096/)
    }
    assert.ok(checkLogo(png(64, 4096, 4096), 'image/png').ok)
  })

  it('refuses more than 64 use elements with 422', () => {
    const uses = (n: number) => `<defs><circle id="d" r="1"/></defs>${'<use href="#d"/>'.repeat(n)}`
    assert.ok(checkLogo(svg(uses(64)), SVG).ok)
    const result = checkLogo(svg(uses(65)), SVG)
    assert.ok(!result.ok && result.status === 422 && result.detail.includes('use'))
  })

  it('refuses a file over 256 KB with 413', () => {
    assert.deepEqual(checkLogo(png(LOGO_MAX + 1), 'image/png'), {
      ok: false,
      status: 413,
      detail: 'Use a file of 256 KB or less.',
    })
    assert.ok(checkLogo(png(LOGO_MAX), 'image/png').ok)
  })

  it('refuses another type, or bytes that do not match the type, with 415', () => {
    const status = (bytes: Uint8Array, type: string) => {
      const result = checkLogo(bytes, type)
      return result.ok ? 200 : result.status
    }
    assert.equal(status(png(), 'image/jpeg'), 415)
    assert.equal(status(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'image/png'), 415)
    assert.equal(status(svg('<rect/>'), 'image/png'), 415)
    assert.equal(status(png(), SVG), 415)
    assert.equal(status(utf8('<svg><rect/></svg>'), SVG), 415, 'no SVG namespace')
    assert.equal(status(utf8('<html xmlns="http://www.w3.org/1999/xhtml"/>'), SVG), 415)
    assert.equal(status(utf8('<svg xmlns="http://www.w3.org/2000/svg">'), SVG), 415, 'not XML')
    assert.equal(status(utf8('hello'), SVG), 415)
    assert.equal(status(new Uint8Array([0x3c, 0xff, 0xfe]), SVG), 415, 'not UTF-8')
    assert.equal(
      status(
        utf8('<?xml version="1.0" encoding="UTF-16"?><svg xmlns="http://www.w3.org/2000/svg"/>'),
        SVG,
      ),
      415,
    )
    assert.equal(status(utf8(''), SVG), 415)
  })
})

describe('the rules of the attributes', () => {
  const detail = (body: string) => {
    const result = checkLogo(svg(body), SVG)
    return result.ok ? 'ok' : result.detail
  }

  it('takes xml:space, an id reference, and a style element with a prefix', () => {
    assert.equal(detail('<text xml:space="preserve">a</text>'), 'ok')
    assert.equal(detail('<g id="a"/><use href="#a"/>'), 'ok')
    assert.match(detail('<text xml:lang="en">a</text>'), /the attribute xml:lang/)
  })

  it('names the first problem of an attribute', () => {
    assert.match(detail('<rect onclick="u\\"/>'), /onclick, which runs script/)
    assert.match(detail('<rect fill="java&#10;script:x"/>'), /a javascript: URL in the attribute/)
    assert.match(detail('<use href="x.svg#a"/>'), /an outside reference in href: use #id only/)
    assert.match(detail('<rect style="@import x"/>'), /an @import in its CSS in the attribute/)
    assert.match(detail('<rect fill="@import x"/>'), /^ok$/, 'CSS only in a style')
  })
})

describe('the test set of attack SVGs (NFR-5)', () => {
  for (const [name, body, names] of ATTACKS) {
    it(`refuses ${name} with 422, and says what to remove`, () => {
      const result = checkLogo(svg(body), SVG)
      assert.equal(result.ok, false)
      if (result.ok) return
      assert.equal(result.status, 422, result.detail)
      assert.match(result.detail, /^The SVG has .+\. Remove it and upload again\.$/)
      assert.ok(result.detail.includes(names), `${result.detail} names ${names}`)
    })
  }

  it('refuses a DOCTYPE, so no entity can make a script', () => {
    const text = `<!DOCTYPE svg [<!ENTITY x "<script>alert(1)</script>">]>
      <svg xmlns="http://www.w3.org/2000/svg">&x;</svg>`
    const result = checkLogo(utf8(text), SVG)
    assert.ok(!result.ok && result.status === 422 && result.detail.includes('DOCTYPE'))
  })

  it('refuses a processing instruction, such as an outside style sheet', () => {
    const text = `<?xml-stylesheet href="https://evil.test/a.css"?><svg xmlns="http://www.w3.org/2000/svg"/>`
    const result = checkLogo(utf8(text), SVG)
    assert.ok(
      !result.ok && result.status === 422 && result.detail.includes('processing instruction'),
    )
  })

  it('refuses another default namespace on the root and on a child', () => {
    const root = checkLogo(svg('', ' xmlns:xlink="http://evil.test/"'), SVG)
    assert.ok(!root.ok && root.status === 422, 'xlink with another URI')
    const child = checkLogo(
      svg('<g xmlns="http://www.w3.org/1999/xhtml"><script>alert(1)</script></g>'),
      SVG,
    )
    assert.ok(!child.ok && child.status === 422)
  })

  it('cuts a long name in the message', () => {
    const long = `data-${'x'.repeat(500)}`
    const result = checkLogo(svg(`<rect ${long}="1"/>`), SVG)
    assert.ok(!result.ok && result.detail.length < 160, result.ok ? '' : result.detail)
  })
})
