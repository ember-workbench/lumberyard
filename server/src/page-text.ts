// The text of a page for the anchors, from its HTML. parse5 parses as a browser does, so the
// `textContent` here is the `textContent` of the same element in the browser (with the HTML of
// the file, before a script of the page changes it).
import { parse } from 'parse5'
import type { DefaultTreeAdapterTypes } from 'parse5'
import { normalizeText } from './anchor.ts'
import type { PageText } from './anchor.ts'

type Node = DefaultTreeAdapterTypes.Node
type Element = DefaultTreeAdapterTypes.Element

const isElement = (node: Node): node is Element => 'tagName' in node

const children = (node: Node): Node[] => ('childNodes' in node ? node.childNodes : [])

/** `textContent` of DOM: the text of each text node under `node`, in order. A template has none. */
export function textContent(node: Node): string {
  if (node.nodeName === '#text' && 'value' in node) return node.value
  let text = ''
  for (const child of children(node)) if (child.nodeName !== '#comment') text += textContent(child)
  return text
}

/** The first element under `root` (in document order) that matches. */
export function findElement(root: Node, match: (element: Element) => boolean): Element | null {
  for (const child of children(root)) {
    if (isElement(child)) {
      if (match(child)) return child
      const found = findElement(child, match)
      if (found) return found
    }
  }
  return null
}

/** Each element under `root` (in document order) that matches. */
export function findElements(root: Node, match: (element: Element) => boolean): Element[] {
  const found: Element[] = []
  const visit = (node: Node) => {
    for (const child of children(node)) {
      if (!isElement(child)) continue
      if (match(child)) found.push(child)
      visit(child)
    }
  }
  visit(root)
  return found
}

export const attr = (element: Element, name: string): string | undefined =>
  element.attrs.find(a => a.name === name)?.value

/**
 * The text of `main` and of each `section[id]` in it. The first section with an id wins, as with
 * `getElementById`. A page with no `main` uses `body`.
 */
export function pageText(html: string): PageText {
  const document = parse(html)
  const main =
    findElement(document, e => e.tagName === 'main') ??
    findElement(document, e => e.tagName === 'body')
  if (!main) return { main: '', sections: new Map() }
  const sections = new Map<string, string>()
  for (const section of findElements(main, e => e.tagName === 'section')) {
    const id = attr(section, 'id')
    if (id && !sections.has(id)) sections.set(id, normalizeText(textContent(section)))
  }
  return { main: normalizeText(textContent(main)), sections }
}
