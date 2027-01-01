// Two gestures in the page of the frame that Harnessed has no action for: selecting text, and a
// click on one point of the text (a click on a highlight). And a read of the highlights that the
// app painted (the CSS Custom Highlight API has no DOM to query). The checks of the tests still
// go through the harnesses.
import { settled } from '@ember/test-helpers'

const FRAME = '[data-test-page-frame]'

function testRoot(): ParentNode {
  return document.querySelector('#ember-testing') ?? document
}

/** Waits until the app and the page have each message that the other one sent before now. */
async function delivered(page: Window): Promise<void> {
  for (const to of [window, page, window])
    await new Promise<void>(resolve => {
      const channel = `test-${performance.now()}`
      const onMessage = (event: MessageEvent) => {
        if (event.data !== channel) return
        to.removeEventListener('message', onMessage)
        resolve()
      }
      to.addEventListener('message', onMessage)
      to.postMessage(channel, '*')
    })
  await settled()
}

/** The document of the page in the frame, once its page has loaded and has the state of the app. */
export async function pageDocument(timeout = 4000): Promise<Document> {
  const end = Date.now() + timeout
  for (;;) {
    const frame = testRoot().querySelector<HTMLIFrameElement>(FRAME)
    const doc = frame?.contentDocument
    if (doc?.defaultView && doc.readyState === 'complete' && doc.querySelector('main')) {
      await delivered(doc.defaultView)
      return doc
    }
    if (Date.now() > end) throw new Error('The page in the frame did not load.')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

/** A range over one occurrence of `text` in one text node of the page. */
function rangeOf(doc: Document, text: string, section?: string, occurrence = 0): Range {
  const root = section ? doc.getElementById(section) : doc.querySelector('main')
  if (!root) throw new Error(`The page has no ${section ?? 'main'}.`)
  const walker = doc.createTreeWalker(root, 4)
  let seen = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const data = (node as Text).data
    for (let at = data.indexOf(text); at !== -1; at = data.indexOf(text, at + 1)) {
      if (seen++ === occurrence) {
        const range = doc.createRange()
        range.setStart(node, at)
        range.setEnd(node, at + text.length)
        return range
      }
    }
  }
  throw new Error(`The page has no "${text}".`)
}

/** How many pixels of `selector` are under the end of the page view, where nobody can see them. */
export function pixelsUnderTheView(selector: string): number {
  const bottom = (one: string) => testRoot().querySelector(one)?.getBoundingClientRect().bottom
  const [end, view] = [bottom(selector), bottom(FRAME)]
  if (end === undefined || view === undefined) throw new Error(`The app has no ${selector}.`)
  return Math.max(0, end - view)
}

/** Selects `text` in the page, as a reader does with the mouse. */
export async function selectInPage(
  text: string,
  options: { section?: string; occurrence?: number; block?: ScrollLogicalPosition } = {},
): Promise<void> {
  const doc = await pageDocument()
  const range = rangeOf(doc, text, options.section, options.occurrence)
  range.startContainer.parentElement?.scrollIntoView({ block: options.block ?? 'center' })
  const selection = doc.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
  // `selectionchange` comes in a later task.
  await new Promise(resolve => setTimeout(resolve, 20))
  await pageDocument()
}

/** Clicks the page on the middle of `text`, as a reader clicks a highlight. */
export async function clickInPage(text: string, options: { section?: string } = {}): Promise<void> {
  const doc = await pageDocument()
  const win = doc.defaultView
  if (!win) throw new Error('The page has no window.')
  const range = rangeOf(doc, text, options.section)
  range.startContainer.parentElement?.scrollIntoView({ block: 'center' })
  doc.getSelection()?.removeAllRanges()
  // The first box of the text: a text on two lines has a bounding box over both.
  const rect = range.getClientRects()[0] ?? range.getBoundingClientRect()
  const x = rect.left + rect.width / 2
  const y = rect.top + rect.height / 2
  const target = doc.elementFromPoint(x, y) ?? doc.body
  target.dispatchEvent(
    new win.MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }),
  )
  await pageDocument()
}

/** The text of each range that the app painted with the highlight `name`, in the page. */
export async function painted(
  name: 'kb-thread' | 'kb-thread-active' | 'kb-draft',
): Promise<string[]> {
  const doc = await pageDocument()
  const win = doc.defaultView as (Window & typeof globalThis) | null
  const highlight = win?.CSS.highlights.get(name)
  if (!highlight) return []
  return [...highlight].map(range => range.toString().replace(/\s+/g, ' ').trim()).sort()
}
