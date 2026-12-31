// The styles of the highlights of the threads in the page of the frame. The script in the frame
// paints them with the CSS Custom Highlight API (`frame/page-script.ts`): the DOM of the page does
// not change.
import type { Mark } from './frame-messages.ts'

/** The names of the highlights. */
export const HIGHLIGHT: Record<Mark['look'], string> = {
  /** The open threads. */
  thread: 'kb-thread',
  /** The thread in focus. */
  active: 'kb-thread-active',
  /** The text of a new thread, while its first comment is written. */
  draft: 'kb-draft',
}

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

/** The CSS of the highlights, with the colours of the app now. */
export function highlightCss(): string {
  const { thread, active } = highlightColours()
  return `
::highlight(${HIGHLIGHT.thread}) { background-color: ${thread}; }
::highlight(${HIGHLIGHT.active}) { background-color: ${active}; }
::highlight(${HIGHLIGHT.draft}) { background-color: rgb(59 130 246 / 0.3); }
`
}
