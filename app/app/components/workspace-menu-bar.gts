import Component from '@glimmer/component'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { Button, Icon } from '@ember-joinery/ember'
import { PANEL_LEFT } from 'kb/lib/icons'
import { SHORTCUT } from 'kb/services/layout'
import type LayoutService from 'kb/services/layout'

/** The bar with the button that opens the sidebar as a drawer. CSS shows it in a narrow app. */
export default class WorkspaceMenuBar extends Component {
  @service declare layout: LayoutService

  title = `Sidebar (${SHORTCUT.sidebar})`

  <template>
    <div class='kb-menu-bar'>
      <Button
        @variant='ghost'
        @size='icon'
        class='kb-menu'
        aria-controls='kb-sidebar'
        aria-expanded={{if this.layout.sidebarShown 'true' 'false'}}
        aria-label='Sidebar'
        aria-keyshortcuts='Control+B Meta+B'
        title={{this.title}}
        data-test-menu
        {{on 'click' this.layout.toggleSidebar}}
      >
        <Icon @icon={{PANEL_LEFT}} @size={{16}} />
      </Button>
    </div>
  </template>
}
