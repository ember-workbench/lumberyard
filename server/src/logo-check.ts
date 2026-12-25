// The check of a logo that an owner uploads (PRD Re-skin and Team Livery, FR-14, NFR-5, DEC-6).
// A PNG must start with the PNG magic bytes. An SVG must be strict XML with the root `svg` in the
// SVG namespace, and each element and attribute must be on an allowlist. The check refuses a file
// and does not change it: the message tells the owner what to remove.
//
// The parser is saxes: strict XML, with namespaces, and no DOM. A browser reads an
// `image/svg+xml` file as XML, so the check reads it as XML too. An HTML parser (parse5) can read
// one file in a different way from the browser.
import { SaxesParser } from 'saxes'
import type { SaxesAttributeNS, SaxesTagNS } from 'saxes'

/** The most bytes of a logo (DEC-5). */
export const LOGO_MAX = 256 * 1024

export type LogoType = 'image/png' | 'image/svg+xml'

export type LogoResult =
  { ok: true; type: LogoType } | { ok: false; status: 413 | 415 | 422; detail: string }

const SVG_NS = 'http://www.w3.org/2000/svg'
const XLINK_NS = 'http://www.w3.org/1999/xlink'
const XML_NS = 'http://www.w3.org/XML/1998/namespace'
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/'
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

// Not here on purpose: script, foreignObject, a, image, feImage, set, animate*, metadata. Each one
// can run script, load an outside file, or change an attribute after the check.
const ELEMENTS = new Set([
  'svg', 'g', 'defs', 'title', 'desc', 'symbol', 'use', 'style',
  'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan',
  'linearGradient', 'radialGradient', 'stop', 'pattern', 'clipPath', 'mask',
  'filter', 'feBlend', 'feColorMatrix', 'feComposite', 'feDropShadow', 'feFlood',
  'feGaussianBlur', 'feMerge', 'feMergeNode', 'feOffset',
]) // prettier-ignore

// The attributes with no namespace. `href` is here, with a check of its value below.
const ATTRIBUTES = new Set([
  'id', 'class', 'style', 'version', 'viewBox', 'preserveAspectRatio', 'width', 'height',
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'd', 'points',
  'transform', 'href', 'type', 'role', 'aria-label', 'aria-hidden', 'overflow',
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity',
  'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray',
  'stroke-dashoffset', 'opacity', 'color', 'display', 'visibility', 'clip-path', 'clip-rule',
  'mask', 'filter', 'paint-order', 'vector-effect', 'shape-rendering', 'isolation',
  'mix-blend-mode', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor',
  'dominant-baseline', 'letter-spacing', 'offset', 'stop-color', 'stop-opacity',
  'gradientUnits', 'gradientTransform', 'spreadMethod', 'patternUnits', 'patternContentUnits',
  'patternTransform', 'clipPathUnits', 'maskUnits', 'maskContentUnits', 'filterUnits',
  'primitiveUnits', 'in', 'in2', 'result', 'stdDeviation', 'dx', 'dy', 'mode', 'operator',
  'k1', 'k2', 'k3', 'k4', 'values', 'flood-color', 'flood-opacity',
]) // prettier-ignore

// The CSS functions that a value can use. A function that is not here (src, image-set,
// cross-fade, image, element, paint, and the next ones) can load an outside file.
const CSS_FUNCTIONS = new Set([
  'rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'calc', 'min', 'max', 'clamp', 'var', 'url',
  'translate', 'translatex', 'translatey', 'scale', 'scalex', 'scaley', 'rotate',
  'skewx', 'skewy', 'matrix', 'not', 'is', 'where', 'nth-child', 'nth-of-type',
]) // prettier-ignore

/** The most `use` elements: each one draws its target again (a bomb of draws). */
export const USE_MAX = 64
/** The most pixels on each side of a PNG (a bomb of decompression). */
export const PNG_SIDE_MAX = 4096

/** A reference to an element of the same file. */
const LOCAL_REF = /^#[A-Za-z_][\w.-]*$/
const LOCAL_URL = /url\(\s*(['"]?)#[A-Za-z_][\w.-]*\1\s*\)/gi

/** A name for a message: XML name characters only, and not long. */
const shown = (name: string) => {
  const clean = name.replace(/[^\w:.-]/g, '')
  return clean.length > 40 ? `${clean.slice(0, 40)}…` : clean
}
const article = (word: string) => (/^[aeiou]/i.test(word) ? 'an' : 'a')

/** Refuses a file: the message names what to remove. */
class Unsafe extends Error {}
/** A file that is not an SVG. */
class NotSvg extends Error {}

/** The problem of a CSS text (a `style` element or attribute), or null. */
function cssProblem(css: string): string | null {
  if (/@import/i.test(css)) return 'an @import in its CSS'
  return valueProblem(css)
}

/** The problem of a value of an attribute or of CSS, or null. */
function valueProblem(value: string): string | null {
  // A browser drops the control characters and the spaces in a scheme, so the check does too.
  // A browser reads `fill`, `filter` and the other presentation attributes as CSS, and a CSS
  // escape can hide a word there too, for example `u\\72l(` for `url(`.
  if (value.includes('\\')) return 'a backslash'
  const squeezed = value.replace(/[\s\u0000-\u001f]/g, '').toLowerCase()
  if (squeezed.includes('javascript:')) return 'a javascript: URL'
  if (/url\s*\(/i.test(value.replace(LOCAL_URL, ''))) return 'a url() to an outside file'
  // A CSS function is a name with `(` just after it. Only the allowlist can be in a value.
  for (const [, name = ''] of value.matchAll(/([A-Za-z_-][\w-]*)\(/g))
    if (!CSS_FUNCTIONS.has(name.toLowerCase())) return `the CSS function ${shown(name)}()`
  return null
}

/** Refuses a file, and says what to remove. */
function unsafe(what: string): never {
  throw new Unsafe(`The SVG has ${what}. Remove it and upload again.`)
}

const isHref = ({ uri, local }: SaxesAttributeNS) =>
  local === 'href' && (uri === '' || uri === XLINK_NS)

const isAllowed = ({ uri, local, prefix }: SaxesAttributeNS) =>
  (uri === '' && prefix === '' && ATTRIBUTES.has(local)) || (uri === XML_NS && local === 'space')

/** Only the SVG and the XLink namespaces: another one can make an HTML element. */
const isAllowedNamespace = ({ name, value }: SaxesAttributeNS) =>
  (name === 'xmlns' && value === SVG_NS) || (name === 'xmlns:xlink' && value === XLINK_NS)

function checkAttribute(attribute: SaxesAttributeNS): void {
  const { name, uri, local, value } = attribute
  if (/^on/i.test(local)) unsafe(`the attribute ${shown(name)}, which runs script`)
  if (uri === XMLNS_NS) {
    if (!isAllowedNamespace(attribute)) unsafe(`the namespace ${shown(name)}`)
    return
  }
  if (isHref(attribute)) {
    if (!LOCAL_REF.test(value)) unsafe(`an outside reference in ${shown(name)}: use #id only`)
  } else if (!isAllowed(attribute)) unsafe(`the attribute ${shown(name)}`)
  const problem = local === 'style' ? cssProblem(value) : valueProblem(value)
  if (problem) unsafe(`${problem} in the attribute ${shown(name)}`)
}

function checkRoot(tag: SaxesTagNS): void {
  if (tag.uri !== SVG_NS || tag.local !== 'svg')
    throw new NotSvg('The root of the file is not an svg element.')
}

/** The check of the events of one SVG. Each method throws `Unsafe` or `NotSvg`. */
class SvgCheck {
  #root = true
  #inStyle = false
  #uses = 0
  #css = ''

  listen(parser: SaxesParser<{ xmlns: true }>): void {
    parser.on('xmldecl', decl => {
      if (decl.encoding !== undefined && decl.encoding.toLowerCase() !== 'utf-8')
        throw new NotSvg('The SVG must be in UTF-8.')
    })
    parser.on('doctype', () => unsafe('a <!DOCTYPE>'))
    parser.on('processinginstruction', () => unsafe('a processing instruction'))
    parser.on('opentag', tag => this.#open(tag))
    parser.on('text', data => this.#text(data))
    parser.on('cdata', data => this.#text(data))
    parser.on('closetag', tag => this.#close(tag))
  }

  #open(tag: SaxesTagNS): void {
    if (this.#root) checkRoot(tag)
    this.#root = false
    // An element in a style element cuts its CSS in two: the check and the browser then read
    // different text.
    if (this.#inStyle) unsafe(`the element ${shown(tag.name)} in a style element`)
    if (tag.local === 'use' && ++this.#uses > USE_MAX) unsafe(`more than ${USE_MAX} use elements`)
    if (tag.uri !== SVG_NS || !ELEMENTS.has(tag.local))
      unsafe(`${article(tag.local)} ${shown(tag.local)} element`)
    if (tag.local === 'style') this.#inStyle = true
    for (const attribute of Object.values(tag.attributes)) checkAttribute(attribute)
  }

  #text(data: string): void {
    if (this.#inStyle) this.#css += data
  }

  #close(tag: SaxesTagNS): void {
    if (tag.local !== 'style') return
    const problem = cssProblem(this.#css)
    this.#inStyle = false
    this.#css = ''
    if (problem) unsafe(`${problem} in a style element`)
  }
}

const notSvg = (detail: string): LogoResult => ({ ok: false, status: 415, detail })

function checkSvg(bytes: Uint8Array): LogoResult {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes)
  } catch {
    return notSvg('The file is not an SVG in UTF-8.')
  }
  const parser = new SaxesParser({ xmlns: true })
  new SvgCheck().listen(parser)
  try {
    parser.write(text).close()
  } catch (error) {
    if (error instanceof Unsafe) return { ok: false, status: 422, detail: error.message }
    if (error instanceof NotSvg) return notSvg(error.message)
    // saxes throws an Error for XML that is not well-formed, also for a file with no element.
    return notSvg('The file is not a well-formed SVG.')
  }
  return { ok: true, type: 'image/svg+xml' }
}

function checkPng(bytes: Uint8Array): LogoResult {
  // The first chunk of a PNG is IHDR: its width and height come first.
  const ihdr = new TextDecoder().decode(bytes.subarray(12, 16))
  if (!PNG_MAGIC.every((byte, i) => bytes[i] === byte) || ihdr !== 'IHDR' || bytes.length < 24)
    return { ok: false, status: 415, detail: 'The file is not a PNG.' }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(16) > PNG_SIDE_MAX || view.getUint32(20) > PNG_SIDE_MAX)
    return {
      ok: false,
      status: 422,
      detail: `The PNG is larger than ${PNG_SIDE_MAX} x ${PNG_SIDE_MAX} pixels. Upload a smaller PNG.`,
    }
  return { ok: true, type: 'image/png' }
}

/**
 * Checks a logo. `contentType` is the header of the upload: its parameters do not count. The
 * bytes must agree with it: a PNG that says it is an SVG gets 415.
 */
export function checkLogo(bytes: Uint8Array, contentType: string): LogoResult {
  if (bytes.length > LOGO_MAX)
    return { ok: false, status: 413, detail: 'Use a file of 256 KB or less.' }
  const type = contentType.split(';')[0]?.trim().toLowerCase() ?? ''
  if (type === 'image/png') return checkPng(bytes)
  if (type === 'image/svg+xml') return checkSvg(bytes)
  return { ok: false, status: 415, detail: 'Upload a PNG or an SVG.' }
}
