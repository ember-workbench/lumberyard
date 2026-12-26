// The workspace state that stays in the browser between tests: the layout keys of localStorage.
import { settled } from '@ember/test-helpers'
import { checkA11y } from '@jig-ts/ember'
import { LAYOUT_KEYS } from 'kb/services/layout'

/** Removes the stored layout, so that each test starts with the defaults. */
export function clearLayout(): void {
  for (const key of Object.values(LAYOUT_KEYS)) localStorage.removeItem(key)
}

/** The computed value of a CSS property of the first element of `selector`. */
export function computed(selector: string, property: string): string {
  const element = document.querySelector(selector)
  if (!element) throw new Error(`No element matches ${selector}.`)
  return getComputedStyle(element).getPropertyValue(property).trim()
}

/** The box on the screen of an element, or of the first element of a selector. */
export function boxOf(target: string | Element | null): DOMRect {
  const element = typeof target === 'string' ? document.querySelector(target) : target
  if (!element) throw new Error(`No element: ${String(target)}.`)
  return element.getBoundingClientRect()
}

const app = () => document.querySelector('#ember-testing') as HTMLElement

/** Sets the width of the window of the app, as `390px`. The shell watches its own width. */
export async function appWidth(px: string): Promise<void> {
  app().style.width = px
  // A ResizeObserver tells the change after the next frame.
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  await settled()
  // A button of Joinery changes its size with a transition: a test reads the end size.
  await Promise.all(document.getAnimations().map(animation => animation.finished))
}

/** Gives the app the width of the test page again. */
export const resetAppWidth = (): Promise<void> => appWidth('')

/**
 * The violations of the axe audit of the app, as `rule: target` lines. The rule
 * `landmark-no-duplicate-main` is off: the QUnit page has its own main landmark
 * (`<div id="qunit" role="main">`, out of the app), so axe always finds two. In its place, the
 * audit checks that the app has one `<main>`.
 */
export async function audit(): Promise<string[]> {
  const app = document.querySelector('#ember-testing') as HTMLElement
  // A part of a library changes its colours with a transition: audit the end colours.
  await Promise.all(document.getAnimations().map(animation => animation.finished))
  const found = await checkA11y(app)
  const mains = app.querySelectorAll('main, [role="main"]').length
  return [
    ...found
      .filter(v => v.id !== 'landmark-no-duplicate-main')
      .flatMap(v => v.targets.map(target => `${v.id}: ${target}`)),
    ...(mains === 1 ? [] : [`one-main: the app has ${mains} main landmarks`]),
  ]
}
