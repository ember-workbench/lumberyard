/**
 * Scrolls `element` into the view of its nearest scroller, and scrolls nothing else. The browser's
 * `scrollIntoView` also scrolls each scroller around it. In a frame of the same origin that is the
 * page around the frame, so the landing page jumped down to its demo.
 */
export function scrollInPane(element: HTMLElement): void {
  const pane = scrollerOf(element)
  if (!pane) return
  const row = element.getBoundingClientRect()
  const view = pane.getBoundingClientRect()
  // The sticky headers of the tree cover the top of the pane, and its scroll padding is their height.
  const covered = parseFloat(getComputedStyle(pane).scrollPaddingTop) || 0
  if (row.top < view.top + covered) pane.scrollTop -= view.top + covered - row.top
  else if (row.bottom > view.bottom) pane.scrollTop += row.bottom - view.bottom
}

function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent
  }
  return null
}
