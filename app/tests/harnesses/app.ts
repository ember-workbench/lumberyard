// The bar of the app, the routes that a flag turns off, and the open comments.
import { ComponentHarness, role, testId } from '@harnessed-ts/core'
import { InboxButtonHarness, InboxHarness } from '@dovetail-ts/test-support'
import { harnessOf, host } from './host.ts'

const clean = (text: string) => text.replace(/\s+/g, ' ').trim()

/** The bar of the app (`components/app-header.gts`). */
export class AppHeaderHarness extends ComponentHarness {
  /** The links of the bar, as `Pages`, `Comments`, `Notes`, with no count. */
  async links(): Promise<string[]> {
    const texts = await this.elementBy(testId('nav')).texts()
    return texts.map(text => clean(text).replace(/ \d+( open)?$/, ''))
  }

  /** True when a button of the bar has this accessible name. */
  async hasNamedButton(name: string | RegExp): Promise<boolean> {
    return (await this.elementBy(role('button', { name })).count()) > 0
  }

  async go(link: 'Pages' | 'Comments' | 'Notes'): Promise<void> {
    await this.elementBy(role('link', { name: link })).click()
  }

  /** The inbox button, with the unread count. */
  get inboxButton(): InboxButtonHarness {
    return this.childHarness(harnessOf(InboxButtonHarness))
  }

  async hasInbox(): Promise<boolean> {
    return (await this.elementBy(testId('inbox-button')).count()) > 0
  }

  /** Opens the inbox, and gives its panel (in a popover, out of the bar). */
  async openInbox(): Promise<void> {
    await this.inboxButton.click()
  }
}
host(AppHeaderHarness, testId('app-header'))

/**
 * The sidebar of the workspace (`components/workspace-sidebar.gts`, the flag `kb.viewer-v2`). It
 * has each part of the bar, so it has the API of `AppHeaderHarness`, and the parts of a pane.
 */
export class WorkspaceSidebarHarness extends AppHeaderHarness {
  /** The count of open threads on the Comments link, or '' when it shows none. */
  async commentsCount(): Promise<string> {
    const count = this.elementBy(testId('comments-count'))
    return (await count.count()) ? clean(await count.text()) : ''
  }

  /** True when the sidebar is an icon rail. */
  async isCollapsed(): Promise<boolean> {
    return (await this.self.attribute('data-state')) === 'closed'
  }

  /** The `aria-expanded` of the collapse button. */
  async expanded(): Promise<string | null> {
    return this.elementBy(testId('sidebar-toggle')).attribute('aria-expanded')
  }

  async toggle(): Promise<void> {
    await this.elementBy(testId('sidebar-toggle')).click()
  }

  /** The name of the theme button, as `Use the dark theme`. */
  async themeLabel(): Promise<string | null> {
    return this.elementBy(testId('theme-toggle')).attribute('aria-label')
  }

  async toggleTheme(): Promise<void> {
    await this.elementBy(testId('theme-toggle')).click()
  }

  /** True when the sign-in shows (signed out). */
  async canSignIn(): Promise<boolean> {
    return (await this.elementBy(testId('sign-in')).count()) > 0
  }

  /** The name of the user at the bottom, or ''. */
  async user(): Promise<string> {
    const user = this.elementBy(testId('sidebar-user'))
    return (await user.count()) ? clean(await user.text()) : ''
  }

  /** The sync state of the live client, as `Saved`. */
  async sync(): Promise<string> {
    return clean(await this.elementBy(testId('sync')).text())
  }

  /** The count of the pages on the Pages link. */
  async pagesCount(): Promise<string> {
    return clean(await this.elementBy(testId('pages-count')).text())
  }

  /** True when the sync state of the live client shows. */
  async hasSync(): Promise<boolean> {
    return (await this.elementBy(testId('sync')).count()) > 0
  }

  /** The name at the top of the sidebar: the team of the livery, or `Lumberyard`. */
  async brandName(): Promise<string> {
    return clean(await this.elementBy(testId('brand-name')).text())
  }

  /** The mark of the team at the top of the sidebar, or ''. */
  async brandMark(): Promise<string> {
    const mark = this.elementBy(testId('brand-mark'))
    return (await mark.count()) ? clean(await mark.text()) : ''
  }

  /** The alt text of the logo of the team at the top of the sidebar, or null for no logo. */
  async brandLogo(): Promise<string | null> {
    const logo = this.elementBy(testId('brand-logo'))
    return (await logo.count()) ? logo.attribute('alt') : null
  }

  /** The line under the name: the team, or `Lumberyard` when the name is the team. */
  async brandTeam(): Promise<string> {
    return clean(await this.elementBy(testId('brand-team')).text())
  }

  /** True when the brand, which is the team menu, has exactly the accessible name `name`. */
  async hasBrandButton(name: string): Promise<boolean> {
    return (await this.elementBy(role('button', { name, exact: true })).count()) > 0
  }

  /** Presses a key on the brand, the first control of the sidebar. */
  async pressOnFirst(key: string): Promise<void> {
    await this.elementBy(testId('brand')).press(key)
  }

  /** Presses a key on the collapse button, as `Control+b`. */
  async press(key: string): Promise<void> {
    await this.elementBy(testId('sidebar-toggle')).press(key)
  }
}
host(WorkspaceSidebarHarness, testId('workspace-sidebar'))

/** The popover of the inbox: Dovetail's inbox panel in it. */
export class InboxPopoverHarness extends ComponentHarness {
  get inbox(): InboxHarness {
    return this.childHarness(harnessOf(InboxHarness))
  }
}
host(InboxPopoverHarness, testId('inbox'))

/** The view of a route whose feature is off, or that needs a user. */
export class FeatureOffHarness extends ComponentHarness {
  async title(): Promise<string> {
    return clean(await this.elementBy(testId('feature-off-title')).text())
  }

  /** `comments` or `notes`. */
  async feature(): Promise<string | null> {
    return this.self.attribute('data-test-feature')
  }
}
host(FeatureOffHarness, testId('feature-off'))

/** `/comments`: the filters over the grid of the threads. The grid has `GridHarness`. */
export class OpenCommentsHarness extends ComponentHarness {
  /** `active` (not resolved), `open`, `outdated`, `resolved` or `all`. */
  async filterState(state: string): Promise<void> {
    await this.elementBy(testId('comments-state')).selectOption(state)
  }

  async filterText(text: string): Promise<void> {
    await this.elementBy(testId('comments-query')).fill(text)
  }

  /** `3 threads`. */
  async total(): Promise<string> {
    return clean(await this.elementBy(testId('comments-count')).text())
  }

  async isEmpty(): Promise<boolean> {
    return (await this.elementBy(testId('comments-empty')).count()) > 0
  }

  /** The thread id of each row, in the order of the grid. */
  async threadIds(): Promise<(string | null)[]> {
    return this.elementBy(testId('comments-open')).map(link =>
      link.attribute('data-test-comments-open'),
    )
  }

  /** Opens the page of the thread of the row at `index`, with the link of the row. */
  async open(index: number): Promise<void> {
    await this.elementBy(testId('comments-open')).nth(index).click()
  }
}
host(OpenCommentsHarness, testId('open-comments'))

/**
 * The team button (`components/team-menu.gts`): the button of the bar, or the brand of the sidebar.
 * It opens the team list.
 */
export class TeamMenuHarness extends ComponentHarness {
  /** The name of the current team. */
  async name(): Promise<string> {
    const inBrand = this.elementBy(testId('brand-team'))
    const name = (await inBrand.count()) ? inBrand : this.elementBy(testId('team-name'))
    return clean(await name.text())
  }

  async open(): Promise<void> {
    await this.self.click()
  }
}
host(TeamMenuHarness, testId('team-menu'))

/** The open team menu: the teams of the user, and the link that adds a team. */
export class TeamListHarness extends ComponentHarness {
  /** Each team with the role of the user, as `Acme Labs Member`. */
  async teams(): Promise<string[]> {
    return (await this.elementBy(testId('team')).texts()).map(clean)
  }

  /** The slug of the current team. */
  async current(): Promise<string | null> {
    const items = this.elementBy(testId('team'))
    for (let i = 0; i < (await items.count()); i++) {
      const item = items.nth(i)
      if ((await item.attribute('aria-current')) === 'true') return item.attribute('data-test-team')
    }
    return null
  }

  /** Chooses the team whose name starts with `name`. */
  async choose(name: string): Promise<void> {
    await this.elementBy(role('menuitem', { name: new RegExp(`^${name}`) })).click()
  }

  /** True when the menu has the settings of the team livery (owners only). */
  async canChangeLivery(): Promise<boolean> {
    return (await this.elementBy(testId('team-livery')).count()) > 0
  }

  /** True when the menu has the Storage item (owners only, `lumberyard.storage-modes`). */
  async canChangeStorage(): Promise<boolean> {
    return (await this.elementBy(testId('team-storage')).count()) > 0
  }

  async openStorage(): Promise<void> {
    await this.elementBy(testId('team-storage')).click()
  }

  async openLivery(): Promise<void> {
    await this.elementBy(testId('team-livery')).click()
  }

  async canAddTeam(): Promise<boolean> {
    return (await this.elementBy(testId('team-install')).count()) > 0
  }

  async addTeam(): Promise<void> {
    await this.elementBy(testId('team-install')).click()
  }
}
host(TeamListHarness, testId('team-list'))

/** The shell of the workspace (`templates/application.gts`): its drawers below 768px wide. */
export class WorkspaceHarness extends ComponentHarness {
  /** True when the shell is less than 768px wide: the panes are drawers. */
  async isNarrow(): Promise<boolean> {
    return (await this.self.attribute('data-narrow')) !== null
  }

  /** The open drawer: `sidebar`, `inspector`, or null. */
  async drawer(): Promise<string | null> {
    return this.self.attribute('data-drawer')
  }

  /** Opens the search with the button of the bar of a phone. */
  async openSearch(): Promise<void> {
    await this.elementBy(testId('menu-search')).click()
  }

  /** What the bar of a phone says about the connection: `Offline`, or ''. */
  async barOffline(): Promise<string> {
    return clean(await this.elementBy(testId('offline')).text())
  }

  /** Opens the sidebar drawer with the menu button. */
  async openMenu(): Promise<void> {
    await this.elementBy(testId('menu')).click()
  }

  /** Pushes Esc on the menu button. */
  async escape(): Promise<void> {
    await this.press('Escape')
  }

  /** Pushes a key on the menu button, as `Control+.`. */
  async press(key: string): Promise<void> {
    await this.elementBy(testId('menu')).press(key)
  }

  /** Clicks the backdrop of a drawer. */
  async clickBackdrop(): Promise<void> {
    await this.elementBy(testId('backdrop')).click()
  }
}
host(WorkspaceHarness, testId('workspace'))
