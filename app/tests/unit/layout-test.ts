// The layout of the workspace (PRD FR-2, FR-7, FR-9): the open panes, the tab of the inspector
// and the theme, kept in localStorage, and the shortcuts Cmd+B (Ctrl+B) and Cmd+period.
import { module, test } from 'qunit'
import { settled } from '@ember/test-helpers'
import { setupTest } from 'ember-qunit'
import LayoutService, { LAYOUT_KEYS } from 'kb/services/layout'
import { clearLayout } from '../helpers/workspace.ts'

/** A system theme for the test: `dark` when the media query of the dark theme matches. */
function withSystem(owner: { register(name: string, value: unknown): void }, dark: boolean): void {
  owner.register(
    'service:layout',
    class extends LayoutService {
      media(): MediaQueryList {
        return { matches: dark, addEventListener() {}, removeEventListener() {} } as never
      }
    },
  )
}

const key = (root: HTMLElement, init: KeyboardEventInit, target: EventTarget = root) => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  return event
}

module('Unit | layout', function (hooks) {
  setupTest(hooks)
  hooks.beforeEach(clearLayout)
  hooks.afterEach(clearLayout)

  test('with nothing stored, both panes are open, on the Comments tab, in the system theme', function (assert) {
    withSystem(this.owner, false)
    const layout = this.owner.lookup('service:layout') as LayoutService
    assert.true(layout.sidebarOpen)
    assert.true(layout.inspectorOpen)
    assert.strictEqual(layout.inspectorTab, 'comments')
    assert.strictEqual(layout.theme, 'light')
  })

  test('a system in the dark theme and no choice gives the dark theme (FR-7)', function (assert) {
    withSystem(this.owner, true)
    const layout = this.owner.lookup('service:layout') as LayoutService
    assert.strictEqual(layout.theme, 'dark')
  })

  test('it reads the stored state', function (assert) {
    localStorage.setItem(LAYOUT_KEYS.sidebar, 'closed')
    localStorage.setItem(LAYOUT_KEYS.inspector, 'closed')
    localStorage.setItem(LAYOUT_KEYS.tab, 'outline')
    localStorage.setItem(LAYOUT_KEYS.theme, 'dark')
    withSystem(this.owner, false)
    const layout = this.owner.lookup('service:layout') as LayoutService
    assert.false(layout.sidebarOpen)
    assert.false(layout.inspectorOpen)
    assert.strictEqual(layout.inspectorTab, 'outline')
    assert.strictEqual(layout.theme, 'dark', 'the choice wins over the system')
  })

  test('a stored value that it does not know gives the default', function (assert) {
    localStorage.setItem(LAYOUT_KEYS.tab, 'history')
    localStorage.setItem(LAYOUT_KEYS.theme, 'sepia')
    withSystem(this.owner, false)
    const layout = this.owner.lookup('service:layout') as LayoutService
    assert.strictEqual(layout.inspectorTab, 'comments')
    assert.strictEqual(layout.theme, 'light')
  })

  test('each change goes to localStorage', function (assert) {
    withSystem(this.owner, false)
    const layout = this.owner.lookup('service:layout') as LayoutService
    layout.mountInspector()
    layout.toggleSidebar()
    layout.toggleInspector()
    layout.selectTab('details')
    layout.toggleTheme()
    assert.false(layout.sidebarOpen)
    assert.false(layout.inspectorOpen)
    assert.strictEqual(layout.theme, 'dark')
    assert.deepEqual(
      Object.values(LAYOUT_KEYS).map(k => localStorage.getItem(k)),
      ['closed', 'closed', 'details', 'dark'],
    )
    layout.toggleSidebar()
    assert.strictEqual(localStorage.getItem(LAYOUT_KEYS.sidebar), 'open')
  })

  test('with no localStorage, the state still changes for the visit', function (assert) {
    const { getItem, setItem } = Storage.prototype
    Storage.prototype.getItem = () => {
      throw new Error('SecurityError')
    }
    Storage.prototype.setItem = () => {
      throw new Error('QuotaExceededError')
    }
    try {
      withSystem(this.owner, false)
      const layout = this.owner.lookup('service:layout') as LayoutService
      assert.true(layout.sidebarOpen)
      layout.toggleSidebar()
      assert.false(layout.sidebarOpen)
    } finally {
      Storage.prototype.getItem = getItem
      Storage.prototype.setItem = setItem
    }
  })

  test('start marks the root with the workspace and the theme, and stop removes the marks', function (assert) {
    withSystem(this.owner, false)
    const layout = this.owner.lookup('service:layout') as LayoutService
    const root = document.createElement('div')
    const stop = layout.start(root)
    assert.strictEqual(root.dataset['kbWorkspace'], '')
    assert.strictEqual(root.dataset['theme'], 'light')
    assert.false(root.classList.contains('dark'))
    layout.toggleTheme()
    assert.strictEqual(root.dataset['theme'], 'dark')
    assert.true(root.classList.contains('dark'), 'the Joinery parts get their dark rules')
    stop()
    assert.strictEqual(root.dataset['kbWorkspace'], undefined)
    assert.strictEqual(root.dataset['theme'], undefined)
    assert.false(root.classList.contains('dark'))
  })

  test('Ctrl+B and Cmd+B toggle the sidebar, Ctrl+period and Cmd+period the inspector', function (assert) {
    withSystem(this.owner, false)
    const layout = this.owner.lookup('service:layout') as LayoutService
    const root = document.createElement('div')
    document.body.append(root)
    const stop = layout.start(root)
    layout.mountInspector()
    try {
      assert.true(key(root, { key: 'b', ctrlKey: true }).defaultPrevented)
      assert.false(layout.sidebarOpen)
      key(root, { key: 'b', metaKey: true })
      assert.true(layout.sidebarOpen)
      key(root, { key: '.', ctrlKey: true })
      assert.false(layout.inspectorOpen)
      key(root, { key: '.', metaKey: true })
      assert.true(layout.inspectorOpen)
      key(root, { key: 'b' })
      assert.true(layout.sidebarOpen, 'a key with no Cmd or Ctrl does nothing')
      key(root, { key: 'B', ctrlKey: true })
      assert.false(layout.sidebarOpen, 'Caps Lock gives B: it is the same shortcut')
      key(root, { key: 'B', ctrlKey: true })
    } finally {
      stop()
      root.remove()
    }
    // The listener was on the document: a key on the document after stop must do nothing.
    key(root, { key: 'b', ctrlKey: true }, document.body)
    assert.true(layout.sidebarOpen, 'after stop, the keys do nothing')
  })

  test('the shortcuts leave the keys of a text field and of a part that used them', function (assert) {
    withSystem(this.owner, false)
    const layout = this.owner.lookup('service:layout') as LayoutService
    const root = document.createElement('div')
    const input = document.createElement('input')
    const editor = document.createElement('div')
    editor.contentEditable = 'true'
    root.append(input, editor)
    document.body.append(root)
    const stop = layout.start(root)
    // With no inspector on the screen, its shortcut does nothing.
    layout.mountInspector()
    try {
      key(root, { key: 'b', ctrlKey: true }, input)
      key(root, { key: 'b', ctrlKey: true }, editor)
      assert.true(layout.sidebarOpen, 'Ctrl+B in a text field is bold, not the sidebar')
      root.addEventListener('keydown', event => event.preventDefault(), { once: true })
      key(root, { key: '.', metaKey: true }, input.parentElement ?? root)
      assert.true(layout.inspectorOpen, 'a key that a part used does nothing')
    } finally {
      stop()
      root.remove()
    }
  })

  test('when narrow, the panes are drawers: one at a time, and not stored (FR-2, NFR-3)', function (assert) {
    withSystem(this.owner, false)
    const layout = this.owner.lookup('service:layout') as LayoutService
    layout.narrow = true
    layout.mountInspector()
    assert.strictEqual(layout.drawer, null)
    assert.false(layout.sidebarShown, 'a narrow app starts with no drawer')
    layout.toggleSidebar()
    assert.strictEqual(layout.drawer, 'sidebar')
    assert.true(layout.sidebarShown)
    layout.toggleInspector()
    assert.strictEqual(layout.drawer, 'inspector', 'one drawer at a time')
    assert.false(layout.sidebarShown)
    layout.openComments()
    assert.strictEqual(layout.drawer, 'inspector')
    assert.strictEqual(localStorage.getItem(LAYOUT_KEYS.sidebar), null)
    assert.strictEqual(localStorage.getItem(LAYOUT_KEYS.inspector), null)
    assert.true(layout.sidebarOpen, 'the wide state stays as it was')
  })

  test('the workspace starts again with no drawer', async function (assert) {
    const layout = this.owner.lookup('service:layout') as LayoutService
    const root = document.createElement('div')
    const stop = layout.start(root)
    layout.setNarrow(true)
    layout.toggleSidebar()
    assert.strictEqual(layout.drawer, 'sidebar')
    stop()
    await settled()
    assert.strictEqual(layout.drawer, null)
    layout.start(root)()
  })

  test('Esc closes the drawer', function (assert) {
    withSystem(this.owner, false)
    const layout = this.owner.lookup('service:layout') as LayoutService
    const root = document.createElement('div')
    document.body.append(root)
    const stop = layout.start(root)
    try {
      layout.narrow = true
      layout.toggleSidebar()
      assert.true(key(root, { key: 'Escape' }).defaultPrevented)
      assert.strictEqual(layout.drawer, null)
      assert.false(key(root, { key: 'Escape' }).defaultPrevented, 'with no drawer, Esc is free')
    } finally {
      stop()
      root.remove()
    }
  })

  test('a shortcut with Alt or Shift, and a key that a part used, do nothing', function (assert) {
    withSystem(this.owner, false)
    const layout = this.owner.lookup('service:layout') as LayoutService
    const root = document.createElement('div')
    document.body.append(root)
    const stop = layout.start(root)
    try {
      for (const more of [{ altKey: true }, { shiftKey: true }])
        assert.false(key(root, { key: 'b', ctrlKey: true, ...more }).defaultPrevented)
      assert.false(key(root, { key: 'k', ctrlKey: true }).defaultPrevented)
      assert.true(layout.sidebarOpen)
      layout.narrow = true
      layout.toggleSidebar()
      const used = (event: Event) => event.preventDefault()
      root.addEventListener('keydown', used)
      key(root, { key: 'Escape' })
      key(root, { key: 'b', ctrlKey: true })
      root.removeEventListener('keydown', used)
      assert.strictEqual(layout.drawer, 'sidebar', 'the drawer stays')
      assert.false(key(root, { key: 'Tab', ctrlKey: true }).defaultPrevented, 'no drawer element')
    } finally {
      stop()
      root.remove()
    }
  })

  test('Tab stays in the open drawer: from the last part to the first, and back', function (assert) {
    withSystem(this.owner, false)
    const layout = this.owner.lookup('service:layout') as LayoutService
    const root = document.createElement('div')
    root.innerHTML = `<button>Out</button><div id='kb-sidebar'></div>`
    document.body.append(root)
    const drawer = root.querySelector('#kb-sidebar') as HTMLElement
    const stop = layout.start(root)
    const focused = () => document.activeElement?.textContent
    try {
      layout.narrow = true
      layout.toggleSidebar()
      assert.false(key(root, { key: 'Tab' }).defaultPrevented, 'an empty drawer keeps no focus')
      drawer.innerHTML = `<button>One</button><button>Two</button><button hidden>No</button><button>Three</button>`
      const [one, two, , three] = [...drawer.querySelectorAll('button')]
      three?.focus()
      assert.true(key(root, { key: 'Tab' }).defaultPrevented)
      assert.strictEqual(focused(), 'One')
      assert.true(key(root, { key: 'Tab', shiftKey: true }).defaultPrevented)
      assert.strictEqual(focused(), 'Three')
      two?.focus()
      assert.false(key(root, { key: 'Tab' }).defaultPrevented, 'in the middle, the browser moves')
      assert.false(key(root, { key: 'Tab', shiftKey: true }).defaultPrevented)
      one?.focus()
      assert.false(key(root, { key: 'Tab' }).defaultPrevented)
      const out = root.querySelector('button')
      out?.focus()
      key(root, { key: 'Tab' })
      assert.strictEqual(focused(), 'One', 'from outside, Tab goes to the first')
      out?.focus()
      key(root, { key: 'Tab', shiftKey: true })
      assert.strictEqual(focused(), 'Three', 'and Shift+Tab to the last')
    } finally {
      stop()
      root.remove()
    }
  })

  test('with no inspector on the screen, the inspector toggle does nothing', function (assert) {
    withSystem(this.owner, false)
    const layout = this.owner.lookup('service:layout') as LayoutService
    layout.toggleInspector()
    assert.true(layout.inspectorOpen)
    assert.strictEqual(localStorage.getItem(LAYOUT_KEYS.inspector), null)
    layout.narrow = true
    layout.toggleInspector()
    assert.strictEqual(layout.drawer, null)
    const unmount = layout.mountInspector()
    layout.toggleInspector()
    assert.strictEqual(layout.drawer, 'inspector')
    layout.closeDrawer()
    unmount()
    layout.toggleInspector()
    assert.strictEqual(layout.drawer, null, 'after the inspector goes, the toggle does nothing')
  })
})
