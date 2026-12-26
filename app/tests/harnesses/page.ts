// A page of the index: the head, the frame, and the page inside the frame.
import { ComponentHarness, role, testId, text } from '@harnessed-ts/core'
import { host } from './host.ts'
import { MarginHarness } from './comments.ts'

/**
 * The page in the frame (the fake server's page: `fake/fixtures.ts`). It shows the embed
 * messages that it got from the app, and it has links.
 */
export class FramePageHarness extends ComponentHarness {
  /** The theme that the app sent, or null. */
  async theme(): Promise<string | null> {
    return this.elementBy(testId('frame-state')).attribute('data-theme')
  }

  /** The section of the last `go` that the app sent, or null. */
  async went(): Promise<string | null> {
    return this.elementBy(testId('frame-state')).attribute('data-go')
  }

  /** Clicks a link of the page. */
  async clickLink(label: string): Promise<void> {
    await this.elementBy(text(label)).click()
  }
}
host(FramePageHarness, testId('frame-page'))

/** `/p/<page id>` (`components/page-view.gts`). */
export class PageViewHarness extends ComponentHarness {
  async title(): Promise<string> {
    return (await this.elementBy(testId('page-title')).text()).trim()
  }

  /** The page id of the view. */
  async pageId(): Promise<string | null> {
    return this.self.attribute('data-test-page-view')
  }

  /** True when the page in the frame said `ready`. */
  async isReady(): Promise<boolean> {
    return (await this.elementBy(testId('page-frame-box')).attribute('data-ready')) === 'true'
  }

  /** The notice over the frame (a link to no page), or ''. */
  async notice(): Promise<string> {
    const notice = this.elementBy(testId('frame-notice'))
    return (await notice.count()) ? (await notice.text()).trim() : ''
  }

  /**
   * The page inside the frame. Wait for `isReady` before you use it: the harness enters the
   * document that the frame has at that time. Before the page loads, that is the empty first
   * document of the frame, and the page never comes into it.
   */
  get frame(): FramePageHarness {
    return this.childHarness(FramePageHarness, { frame: testId('page-frame') })
  }

  /**
   * The comment margin of the page. It is in the Comments tab of the inspector, in the Aside
   * region and not in the page view, so the harness looks for it in the whole app.
   */
  get margin(): MarginHarness {
    return new MarginHarness(this._env)
  }

  /** True when the "Add comment" button shows (on a selection in the page). */
  async canAddComment(): Promise<boolean> {
    return (await this.elementBy(testId('add-comment')).count()) > 0
  }

  /** The note over a selection that cannot get a comment (in a diagram), or ''. */
  async selectionNote(): Promise<string> {
    const note = this.elementBy(testId('selection-note'))
    return (await note.count()) ? (await note.text()).replace(/\s+/g, ' ').trim() : ''
  }

  async addComment(): Promise<void> {
    await this.elementBy(testId('add-comment')).click()
  }

  /** True when the page has a comment margin (the `kb.comments` flag). */
  async hasMargin(): Promise<boolean> {
    return (await this.margin.count()) > 0
  }
}
host(PageViewHarness, testId('page-view'))

/** The toolbar of a page in the workspace (`components/page-view.gts`, FR-5). */
export class PageToolbarHarness extends ComponentHarness {
  /** The items of the breadcrumb, as `Millwork`, `Codegen`, the title. */
  async crumbs(): Promise<string[]> {
    return (await this.elementBy(testId('crumb')).texts()).map(t => t.trim())
  }

  /** The kind and the status. */
  async badges(): Promise<string[]> {
    return (await this.elementBy(testId('page-badge')).texts()).map(t => t.trim())
  }

  /** The text and the address of the link to the published page, or null. */
  async published(): Promise<{ text: string; href: string | null } | null> {
    const link = this.elementBy(testId('page-published'))
    if (!(await link.count())) return null
    return {
      text: (await link.text()).replace(/\s+/g, ' ').trim(),
      href: await link.attribute('href'),
    }
  }

  /** The `aria-expanded` of the inspector button. */
  async inspectorExpanded(): Promise<string | null> {
    return this.elementBy(testId('inspector-toggle')).attribute('aria-expanded')
  }

  async toggleInspector(): Promise<void> {
    await this.elementBy(testId('inspector-toggle')).click()
  }
}
host(PageToolbarHarness, testId('page-toolbar'))

/** The view of a page id that the index does not have. */
export class MissingPageHarness extends ComponentHarness {
  async text(): Promise<string> {
    return (await this.self.text()).replace(/\s+/g, ' ').trim()
  }
}
host(MissingPageHarness, testId('page-missing'))

/** The inspector of a page in the workspace (`components/inspector.gts`, FR-9). */
export class InspectorHarness extends ComponentHarness {
  /** The tabs, as `Comments 2`, `Outline`, `Details`. */
  async tabs(): Promise<string[]> {
    return (await this.elementBy(role('tab')).texts()).map(t => t.replace(/\s+/g, ' ').trim())
  }

  /** The name of the selected tab, as `Comments`. */
  async selected(): Promise<string | null> {
    const tabs = await this.elementBy(role('tab')).all()
    for (const tab of tabs)
      if ((await tab.attribute('aria-selected')) === 'true') return tab.attribute('data-test-tab')
    return null
  }

  /** Selects a tab by a click: `comments`, `outline` or `details`. */
  async select(tab: string): Promise<void> {
    await this.elementBy(testId('tab'))
      .nth(await this.#indexOf(tab))
      .click()
  }

  /** Presses a key on a tab, as `ArrowRight` or `Meta+.`. */
  async press(tab: string, key: string): Promise<void> {
    await this.elementBy(testId('tab'))
      .nth(await this.#indexOf(tab))
      .press(key)
  }

  /** True when the inspector is open. */
  async isOpen(): Promise<boolean> {
    return (await this.self.attribute('data-state')) === 'open'
  }

  /** The sections of the Outline tab. */
  async outline(): Promise<string[]> {
    return (await this.elementBy(testId('outline-item')).texts()).map(t => t.trim())
  }

  /** Goes to a section of the Outline tab. */
  async goTo(section: string): Promise<void> {
    await this.elementBy(role('button', { name: section })).click()
  }

  /** The rows of the Details tab, as `Owner Ben Okafor`. */
  async details(): Promise<string[]> {
    const clean = (t: string) => t.replace(/\s+/g, ' ').trim()
    const terms = (await this.elementBy(testId('detail-term')).texts()).map(clean)
    const rows = (await this.elementBy(testId('detail')).texts()).map(clean)
    return rows.map((row, i) => `${terms[i]} ${clean(row.slice(terms[i]?.length ?? 0))}`)
  }

  /** Opens a related page of the Details tab. */
  async openRelated(title: string): Promise<void> {
    await this.elementBy(role('link', { name: title })).click()
  }

  /** The comment margin, in the Comments tab. */
  get margin(): MarginHarness {
    return this.childHarness(MarginHarness)
  }

  async #indexOf(tab: string): Promise<number> {
    const names = await this.elementBy(testId('tab')).map(t => t.attribute('data-test-tab'))
    const index = names.indexOf(tab)
    if (index < 0) throw new Error(`The inspector has no tab ${tab}.`)
    return index
  }
}
host(InspectorHarness, testId('inspector'))
