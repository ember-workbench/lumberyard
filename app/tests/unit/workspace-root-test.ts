// The marks of the workspace on an element that is not <html>: a host app shows Lumberyard in a
// part of its page, with a theme of its own.
import { module, test } from 'qunit'
import { setupTest } from 'ember-qunit'
import { appCss } from 'kb/lib/livery'
import { highlightColours } from 'kb/lib/highlights'
import type LayoutService from 'kb/services/layout'

module('Unit | workspace root', function (hooks) {
  setupTest(hooks)

  let root: HTMLElement
  let style: HTMLStyleElement
  let stop: () => void

  const value = (name: string, element: Element = root) =>
    getComputedStyle(element).getPropertyValue(name).trim()

  hooks.beforeEach(function () {
    root = document.createElement('div')
    style = document.createElement('style')
    document.body.append(root, style)
    const layout = this.owner.lookup('service:layout') as LayoutService
    layout.choice = 'dark'
    stop = layout.start(root)
  })

  hooks.afterEach(function () {
    stop()
    root.remove()
    style.remove()
  })

  test('the element has the dark tokens, and the page keeps its own', function (assert) {
    const page = document.documentElement
    assert.strictEqual(value('--ly-accent'), '#d9a46c')
    assert.strictEqual(value('--background'), '#1f1f23', 'the Joinery token')
    assert.strictEqual(value('color-scheme'), 'dark')
    assert.true(value('--ly-accent-soft').includes('#d9a46c'), 'a mix of the dark accent')
    assert.notStrictEqual(value('--background', page), '#1f1f23')
    assert.notStrictEqual(value('color-scheme', page), 'dark')
    assert.strictEqual(getComputedStyle(root).backgroundColor, 'rgb(20, 20, 22)', 'the paper')
  })

  test('the team livery and the highlights of a page use the element', function (assert) {
    style.textContent = appCss({ accent: '#2f5bd3', accentDark: '#8fb0ff', paper: '#f2f4f8' })
    assert.strictEqual(value('--ly-accent'), '#8fb0ff')
    assert.strictEqual(value('--background'), '#1f1f23', 'the dark surface stays')
    assert.true(highlightColours().thread.includes('#8fb0ff'))
  })
})
