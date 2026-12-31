// Our script in the page of the frame. The server puts it in the head of each page. It does what
// the app cannot do from outside: it paints the highlights, and it tells the app about the
// selection, the clicks and the shortcuts (`app/lib/frame-messages.ts`).
//
// After a change, run `pnpm page-script`: it writes `server/src/page-script.ts`.
import type { Box, Mark, PageEvent, PageState } from '../app/lib/frame-messages.ts'
import { rangeIn, selectionOf } from './anchor.ts'
import { paint } from './highlights.ts'

const tell = (event: PageEvent) => parent.postMessage({ lumberyard: event }, '*')

let state: PageState = { css: '', marks: [], reveal: null, shortcuts: [] }
/** The marks that the page shows, and where. */
let placed: { mark: Mark; range: Range }[] = []
let revealed: string | null = null
let sheet: CSSStyleSheet | null = null

function boxOf(range: Range): Box | null {
  const { top, bottom, left } = range.getBoundingClientRect()
  return bottom < 0 || top > innerHeight ? null : { top, bottom, left }
}

/** The range of the selection, or null when it has no text. */
function selected(): Range | null {
  const selection = getSelection()
  return selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : null
}

/** The styles of the app. A browser with no adopted style sheets shows the page as it is. */
function style(css: string): void {
  if (!('adoptedStyleSheets' in document)) return
  if (!sheet) {
    sheet = new CSSStyleSheet()
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
  }
  sheet.replaceSync(css)
}

const rangesOf = (look: Mark['look']) =>
  placed.filter(({ mark }) => mark.look === look).map(({ range }) => range)

function show(next: PageState): void {
  const drafts = (of: PageState) => of.marks.some(mark => mark.look === 'draft')
  // The highlight of the draft replaces the selection, and the send ends the selection.
  if (drafts(next) !== drafts(state)) getSelection()?.removeAllRanges()
  state = next
  style(state.css)
  placed = state.marks.flatMap(mark => {
    const range = rangeIn(document, mark.section, mark)
    return range ? [{ mark, range }] : []
  })
  paint({ thread: rangesOf('thread'), active: rangesOf('active'), draft: rangesOf('draft') })
  if (state.reveal !== revealed) revealed = null
  const focused = placed.find(({ mark }) => mark.id === state.reveal)
  if (!focused || focused.mark.id === revealed) return
  revealed = focused.mark.id
  focused.range.startContainer.parentElement?.scrollIntoView({ block: 'center' })
}

/** The DOM point under a click, or null. */
function pointAt(x: number, y: number): { node: Node; offset: number } | null {
  if (typeof document.caretPositionFromPoint === 'function') {
    const position = document.caretPositionFromPoint(x, y)
    return position && { node: position.offsetNode, offset: position.offset }
  }
  if (typeof document.caretRangeFromPoint === 'function') {
    const range = document.caretRangeFromPoint(x, y)
    return range && { node: range.startContainer, offset: range.startOffset }
  }
  return null
}

function onClick(event: MouseEvent): void {
  const point = selected() ? null : pointAt(event.clientX, event.clientY)
  if (!point) return
  const ids = placed
    .filter(({ mark, range }) => {
      try {
        return mark.look !== 'draft' && range.isPointInRange(point.node, point.offset)
      } catch {
        return false
      }
    })
    .map(({ mark }) => mark.id)
  if (ids.length) tell({ type: 'clicked', ids })
}

function onSelection(): void {
  const range = selected()
  const selection = range && selectionOf(range)
  if (range && selection) tell({ type: 'selected', selection, box: boxOf(range) })
  else tell({ type: 'unselected' })
}

function onMove(): void {
  const range = selected()
  if (range) tell({ type: 'moved', box: boxOf(range) })
}

/** The shortcuts of the workspace also work when the focus is in the page. */
function onKey(event: KeyboardEvent): void {
  const command = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey
  const target = event.target instanceof HTMLElement ? event.target : null
  if (!command || event.defaultPrevented) return
  if (target?.isContentEditable || target?.matches('input, textarea, select')) return
  const key = event.key.toLowerCase()
  if (!state.shortcuts.includes(key)) return
  event.preventDefault()
  tell({ type: 'shortcut', key })
}

/**
 * Keeps a `#part` in this page. The runtime of Skillsaw gives it to `history` and `location`, where it
 * is relative to the `<base>`: WebKit refuses that URL, and a link to a part leaves the page.
 */
function keepParts(): void {
  const replace = history.replaceState.bind(history)
  history.replaceState = (data, unused, url) =>
    replace(data, unused, url == null ? url : new URL(url, location.href).href)
  const go = (event: Event) => {
    const target = event.target instanceof Element ? event.target : null
    const part = target?.closest('a.sk-part-link')?.getAttribute('href')
    if (!part?.startsWith('#')) return
    // In the frame, the app has the history: an entry of the page would need one more press of Back.
    if (parent === window) location.hash = part
    else location.replace(new URL(part, location.href).href)
  }
  // Before the runtime, which then finds the part in the URL.
  document.addEventListener('click', go, true)
}

function start(): void {
  document.addEventListener('selectionchange', onSelection)
  document.addEventListener('click', onClick)
  document.addEventListener('keydown', onKey)
  addEventListener('scroll', onMove, { passive: true })
  addEventListener('resize', onMove)
  addEventListener('message', event => {
    const next = (event.data as { lumberyard?: PageState } | null)?.lumberyard
    if (event.source === parent && next) show(next)
  })
  tell({ type: 'loaded' })
}

keepParts()
// Alone in a tab, the page has no app to talk to. In the frame, it has loaded when its own scripts
// have changed it (a diagram, the tabs).
if (parent !== window) {
  if (document.readyState === 'complete') start()
  else addEventListener('load', start)
}
