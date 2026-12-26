import { module, test } from 'qunit'
import { scrollInPane } from 'kb/lib/scroll-in-pane'

const block = (height: number, style = '') => {
  const element = document.createElement('div')
  element.style.cssText = `height: ${height}px; ${style}`
  return element
}

module('Unit | scrollInPane', function (hooks) {
  let page: HTMLElement
  let pane: HTMLElement
  let row: HTMLElement

  hooks.beforeEach(function () {
    page = block(100, 'overflow-y: auto')
    pane = block(100, 'overflow-y: auto; scroll-padding-top: 30px')
    row = block(20)
    pane.append(block(300), row, block(300))
    page.append(block(400), pane)
    // Not in #ember-testing: its scale of 50% changes each measure.
    document.body.append(page)
  })

  hooks.afterEach(() => page.remove())

  test('a row below the view comes to the bottom of its pane, and the page around does not move', function (assert) {
    scrollInPane(row)
    assert.strictEqual(pane.scrollTop, 220)
    assert.strictEqual(page.scrollTop, 0)
  })

  test('a row above the view comes below the sticky headers', function (assert) {
    pane.scrollTop = 400
    scrollInPane(row)
    assert.strictEqual(pane.scrollTop, 270)
  })

  test('a row in view stays where it is', function (assert) {
    pane.scrollTop = 250
    scrollInPane(row)
    assert.strictEqual(pane.scrollTop, 250)
  })
})
