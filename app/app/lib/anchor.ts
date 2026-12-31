// The anchor of a comment thread (CONTRACT.md, "comment-thread").
//
// An anchor is made and found in the text of the page as its HTML file has it: the HTML that
// `GET /api/pages/<id>` sends, before a script of the page changes it. The server re-anchors
// the threads on that same text (server/src/anchor.ts and server/src/page-text.ts). The page in
// the frame is not that text: the Skillsaw runtime adds buttons, a nav and tabs, and Mermaid
// changes a diagram into an SVG. So the app works in two steps:
//
// 1. A selection in the frame gives a text (`frame/anchor.ts`). The app finds that text in the
//    HTML text of the same section, and takes `exact`, `prefix` and `suffix` from the HTML text.
// 2. To show a thread, the app finds its anchor in the HTML text (with the rule of the server).
//    The script in the frame then finds that text in the page, for the highlight.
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

// ---------- a selection of the frame, and a mark for it ----------

/** A text, and the text around it: enough to find it in a section. */
export type Quote = Pick<Anchor, 'exact' | 'prefix' | 'suffix'>

/** The text that the reader selected in the frame. A null quote: the text is too long. */
export interface Selection {
  section: string | null
  quote: Quote | null
}

/** The answer for a selection that cannot be an anchor: a short text for the reader. */
export const NOT_IN_PAGE = 'Select text in the page, not in a diagram.'
export const TOO_LONG = `Select at most ${MAX_EXACT} characters.`

/** The anchor of a selection, or the reason why it has none. */
export type SelectionAnchor = { anchor: Anchor; problem: null } | { anchor: null; problem: string }

/**
 * The anchor of a selection. `page` is the HTML text of the page.
 *
 * The text is looked for in the HTML text of its section; the text around the selection in the
 * frame only picks the best occurrence. `prefix` and `suffix` come from the HTML text.
 */
export function anchorOfSelection(
  { section, quote }: Selection,
  page: PageText,
  pageHash: string,
): SelectionAnchor {
  if (!quote) return { anchor: null, problem: TOO_LONG }
  const text = anchorText(page, section)
  const found = findAnchor(text, quote)
  if (!found) return { anchor: null, problem: NOT_IN_PAGE }
  return { anchor: { section, ...quoteOf(text, found), pageHash }, problem: null }
}

/** Where the text of an anchor is in the HTML text of the page. */
export interface AnchorPlace {
  /** True when the HTML text of the page does not have `exact` in the section any more. */
  lost: boolean
  /** The start of the text in the HTML text of its section, for the order of the threads. */
  start: number | null
  /** What the frame looks for, for the highlight. Null for a lost text. */
  quote: Quote | null
}

/**
 * Finds an anchor. With the HTML text of the page, the rule of the server says if the text is
 * there, and the frame gets the text around that occurrence. With no HTML text yet, the frame gets
 * the anchor as it is.
 */
export function placeAnchor(anchor: Anchor, page: PageText | null): AnchorPlace {
  const { exact, prefix, suffix } = anchor
  if (!page) return { lost: false, start: null, quote: { exact, prefix, suffix } }
  const text = anchorText(page, anchor.section)
  const found = findAnchor(text, anchor)
  if (!found) return { lost: true, start: null, quote: null }
  const quote = {
    exact,
    prefix: text.slice(Math.max(0, found.start - CONTEXT), found.start),
    suffix: text.slice(found.end, found.end + CONTEXT),
  }
  return { lost: false, start: found.start, quote }
}
