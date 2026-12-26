// The sidebar of the workspace (the flag `kb.viewer-v2`). It has each part of the bar
// (`AppHeader`): the brand, which is the team menu, the search, the links, the inbox, the user with
// the sync state, the sign-in. It adds the page tree and the theme button. The collapse button
// and Cmd+B (Ctrl+B) make it an icon rail; `LayoutService` keeps the state. With the flag
// `kb.team-livery`, the brand is the logo or the mark of the team, and its name.
import Component from '@glimmer/component'
import type Owner from '@ember/owner'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { LinkTo } from '@ember/routing'
import { Icon } from '@ember-joinery/ember'
import { DeadLetters } from '@dovetail-ts/ember'
import type { DovetailService } from '@dovetail-ts/ember'
import type CommentsService from 'kb/services/comments'
import type FlagsService from 'kb/services/flags'
import type KbService from 'kb/services/kb'
import type LayoutService from 'kb/services/layout'
import type SessionService from 'kb/services/session'
import { CHEVRON } from 'kb/lib/icons'
import { currentOrg } from 'kb/lib/org'
import { kbRoom } from 'kb/lib/records'
import SearchButton from './search-button.gts'
import SidebarBrand from './sidebar-brand.gts'
import SidebarFoot from './sidebar-foot.gts'
import SidebarNav from './sidebar-nav.gts'
import SidebarToggle from './sidebar-toggle.gts'
import TeamMenu from './team-menu.gts'
import PageTree from './page-tree.gts'
import type RouterService from '@ember/routing/router-service'

export default class WorkspaceSidebar extends Component {
  @service declare comments: CommentsService
  @service declare dovetail: DovetailService
  @service declare flags: FlagsService
  @service declare kb: KbService
  @service declare layout: LayoutService
  @service declare router: RouterService
  @service declare session: SessionService

  constructor(owner: Owner, args: object) {
    super(owner, args)
    // The count of the Comments link: the open threads, live through the `kb` room.
    if (this.session.canRead && this.flags.comments) {
      this.dovetail.subscribe(this, kbRoom())
      void this.comments.loadOpen()
    }
  }

  /** The count of the open threads, or 0 when the reader cannot read the comments. */
  get openThreads(): number {
    return this.session.canRead && this.flags.comments ? this.comments.openCount : 0
  }

  /** The id of the page of the `page` route, for the tree. */
  get activeId(): string | null {
    const route = this.router.currentRoute
    const id = route?.name === 'page' ? route.params?.['page_id'] : null
    return typeof id === 'string' ? id : null
  }

  /** The current team: the links go to its routes. */
  get org(): string {
    return currentOrg()
  }

  /** The full sidebar, not the icon rail. A drawer is always full. */
  get expanded(): boolean {
    return this.layout.narrow || this.layout.sidebarOpen
  }

  /** The open drawer is a modal dialog: LayoutService makes the rest of the app inert. */
  get isDrawer(): boolean {
    return this.layout.drawer === 'sidebar'
  }

  /** A link of the drawer closes it: the page that it opens is under the drawer. */
  closeOnLink = (event: MouseEvent): void => {
    if (event.target instanceof Element && event.target.closest('a')) this.layout.closeDrawer()
  }

  /** The role and the name of the dialog, while the sidebar is the open drawer. */
  get dialog(): { role: 'dialog'; modal: 'true'; label: string } | undefined {
    return this.isDrawer ? { role: 'dialog', modal: 'true', label: 'Team' } : undefined
  }

  <template>
    <div
      class='kb-side'
      data-state={{if this.expanded 'open' 'closed'}}
      role={{this.dialog.role}}
      aria-modal={{this.dialog.modal}}
      aria-label={{this.dialog.label}}
      data-test-workspace-sidebar
      {{on 'click' this.closeOnLink}}
    >
      <div class='kb-side-top'>
        {{#if this.session.signedIn}}
          <TeamMenu data-test-brand as |team|>
            <SidebarBrand @team={{team}} />
            <Icon @icon={{CHEVRON}} @size={{16}} class='kb-side-chevron' />
          </TeamMenu>
        {{else}}
          <LinkTo @route='org.index' @model={{this.org}} class='kb-side-brand' data-test-brand>
            <SidebarBrand @team={{this.kb.name}} />
          </LinkTo>
        {{/if}}
        {{#if this.layout.narrow}}<SidebarToggle />{{/if}}
      </div>
      <SearchButton />
      <SidebarNav
        @org={{this.org}}
        @pages={{this.kb.pages.length}}
        @openThreads={{this.openThreads}}
      />
      <div class='kb-side-body'>
        <PageTree @sidebar={{true}} @activeId={{this.activeId}} />
      </div>
      {{#if this.dovetail.deadLetters.length}}
        <div class='kb-dead-letters'>
          <DeadLetters />
        </div>
      {{/if}}
      <SidebarFoot @expanded={{this.expanded}} />
    </div>
  </template>
}
