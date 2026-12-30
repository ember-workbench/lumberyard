// The highlights of the threads in the page of the frame, with the CSS Custom Highlight API: the
// ranges are painted, and the DOM of the page does not change. The styles go in with
// `adoptedStyleSheets`, so the page has no new element either.

/** The names of the highlights. */
export const HIGHLIGHT = {
  /** The open threads. */
  thread: 'kb-thread',
  /** The thread in focus. */
  active: 'kb-thread-active',
  /** The text of a new thread, while its first comment is written. */
  draft: 'kb-draft',
} as const

/** The colours of the highlights out of the workspace (a page with no `data-kb-workspace`). */
const COLOURS = {
  thread: 'rgb(251 146 60 / 0.28)',
  active: 'rgb(251 146 60 / 0.6)',
}

/**
 * The colours of the highlights. In the workspace, they are the livery tokens `--ly-highlight`
 * and `--ly-highlight-active` of the app, so a livery can change them.
 */
export function highlightColours(): typeof COLOURS {
  const root = document.querySelector('[data-kb-workspace]')
  if (!root) return COLOURS
  const style = getComputedStyle(root)
  const token = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
  return {
    thread: token('--ly-highlight', COLOURS.thread),
    active: token('--ly-highlight-active', COLOURS.active),
  }
}

const style = ({ thread, active } = highlightColours()) => `
::highlight(kb-thread) { background-color: ${thread}; }
::highlight(kb-thread-active) { background-color: ${active}; }
::highlight(kb-draft) { background-color: rgb(59 130 246 / 0.3); }
`

type FrameWindow = Window & typeof globalThis

function windowOf(doc: Document): FrameWindow | null {
  return doc.defaultView as FrameWindow | null
}

/** True when the browser of the document has the CSS Custom Highlight API. */
export function canHighlight(doc: Document): boolean {
  const win = windowOf(doc)
  return Boolean(win && 'highlights' in win.CSS && typeof win.Highlight === 'function')
}

/** The highlight sheet of each page document. */
const sheets = new WeakMap<Document, CSSStyleSheet>()
/** The documents with a sheet, as weak references: `restyle` writes their sheets again. */
const styled = new Set<WeakRef<Document>>()

function addStyle(doc: Document, win: FrameWindow): void {
  if (sheets.has(doc)) return
  const sheet = new win.CSSStyleSheet()
  sheet.replaceSync(style())
  doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet]
  sheets.set(doc, sheet)
  styled.add(new WeakRef(doc))
}

/**
 * Writes each highlight sheet again with the colours of the app now: after a change of the
 * livery or of the theme. A sheet of a page that went away is dropped.
 */
export function restyle(): void {
  const css = style()
  for (const ref of styled) {
    const doc = ref.deref()
    const sheet = doc?.defaultView ? sheets.get(doc) : undefined
    if (sheet) sheet.replaceSync(css)
    else styled.delete(ref)
  }
}

/** Paints each layer of ranges in the document. An empty layer is removed. */
export function paint(
  doc: Document,
  layers: Partial<Record<keyof typeof HIGHLIGHT, Range[]>>,
): void {
  const win = windowOf(doc)
  if (!win || !canHighlight(doc)) return
  addStyle(doc, win)
  for (const [layer, name] of Object.entries(HIGHLIGHT) as [keyof typeof HIGHLIGHT, string][]) {
    const ranges = layers[layer] ?? []
    if (ranges.length) win.CSS.highlights.set(name, new win.Highlight(...ranges))
    else win.CSS.highlights.delete(name)
  }
}

/** Removes the highlights of the app from the document. */
export function unpaint(doc: Document): void {
  const win = windowOf(doc)
  if (!win || !canHighlight(doc)) return
  for (const name of Object.values(HIGHLIGHT)) win.CSS.highlights.delete(name)
}

/** The DOM point under `(x, y)` of the viewport of a document, or null. */
export function pointAt(
  doc: Document,
  x: number,
  y: number,
): { node: Node; offset: number } | null {
  if (typeof doc.caretPositionFromPoint === 'function') {
    const position = doc.caretPositionFromPoint(x, y)
    return position ? { node: position.offsetNode, offset: position.offset } : null
  }
  if (typeof doc.caretRangeFromPoint === 'function') {
    const range = doc.caretRangeFromPoint(x, y)
    return range ? { node: range.startContainer, offset: range.startOffset } : null
  }
  return null
}
