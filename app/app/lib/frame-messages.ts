// The messages between the app and our script in the page of the frame (`frame/page-script.ts`).
// The page has an origin of its own, so the app cannot read its document (CONTRACT.md, "The page
// in the frame"). The messages of Skillsaw (`skillsawKb`) are different ones.
//
// The scripts of the page share the window of our script. So the app takes each message as the
// text of a stranger: it checks each part, and it sends nothing that the page must not know.
import { CONTEXT, MAX_EXACT } from './anchor.ts'
import type { Quote, Selection } from './anchor.ts'

/** A text to highlight in the page. */
export interface Mark extends Quote {
  id: string
  section: string | null
  look: 'thread' | 'active' | 'draft'
}

/** What the app wants to see in the page: each message has all of it. */
export interface PageState {
  /** The CSS of the team livery and of the highlights. */
  css: string
  marks: Mark[]
  /** The id of the mark in focus: the page scrolls to it one time. */
  reveal: string | null
  /** The shortcuts of the app with Cmd or Ctrl: the page sends them, and does not use them. */
  shortcuts: readonly string[]
}

/** The place of the selection in the window of the frame. It is null when it is out of sight. */
export interface Box {
  top: number
  bottom: number
  left: number
}

/** A message of our script to the app. */
export type PageEvent =
  /** The page has loaded, and it waits for its state. */
  | { type: 'loaded' }
  | { type: 'selected'; selection: Selection; box: Box | null }
  | { type: 'unselected' }
  /** The page scrolled, or its size changed. */
  | { type: 'moved'; box: Box | null }
  /** A click on the text of one or more marks. */
  | { type: 'clicked'; ids: string[] }
  | { type: 'shortcut'; key: string }

type Fields = Record<string, unknown>

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null
const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max

/** A box, null for no box, or undefined for a value that is wrong. */
function boxOf(value: unknown): Box | null | undefined {
  if (value === null) return null
  if (!isFields(value)) return undefined
  const { top, bottom, left } = value
  const numbers = [top, bottom, left].every(Number.isFinite)
  return numbers ? ({ top, bottom, left } as Box) : undefined
}

function selectionOf(value: unknown): Selection | null {
  if (!isFields(value)) return null
  const { section, quote } = value
  if (section !== null && !isText(section, 1000)) return null
  if (quote === null) return { section, quote }
  if (!isFields(quote)) return null
  const { exact, prefix, suffix } = quote
  if (!isText(exact, MAX_EXACT) || !isText(prefix, CONTEXT) || !isText(suffix, CONTEXT)) return null
  return { section, quote: { exact, prefix, suffix } }
}

/** The event in the data of a message of the frame, or null for each other thing. */
export function pageEvent(data: unknown): PageEvent | null {
  if (!isFields(data) || !isFields(data['lumberyard'])) return null
  const event = data['lumberyard']
  switch (event['type']) {
    case 'loaded':
    case 'unselected':
      return { type: event['type'] }
    case 'selected': {
      const selection = selectionOf(event['selection'])
      const box = boxOf(event['box'])
      return selection && box !== undefined ? { type: 'selected', selection, box } : null
    }
    case 'moved': {
      const box = boxOf(event['box'])
      return box === undefined ? null : { type: 'moved', box }
    }
    case 'clicked': {
      const ids = event['ids']
      return Array.isArray(ids) && ids.length <= 1000 && ids.every(id => isText(id, 100))
        ? { type: 'clicked', ids }
        : null
    }
    case 'shortcut': {
      const key = event['key']
      return isText(key, 1) ? { type: 'shortcut', key } : null
    }
    default:
      return null
  }
}
