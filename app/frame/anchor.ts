// The DOM side of the anchors (`app/lib/anchor.ts`), in the page of the frame: the text of a
// selection, and the place of the text of an anchor.
import { MAX_EXACT, findAnchor, quoteOf } from '../app/lib/anchor.ts'
import type { Quote, Selection, TextRange } from '../app/lib/anchor.ts'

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

/**
 * The text of a selection, with its section. The selection is in the `main section[id]` where it
 * starts (or in `main`, when it starts in no section). Null when it has no text, or is not in
 * `main`.
 */
export function selectionOf(range: Range): Selection | null {
  const doc = range.startContainer.ownerDocument
  const main = doc ? mainOf(doc) : null
  if (!main?.contains(range.startContainer)) return null
  const element = sectionOf(range.startContainer) ?? main
  const section = element === main ? null : element.id
  const live = textMap(element)
  const selected = spanOf(live, range)
  if (selected.start >= selected.end) return null
  const tooLong = selected.end - selected.start > MAX_EXACT
  return { section, quote: tooLong ? null : quoteOf(live.text, selected) }
}

/** The place of a text in its section of the page, or null when the page does not show it. */
export function rangeIn(doc: Document, section: string | null, quote: Quote): Range | null {
  const element = anchorElement(doc, section)
  if (!element) return null
  const live = textMap(element)
  const found = findAnchor(live.text, quote)
  return found ? rangeOf(live, found) : null
}
