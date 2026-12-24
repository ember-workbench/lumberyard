// The anchor of a comment thread (CONTRACT.md, "comment-thread").
//
// An anchor is made and found in the text of the page as its HTML file has it: the HTML that
// `GET /api/pages/<id>` sends, before a script of the page changes it. The server re-anchors
// the threads on that same text (server/src/anchor.ts and server/src/page-text.ts). The page in
// the frame is not that text: the Skillsaw runtime adds buttons, a nav and tabs, and Mermaid
// changes a diagram into an SVG. So the app works in two steps:
//
// 1. A selection in the frame gives a text. The app finds that text in the HTML text of the
//    same section, and takes `exact`, `prefix` and `suffix` from the HTML text.
// 2. To show a thread, the app finds its anchor in the HTML text (with the rule of the server),
//    then finds that text in the frame, for the highlight.
//
// The first part of this file is server/src/anchor.ts, as it is. Keep the two the same.

// ---------- server/src/anchor.ts ----------

/** The anchor of a thread, as the contract gives it. */
export type Anchor = {
  /** The id of the `main section[id]` of the selection, or null for the whole page. */
  section: string | null
  exact: string
  prefix: string
  suffix: string
  /** The sha256 of the page in the index when the thread was made. */
  pageHash: string
}

/** The longest `exact`. */
export const MAX_EXACT = 1000
/** The length of `prefix` and of `suffix`. */
export const CONTEXT = 32

/** A place in a text: `text.slice(start, end)` is the `exact` of the anchor. */
export interface TextRange {
  start: number
  end: number
}

/** Changes each run of whitespace to one space, and trims the text. */
export function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/**
 * Makes the text parts of an anchor for `text.slice(start, end)`. `text` must be a normalized
 * text (`normalizeText`). Throws when the range is empty, out of the text or longer than
 * `MAX_EXACT`.
 */
export function quoteOf(
  text: string,
  range: TextRange,
): Pick<Anchor, 'exact' | 'prefix' | 'suffix'> {
  const { start, end } = range
  if (!(start >= 0 && end <= text.length && start < end))
    throw new RangeError('no text in the range')
  if (end - start > MAX_EXACT) throw new RangeError(`the selection is longer than ${MAX_EXACT}`)
  return {
    exact: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - CONTEXT), start),
    suffix: text.slice(end, end + CONTEXT),
  }
}

/** The count of characters that `a` and `b` have the same at their ends. */
export function sameAtEnd(a: string, b: string): number {
  let n = 0
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++
  return n
}

/** The count of characters that `a` and `b` have the same at their starts. */
export function sameAtStart(a: string, b: string): number {
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n++
  return n
}

/**
 * Finds the anchor in a normalized text. Gives the range of `exact`, or null when `exact` is
 * not in the text (or is empty).
 */
export function findAnchor(
  text: string,
  anchor: Pick<Anchor, 'exact' | 'prefix' | 'suffix'>,
): TextRange | null {
  const { exact, prefix, suffix } = anchor
  if (exact === '') return null
  const whole = text.indexOf(prefix + exact + suffix)
  if (whole !== -1)
    return { start: whole + prefix.length, end: whole + prefix.length + exact.length }
  let best: number | null = null
  let bestScore = -1
  for (let at = text.indexOf(exact); at !== -1; at = text.indexOf(exact, at + 1)) {
    const before = text.slice(Math.max(0, at - prefix.length), at)
    const after = text.slice(at + exact.length, at + exact.length + suffix.length)
    const score = sameAtEnd(before, prefix) + sameAtStart(after, suffix)
    if (score > bestScore) {
      best = at
      bestScore = score
    }
  }
  return best === null ? null : { start: best, end: best + exact.length }
}

/** The normalized text of a page: of `main`, and of each `main section[id]`. */
export interface PageText {
  main: string
  sections: ReadonlyMap<string, string>
}

/**
 * The text where an anchor lives: its section, or `main` for a null section. An empty string
 * when the page has no such section any more.
 */
export function anchorText(page: PageText, section: string | null): string {
  return section === null ? page.main : (page.sections.get(section) ?? '')
}

/** True when `exact` is not in the section of the anchor any more: the thread is outdated. */
export function isLost(page: PageText, anchor: Anchor): boolean {
  return findAnchor(anchorText(page, anchor.section), anchor) === null
}

// ---------- the HTML text of a page (server/src/page-text.ts, with DOMParser) ----------

/**
 * The text of `main` and of each `section[id]` in it, from the HTML of a page. The first section
 * with an id wins, as with `getElementById`. A page with no `main` uses `body`. The parser of the
 * browser runs no script, so this is the text of the file. `textContent` has the text of a
 * script, and not the text of a comment or of a template.
 */
export function pageText(html: string): PageText {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const main = doc.querySelector('main') ?? doc.body
  const sections = new Map<string, string>()
  if (main) {
    for (const section of main.querySelectorAll('section[id]')) {
      if (section.id !== '' && !sections.has(section.id)) {
        sections.set(section.id, normalizeText(section.textContent ?? ''))
      }
    }
  }
  return { main: main ? normalizeText(main.textContent ?? '') : '', sections }
}

// ---------- the page in the frame ----------

/** One character of a normalized text, and where it is in the DOM. */
interface Position {
  node: Text
  offset: number
}

/** The normalized text of an element, with the DOM position of each character. */
export interface TextMap {
  element: Element
  text: string
  positions: Position[]
}

const WHITESPACE = /\s/

/**
 * The normalized `textContent` of `element` (the text is `normalizeText(element.textContent)`),
 * and the DOM position of each of its characters.
 */
export function textMap(element: Element): TextMap {
  const doc = element.ownerDocument
  // 4 is NodeFilter.SHOW_TEXT. The global NodeFilter can be of another window (a frame).
  const walker = doc.createTreeWalker(element, 4)
  let text = ''
  const positions: Position[] = []
  let space: Position | null = null
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const textNode = node as Text
    const data = textNode.data
    for (let offset = 0; offset < data.length; offset++) {
      if (WHITESPACE.test(data.charAt(offset))) {
        // A space counts only between two other characters: not at the start or the end.
        if (text.length > 0 && !space) space = { node: textNode, offset }
        continue
      }
      if (space) {
        text += ' '
        positions.push(space)
        space = null
      }
      text += data.charAt(offset)
      positions.push({ node: textNode, offset })
    }
  }
  return { element, text, positions }
}

/** A DOM range of `text.slice(start, end)` of a text map. Null for an empty or bad range. */
export function rangeOf(map: TextMap, range: TextRange): Range | null {
  const first = map.positions[range.start]
  const last = map.positions[range.end - 1]
  if (range.end <= range.start || !first || !last) return null
  const dom = map.element.ownerDocument.createRange()
  dom.setStart(first.node, first.offset)
  dom.setEnd(last.node, last.offset + 1)
  return dom
}

/** The index in the normalized text of `element` of a DOM boundary point inside it. */
function indexOf(element: Element, container: Node, offset: number, length: number): number {
  const before = element.ownerDocument.createRange()
  before.setStart(element, 0)
  before.setEnd(container, offset)
  const raw = before.toString().replace(/\s+/g, ' ').replace(/^ /, '')
  return Math.min(raw.length, length)
}

/**
 * The text range of a DOM range in the text map of an element. The parts outside the element are
 * cut off, and so is whitespace at the two ends.
 */
export function spanOf(map: TextMap, range: Range): TextRange {
  const { element, text } = map
  const inside = (node: Node) => element === node || element.contains(node)
  let start = inside(range.startContainer)
    ? indexOf(element, range.startContainer, range.startOffset, text.length)
    : 0
  let end = inside(range.endContainer)
    ? indexOf(element, range.endContainer, range.endOffset, text.length)
    : text.length
  end = Math.max(start, end)
  while (start < end && text[start] === ' ') start++
  while (end > start && text[end - 1] === ' ') end--
  return { start, end }
}

/** The `main` of a page document, or null. */
export function mainOf(doc: Document): Element | null {
  return doc.querySelector('main')
}

/** The `main section[id]` that holds `node`, or null. */
export function sectionOf(node: Node): Element | null {
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement
  const section = element?.closest('section[id]') ?? null
  return section && section.id !== '' && section.closest('main') ? section : null
}

/** The element of an anchor in a page: its section, or `main` when the section is null. */
export function anchorElement(doc: Document, section: string | null): Element | null {
  const main = mainOf(doc)
  if (!main) return null
  if (section === null) return main
  for (const candidate of main.querySelectorAll('section[id]')) {
    if (candidate.id === section) return candidate
  }
  return null
}

// ---------- the two together ----------

/** The answer for a selection that cannot be an anchor: a short text for the reader. */
export const NOT_IN_PAGE = 'Select text in the page, not in a diagram.'
export const TOO_LONG = `Select at most ${MAX_EXACT} characters.`

/** The anchor of a selection, or the reason why it has none. */
export type SelectionAnchor = { anchor: Anchor; problem: null } | { anchor: null; problem: string }

/**
 * The anchor of a selection in the page of the frame. `page` is the HTML text of the page.
 *
 * The selection is in the `main section[id]` where it starts (or in `main`, when it starts in no
 * section). Its normalized text is looked for in the HTML text of that section; the text around
 * the selection in the frame only picks the best occurrence. `prefix` and `suffix` come from the
 * HTML text. Null when the selection has no text or is not in `main`.
 */
export function anchorOfSelection(
  range: Range,
  page: PageText,
  pageHash: string,
): SelectionAnchor | null {
  const doc = range.startContainer.ownerDocument
  const main = doc ? mainOf(doc) : null
  if (!main?.contains(range.startContainer)) return null
  const element = sectionOf(range.startContainer) ?? main
  const section = element === main ? null : element.id
  const live = textMap(element)
  const selected = spanOf(live, range)
  if (selected.start >= selected.end) return null
  if (selected.end - selected.start > MAX_EXACT) return { anchor: null, problem: TOO_LONG }
  const text = anchorText(page, section)
  const found = findAnchor(text, quoteOf(live.text, selected))
  if (!found) return { anchor: null, problem: NOT_IN_PAGE }
  return { anchor: { section, ...quoteOf(text, found), pageHash }, problem: null }
}

/** Where the text of an anchor is: in the HTML text of the page, and in the page of the frame. */
export interface AnchorPlace {
  /** True when the HTML text of the page does not have `exact` in the section any more. */
  lost: boolean
  /** The start of the text in the HTML text of its section, for the order of the threads. */
  start: number | null
  /** The text in the frame, for the highlight. Null when the frame does not show it. */
  range: Range | null
}

/**
 * Finds an anchor. With the HTML text of the page, the rule of the server says if the text is
 * there; the occurrence that it finds (with the text around it in the HTML) is then looked for in
 * the frame. With no HTML text yet, the anchor is only looked for in the frame.
 */
export function placeAnchor(
  anchor: Anchor,
  page: PageText | null,
  doc: Document | null,
): AnchorPlace {
  if (!page) return { lost: false, ...inFrame(doc, anchor.section, anchor) }
  const text = anchorText(page, anchor.section)
  const found = findAnchor(text, anchor)
  if (!found) return { lost: true, start: null, range: null }
  const context = {
    exact: anchor.exact,
    prefix: text.slice(Math.max(0, found.start - CONTEXT), found.start),
    suffix: text.slice(found.end, found.end + CONTEXT),
  }
  const { range } = inFrame(doc, anchor.section, context)
  return { lost: false, start: found.start, range }
}

/** The place of a text in its section of the frame: its start and its range, or nulls. */
function inFrame(
  doc: Document | null,
  section: string | null,
  context: Pick<Anchor, 'exact' | 'prefix' | 'suffix'>,
): Pick<AnchorPlace, 'start' | 'range'> {
  const element = doc ? anchorElement(doc, section) : null
  if (!element) return { start: null, range: null }
  const live = textMap(element)
  const found = findAnchor(live.text, context)
  return found ? { start: found.start, range: rangeOf(live, found) } : { start: null, range: null }
}
