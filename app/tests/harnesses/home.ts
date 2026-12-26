// The home page: the index of the pages, the tree of the sidebar, the recent changes and the search.
import { ComponentHarness, role, testId, text } from '@harnessed-ts/core'
import { host } from './host.ts'

const clean = (text: string) => text.replace(/\s+/g, ' ').trim()

/** The tree: projects, groups and pages nested by parent (`components/page-tree.gts`). */
export class PageTreeHarness extends ComponentHarness {
  /** The names of the projects, with their page counts. */
  async projects(): Promise<string[]> {
    return (await this.elementBy(testId('tree-project-name')).texts()).map(t =>
      t.replace(/\s+/g, ' ').trim(),
    )
  }

  /** The titles of the groups. */
  async groups(): Promise<string[]> {
    return this.elementBy(testId('tree-group-title')).texts()
  }

  /** The title of each page, in the order of the tree. A child page starts with `↳ `. */
  async pages(): Promise<string[]> {
    const items = await this.elementBy(testId('tree-page-title')).all()
    return Promise.all(
      items.map(async item => {
        const depth = Number(await item.attribute('data-depth'))
        return `${depth > 0 ? '↳ ' : ''}${(await item.text()).trim()}`
      }),
    )
  }

  /** Opens a page by its title. */
  async open(title: string): Promise<void> {
    await this.elementBy(text(title)).click()
  }

  /** The title of the page with `aria-current="page"`, or null (the tree of the sidebar). */
  async active(): Promise<string | null> {
    // Each link has one title, so the two lists have the same order.
    const current = await this.elementBy(testId('tree-link')).map(l => l.attribute('aria-current'))
    const titles = await this.elementBy(testId('tree-page-title')).texts()
    const index = current.indexOf('page')
    return index < 0 ? null : (titles[index]?.trim() ?? null)
  }

  /** The `aria-expanded` of the disclosure button of a project. */
  async expanded(project: string): Promise<string | null> {
    return this.elementBy(testId('tree-toggle'))
      .nth(await this.#indexOf(project))
      .attribute('aria-expanded')
  }

  /** Clicks the disclosure button of a project. */
  async toggle(project: string): Promise<void> {
    await this.elementBy(testId('tree-toggle'))
      .nth(await this.#indexOf(project))
      .click()
  }

  /** True when the page with this title shows. */
  async shows(title: string): Promise<boolean> {
    const titles = await this.elementBy(testId('tree-page-title')).all()
    for (const item of titles) if ((await item.text()).trim() === title) return item.isVisible()
    return false
  }

  async #indexOf(project: string): Promise<number> {
    const slugs = await this.elementBy(testId('tree-toggle')).map(b =>
      b.attribute('data-test-tree-toggle'),
    )
    const index = slugs.indexOf(project)
    if (index < 0) throw new Error(`The tree has no project ${project}.`)
    return index
  }
}
host(PageTreeHarness, testId('tree'))

/** The home page of the workspace: the index of the pages (`components/pages-home.gts`). */
export class PagesIndexHarness extends ComponentHarness {
  async #texts(id: string): Promise<string[]> {
    return (await this.elementBy(testId(id)).texts()).map(clean)
  }

  async title(): Promise<string> {
    return clean(await this.elementBy(testId('home-title')).text())
  }

  /** `3 pages in 2 projects`. */
  async summary(): Promise<string> {
    return clean(await this.elementBy(testId('home-summary')).text())
  }

  /** The head of each project, as `Millwork Codegen, 2 pages`. */
  async sections(): Promise<string[]> {
    return this.#texts('page-section-head')
  }

  /** The title of the page of each row. */
  async pages(): Promise<string[]> {
    return this.#texts('page-row-title')
  }

  /** The text of a row: the title, what the page is about, the kind, the status, the owner. */
  async row(index: number): Promise<string> {
    return clean(await this.elementBy(testId('page-row')).nth(index).text())
  }

  /** Opens the page of a row. */
  async open(index: number): Promise<void> {
    await this.elementBy(testId('page-row-title')).nth(index).click()
  }

  /** Each filter with its count, as `Drafts 2`. */
  async filters(): Promise<string[]> {
    return this.#texts('page-filter')
  }

  /** The filter that is on. */
  async activeFilter(): Promise<string | null> {
    const pressed = await this.elementBy(testId('page-filter')).map(f =>
      f.attribute('aria-pressed'),
    )
    return (await this.filters())[pressed.indexOf('true')] ?? null
  }

  async setFilter(name: string): Promise<void> {
    await this.elementBy(role('button', { name })).click()
  }

  async newNote(): Promise<void> {
    await this.elementBy(testId('home-new-note')).click()
  }

  /** The line at the end of the page on a phone. */
  async lastChange(): Promise<string> {
    return clean(await this.elementBy(testId('last-change')).text())
  }

  /** The text of the open comments at the side, with no heading. */
  async openComments(): Promise<string> {
    return (await this.#texts('home-open-comments')).join('; ')
  }

  /** Opens an open thread of the side in its page. */
  async openThread(index: number): Promise<void> {
    await this.elementBy(testId('home-thread')).nth(index).click()
  }

  /** The title of the message of a team with no pages. */
  async emptyTitle(): Promise<string> {
    return clean(await this.elementBy(testId('empty-title')).text())
  }
}
host(PagesIndexHarness, testId('home'))

/** The recent changes of the home page in the workspace (FR-8). */
export class RecentChangesHarness extends ComponentHarness {
  /** Each change, as `Page title change, author, date`. */
  async changes(): Promise<string[]> {
    return (await this.elementBy(testId('recent-change')).texts()).map(t =>
      t.replace(/\s+/g, ' ').trim(),
    )
  }
}
host(RecentChangesHarness, testId('recent-changes'))

/** The search of the pages and their sections (`components/page-search.gts`). */
export class PageSearchHarness extends ComponentHarness {
  async search(query: string): Promise<void> {
    await this.elementBy(testId('search-input')).fill(query)
  }

  /** The title of each hit. */
  async titles(): Promise<string[]> {
    return (await this.elementBy(testId('search-title')).texts()).map(t => t.trim())
  }

  /** The page title of each section hit. */
  async pageTitles(): Promise<string[]> {
    return (await this.elementBy(testId('search-page')).texts()).map(t => t.trim())
  }

  /** True when the search says that nothing matches. */
  async isEmpty(): Promise<boolean> {
    return (await this.elementBy(text('No page or section matches.')).count()) > 0
  }

  /** Opens the first hit with this title. */
  async open(title: string): Promise<void> {
    const index = (await this.titles()).indexOf(title)
    if (index < 0) throw new Error(`No hit has the title ${title}.`)
    await this.elementBy(testId('search-title')).nth(index).click()
  }
}
host(PageSearchHarness, testId('search'))
