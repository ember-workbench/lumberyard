import Component from '@glimmer/component'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { LinkTo } from '@ember/routing'
import { Button, Icon } from '@ember-joinery/ember'
import { MENU, SEARCH } from 'kb/lib/icons'
import { currentOrg } from 'kb/lib/org'
import type LayoutService from 'kb/services/layout'
import type SessionService from 'kb/services/session'
import OfflineWord from './offline-word.gts'
import SidebarBrand from './sidebar-brand.gts'

/**
 * The bar of a phone: the name, the search, and the menu, which opens the sidebar as a drawer. CSS
 * shows it in a narrow app. The sync state is in the drawer, so the bar says when the app is offline.
 */
export default class WorkspaceMenuBar extends Component {
  @service declare layout: LayoutService
  @service declare session: SessionService

  <template>
    <div class='kb-menu-bar' data-test-menu-bar>
      <LinkTo @route='org.index' @model={{(currentOrg)}} class='kb-menu-brand'>
        <SidebarBrand />
      </LinkTo>
      {{#if this.session.signedIn}}<OfflineWord />{{/if}}
      <Button
        @variant='ghost'
        @size='icon'
        aria-label='Search'
        data-test-menu-search
        {{on 'click' this.layout.search}}
      >
        <Icon @icon={{SEARCH}} @size={{20}} />
      </Button>
      <Button
        @variant='ghost'
        @size='icon'
        aria-controls='kb-sidebar'
        aria-expanded={{if this.layout.sidebarShown 'true' 'false'}}
        aria-label='Menu'
        data-test-menu
        {{on 'click' this.layout.toggleSidebar}}
      >
        <Icon @icon={{MENU}} @size={{20}} />
      </Button>
    </div>
  </template>
}
