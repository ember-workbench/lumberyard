// The layout of the workspace: the open sidebar and inspector, the tab
// of the inspector and the theme. The state stays in localStorage for the next visit. `start`
// marks the root element for the livery styles and listens for the shortcuts Cmd+B (Ctrl+B) and
// Cmd+period (Ctrl+period). The application template calls `start`.
import Service from '@ember/service'
import { getOwner } from '@ember/owner'
import type ApplicationInstance from '@ember/application/instance'
import { tracked } from '@glimmer/tracking'
import { waitForPromise } from '@ember/test-waiters'

export const LAYOUT_KEYS = {
  sidebar: 'kb.sidebar',
  inspector: 'kb.inspector',
  tab: 'kb.tab',
  theme: 'kb.theme',
} as const

export const INSPECTOR_TABS = ['comments', 'outline', 'details'] as const
export type InspectorTab = (typeof INSPECTOR_TABS)[number]
export type Theme = 'light' | 'dark'
/** A pane that shows as a drawer over the page, when the app is narrow. */
export type Drawer = 'sidebar' | 'inspector'

/** Less wide than this, the panes are drawers (NFR-3). */
export const NARROW = 768

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** The shortcuts, as the system of the reader writes them: `⌘B` on a Mac, else `Ctrl+B`. */
export const SHORTCUT = {
  sidebar: MAC ? '⌘B' : 'Ctrl+B',
  inspector: MAC ? '⌘.' : 'Ctrl+.',
} as const

/** The pane element of each drawer. */
const DRAWER_ELEMENT: Record<Drawer, string> = {
  sidebar: '#kb-sidebar',
  inspector: '#kb-inspector',
}

/** The elements that stay live while a drawer is open: live regions, and the backdrop. */
const KEEP = '[aria-live], [role="status"], [role="alert"], [role="log"], [data-drawer-keep]'

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'

const DARK = '(prefers-color-scheme: dark)'

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // No storage (a private window, a full quota): the state stays for this visit only.
  }
}

/** A promise of the next animation frame: the render of a change is in the DOM then. */
const afterFrame = (): Promise<void> =>
  new Promise(resolve => requestAnimationFrame(() => resolve()))

/**
 * True when the key goes to a text field or an editor, which has its own Ctrl+B. A duck type: an
 * element of the page in the frame is not an `HTMLElement` of the app window.
 */
function editable(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  if (!element || typeof element.matches !== 'function') return false
  return element.isContentEditable || element.matches('input, textarea, select')
}

/** The keys of `shortcut`: the page in the frame sends them to the app. */
export const SHORTCUTS = ['b', '.'] as const

/** True for a key with Cmd or Ctrl, and with no Alt or Shift. */
const isShortcut = (event: KeyboardEvent): boolean =>
  (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey

/** The first and the last element of a drawer that shows and can take the focus. */
function tabStops(drawer: Element): [HTMLElement | undefined, HTMLElement | undefined] {
  const items = [...drawer.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    item => item.getClientRects().length > 0,
  )
  return [items[0], items[items.length - 1]]
}

export default class LayoutService extends Service {
  @tracked sidebarOpen = read(LAYOUT_KEYS.sidebar) !== 'closed'
  @tracked inspectorOpen = read(LAYOUT_KEYS.inspector) !== 'closed'
  @tracked inspectorTab: InspectorTab =
    INSPECTOR_TABS.find(t => t === read(LAYOUT_KEYS.tab)) ?? 'comments'
  /** The theme that the user chose, or null to follow the system. */
  @tracked choice: Theme | null =
    (['light', 'dark'] as const).find(t => t === read(LAYOUT_KEYS.theme)) ?? null
  @tracked systemDark = this.media(DARK).matches

  /** The element of the AppShell Aside region, where a page renders its inspector. */
  @tracked inspectorHost: HTMLElement | null = null
  /** True when the app is less than 768px wide: the panes are drawers, and not stored. */
  @tracked narrow = false
  /** The open drawer of a narrow app. */
  @tracked drawer: Drawer | null = null

  #root: HTMLElement | null = null
  /** The element that had the focus before the drawer opened. */
  #opener: HTMLElement | null = null
  /** The number of inspectors on the screen. With none, the inspector toggle does nothing. */
  #inspectors = 0
  /** The elements that an open drawer made inert. */
  #inerted: HTMLElement[] = []

  /** An inspector tells that it is on the screen. Gives the function that tells that it went. */
  mountInspector(): () => void {
    this.#inspectors++
    return () => {
      this.#inspectors--
      // The next page can have its inspector in the same render: look after it. A drawer with no
      // inspector (the Back button of the browser) would leave the next screen inert.
      void waitForPromise(
        Promise.resolve().then(() => {
          if (!this.#inspectors && this.drawer === 'inspector') this.closeDrawer()
        }),
      )
    }
  }

  /** The media query list of `query`. A test replaces it to give a system theme. */
  media(query: string): MediaQueryList {
    return window.matchMedia(query)
  }

  get theme(): Theme {
    return this.choice ?? (this.systemDark ? 'dark' : 'light')
  }

  /** True when the sidebar shows: open, or the open drawer of a narrow app. */
  get sidebarShown(): boolean {
    return this.narrow ? this.drawer === 'sidebar' : this.sidebarOpen
  }

  /** True when the inspector shows: open, or the open drawer of a narrow app. */
  get inspectorShown(): boolean {
    return this.narrow ? this.drawer === 'inspector' : this.inspectorOpen
  }

  setNarrow = (narrow: boolean): void => {
    if (narrow === this.narrow) return
    this.narrow = narrow
    if (!narrow) this.closeDrawer()
  }

  /** Opens the palette. The palette of the workspace gives it. */
  openPalette: (() => void) | null = null

  /** The search of the sidebar and of the bar of a phone. An open drawer closes first. */
  search = (): void => {
    const opener = this.#opener
    this.#opener = null
    this.closeDrawer()
    // The palette gives the focus back to the element that has it now.
    opener?.focus()
    this.openPalette?.()
  }

  closeDrawer = (): void => {
    if (!this.drawer) return
    this.drawer = null
    this.#releaseModal()
    const opener = this.#opener
    this.#opener = null
    // The page is inert while the drawer is open: the focus goes back after the render.
    void waitForPromise(afterFrame().then(() => opener?.focus()))
  }

  #toggleDrawer(drawer: Drawer): void {
    if (this.drawer === drawer) return this.closeDrawer()
    const active = this.#root?.ownerDocument.activeElement
    if (!this.drawer) this.#opener = active instanceof HTMLElement ? active : null
    this.drawer = drawer
    // After the render, the drawer is modal, and the focus goes into it.
    const doc = this.#root?.ownerDocument
    void waitForPromise(
      afterFrame().then(() => {
        if (this.drawer !== drawer) return
        const element = doc?.querySelector<HTMLElement>(DRAWER_ELEMENT[drawer])
        if (element) this.#makeModal(element)
        doc?.querySelector<HTMLElement>(`[data-drawer-focus='${drawer}']`)?.focus()
      }),
    )
  }

  /** The element of the app: the walk of `#makeModal` stops there. */
  #appRoot(doc: Document): Element {
    const root = (getOwner(this) as ApplicationInstance | undefined)?.rootElement
    const element = typeof root === 'string' ? doc.querySelector(root) : root
    return element instanceof Element ? element : doc.body
  }

  /** Makes each sibling of the drawer and of its parents inert, up to the app (a modal dialog). */
  #makeModal(drawer: HTMLElement): void {
    this.#releaseModal()
    const stop = this.#appRoot(drawer.ownerDocument)
    for (let element: HTMLElement = drawer; element !== stop && element.parentElement;) {
      const parent: HTMLElement = element.parentElement
      for (const sibling of parent.children) {
        if (sibling === element || !(sibling instanceof HTMLElement)) continue
        if (sibling.inert || sibling.matches(KEEP)) continue
        sibling.inert = true
        this.#inerted.push(sibling)
      }
      element = parent
    }
  }

  #releaseModal(): void {
    for (const element of this.#inerted) element.inert = false
    this.#inerted = []
  }

  /** Keeps Tab and Shift+Tab in the open drawer. Gives true when it moved the focus. */
  #trapTab(event: KeyboardEvent): boolean {
    const drawer =
      this.drawer && this.#root?.ownerDocument.querySelector(DRAWER_ELEMENT[this.drawer])
    if (!drawer) return false
    const [first, last] = tabStops(drawer)
    if (!first || !last) return false
    const active = drawer.ownerDocument.activeElement
    const [from, to] = event.shiftKey ? [first, last] : [last, first]
    if (drawer.contains(active) && active !== from) return false
    to.focus()
    return true
  }

  toggleSidebar = (): void => {
    if (this.narrow) return this.#toggleDrawer('sidebar')
    this.sidebarOpen = !this.sidebarOpen
    write(LAYOUT_KEYS.sidebar, this.sidebarOpen ? 'open' : 'closed')
  }

  toggleInspector = (): void => {
    if (!this.#inspectors) return
    if (this.narrow) return this.#toggleDrawer('inspector')
    this.inspectorOpen = !this.inspectorOpen
    write(LAYOUT_KEYS.inspector, this.inspectorOpen ? 'open' : 'closed')
  }

  selectTab = (tab: InspectorTab): void => {
    this.inspectorTab = tab
    write(LAYOUT_KEYS.tab, tab)
  }

  /** Opens the inspector on the Comments tab: a click on a passage of a thread (FR-6). */
  openComments = (): void => {
    if (!this.inspectorShown) this.toggleInspector()
    this.selectTab('comments')
  }

  toggleTheme = (): void => {
    this.choice = this.theme === 'dark' ? 'light' : 'dark'
    write(LAYOUT_KEYS.theme, this.choice)
    this.#paint()
  }

  /** The keys of an open drawer: Esc closes it, and Tab stays in it. False for another key. */
  #drawerKey(event: KeyboardEvent): boolean {
    if (event.key === 'Escape') {
      this.closeDrawer()
      event.preventDefault()
      return true
    }
    if (event.key !== 'Tab') return false
    if (this.#trapTab(event)) event.preventDefault()
    return true
  }

  onKey = (event: KeyboardEvent): void => {
    if (this.drawer && !event.defaultPrevented && this.#drawerKey(event)) return
    if (!isShortcut(event) || event.defaultPrevented || editable(event.target)) return
    // With Caps Lock, the key is `B`.
    if (this.shortcut(event.key.toLowerCase())) event.preventDefault()
  }

  /** Does the shortcut of a key with Cmd or Ctrl. False: the key has none. */
  shortcut(key: string): boolean {
    if (key === 'b') this.toggleSidebar()
    else if (key === '.') this.toggleInspector()
    else return false
    return true
  }

  /** Marks `root` for the livery styles and starts the shortcuts. Gives the function that stops. */
  start(root: HTMLElement): () => void {
    this.#root = root
    this.#paint()
    const doc = root.ownerDocument
    const system = this.media(DARK)
    const onSystem = (event: MediaQueryListEvent) => {
      this.systemDark = event.matches
      this.#paint()
    }
    doc.addEventListener('keydown', this.onKey)
    system.addEventListener('change', onSystem)
    return () => {
      this.#releaseModal()
      doc.removeEventListener('keydown', this.onKey)
      system.removeEventListener('change', onSystem)
      delete root.dataset['kbWorkspace']
      delete root.dataset['theme']
      root.classList.remove('dark')
      if (this.#root === root) this.#root = null
      // After the render that removes the workspace: the drawer is in that render.
      this.#opener = null
      void waitForPromise(
        Promise.resolve().then(() => {
          if (!this.#root) this.drawer = null
        }),
      )
    }
  }

  #paint(): void {
    const root = this.#root
    if (!root) return
    root.dataset['kbWorkspace'] = ''
    root.dataset['theme'] = this.theme
    // The Joinery parts have their dark rules under `.dark`.
    root.classList.toggle('dark', this.theme === 'dark')
  }
}

declare module '@ember/service' {
  interface Registry {
    layout: LayoutService
  }
}
