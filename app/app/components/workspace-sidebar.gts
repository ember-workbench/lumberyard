// The sidebar of the workspace. It has each part of the bar
// (`AppHeader`): the brand, the team, the search, the links, the inbox, the user with the sync
// state, the sign-in. It adds the page tree and the theme button. The collapse button
// and Cmd+B (Ctrl+B) make it an icon rail; `LayoutService` keeps the state. With the flag
// `kb.team-livery`, the brand is the logo or the mark of the team, and its name.
import Component from '@glimmer/component'
import type Owner from '@ember/owner'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { LinkTo } from '@ember/routing'
import { Flag } from '@benchdog-ts/ember'
import { Button, Icon } from '@ember-joinery/ember'
import type { IconNode } from '@ember-joinery/ember/components/icon'
import { ConnectionBadge, DeadLetters, SyncStatus } from '@dovetail-ts/ember'
import type { DovetailService } from '@dovetail-ts/ember'
import type CommentsService from 'kb/services/comments'
import type FlagsService from 'kb/services/flags'
import type LayoutService from 'kb/services/layout'
import type LiveryService from 'kb/services/livery'
import { SHORTCUT } from 'kb/services/layout'
import type SessionService from 'kb/services/session'
import { COMMENTS, MOON, NOTES, PAGES, PANEL_LEFT, SUN } from 'kb/lib/icons'
import { currentOrg } from 'kb/lib/org'
import { kbRoom } from 'kb/lib/records'
import config from 'kb/config/environment'
import Palette from './palette.gts'
import InboxMenu from './inbox-menu.gts'
import UserMenu from './user-menu.gts'
import SignIn from './sign-in.gts'
import TeamMenu from './team-menu.gts'
import PageTree from './page-tree.gts'
import type RouterService from '@ember/routing/router-service'

// Under the root URL of the build: the demo of the site is at /lumberyard/demo/.
const LOGO = `${config.rootURL}logo.svg`

export default class WorkspaceSidebar extends Component {
  @service declare comments: CommentsService
  @service declare dovetail: DovetailService
  @service declare flags: FlagsService
  @service declare layout: LayoutService
  @service declare livery: LiveryService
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

  toggleTitle = `Sidebar (${SHORTCUT.sidebar})`

  get themeIcon(): IconNode {
    return this.layout.theme === 'dark' ? SUN : MOON
  }

  get themeLabel(): string {
    return `Use the ${this.layout.theme === 'dark' ? 'light' : 'dark'} theme`
  }

  <template>
    <div
      class='kb-side'
      data-state={{if this.expanded 'open' 'closed'}}
      role={{if this.isDrawer 'dialog'}}
      aria-modal={{if this.isDrawer 'true'}}
      aria-label={{if this.isDrawer 'Team'}}
      data-test-workspace-sidebar
      {{on 'click' this.closeOnLink}}
    >
      <div class='kb-side-top'>
        <LinkTo @route='org.index' @model={{this.org}} class='kb-side-brand' data-test-brand>
          {{! The team livery: the name and the mark are text only (the security review). }}
          {{#if this.livery.team}}
            {{#if this.livery.logo}}
              <img
                src={{this.livery.logo}}
                alt=''
                width='24'
                height='24'
                class='kb-side-logo'
                data-test-brand-logo
              />
            {{else}}
              <span class='kb-side-mark' aria-hidden='true' data-test-brand-mark>
                {{this.livery.team.mark}}
              </span>
            {{/if}}
            <span class='kb-side-label' data-test-brand-name>{{this.livery.team.name}}</span>
          {{else}}
            <img src={{LOGO}} alt='' width='24' height='24' />
            <span class='kb-side-label' data-test-brand-name>Lumberyard</span>
          {{/if}}
        </LinkTo>
        <Button
          @variant='ghost'
          @size='icon'
          class='kb-side-toggle'
          aria-controls='kb-sidebar'
          aria-expanded={{if this.layout.sidebarShown 'true' 'false'}}
          aria-label='Sidebar'
          aria-keyshortcuts='Control+B Meta+B'
          title={{this.toggleTitle}}
          data-test-sidebar-toggle
          data-drawer-focus='sidebar'
          {{on 'click' this.layout.toggleSidebar}}
        >
          <Icon @icon={{PANEL_LEFT}} @size={{16}} />
        </Button>
      </div>
      {{#if this.session.signedIn}}
        <div class='kb-side-team'><TeamMenu /></div>
      {{/if}}
      <div class='kb-side-search'><Palette @workspace={{true}} /></div>
      <ul class='kb-side-nav'>
        <li>
          <LinkTo @route='org.index' @model={{this.org}} class='kb-side-item' data-test-nav='pages'>
            <Icon @icon={{PAGES}} @size={{16}} />
            <span class='kb-side-label'>Pages</span>
          </LinkTo>
        </li>
        <Flag @key='kb.comments'>
          <li>
            <LinkTo
              @route='comments'
              @model={{this.org}}
              class='kb-side-item'
              data-test-nav='comments'
            >
              <Icon @icon={{COMMENTS}} @size={{16}} />
              <span class='kb-side-label'>Comments</span>
              {{#if this.openThreads}}
                <span class='kb-side-count' data-test-comments-count>{{this.openThreads}}<span
                    class='kb-visually-hidden'
                  > open</span></span>
              {{/if}}
            </LinkTo>
          </li>
        </Flag>
        <Flag @key='kb.editing'>
          <li>
            <LinkTo @route='notes' @model={{this.org}} class='kb-side-item' data-test-nav='notes'>
              <Icon @icon={{NOTES}} @size={{16}} />
              <span class='kb-side-label'>Notes</span>
            </LinkTo>
          </li>
        </Flag>
        {{#if this.session.inbox}}
          <li class='kb-side-inbox'><InboxMenu @inbox={{this.session.inbox}} /></li>
        {{/if}}
      </ul>
      <div class='kb-side-body'>
        <PageTree @sidebar={{true}} @activeId={{this.activeId}} />
      </div>
      {{#if this.dovetail.deadLetters.length}}
        <div class='kb-dead-letters'>
          <DeadLetters />
        </div>
      {{/if}}
      <div class='kb-side-foot'>
        {{#if this.session.signedIn}}
          <UserMenu @workspace={{true}} />
          <div class='kb-side-who'>
            <span class='kb-side-name' data-test-sidebar-user>{{this.session.user.name}}</span>
            <div class='kb-sync' data-test-sync>
              <ConnectionBadge />
              <SyncStatus />
            </div>
          </div>
        {{else if this.session.signedOut}}
          <SignIn />
        {{/if}}
        <Button
          @variant='ghost'
          @size='icon'
          class='kb-side-theme'
          aria-label={{this.themeLabel}}
          title={{this.themeLabel}}
          data-test-theme-toggle
          {{on 'click' this.layout.toggleTheme}}
        >
          <Icon @icon={{this.themeIcon}} @size={{16}} />
        </Button>
      </div>
    </div>
  </template>
}
