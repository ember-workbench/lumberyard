// The collapse button of the sidebar, in its foot. In a drawer it is at the top, where it closes the
// drawer, and it takes the focus when the drawer opens.
import Component from '@glimmer/component'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { Button, Icon } from '@ember-joinery/ember'
import { PANEL_LEFT } from 'kb/lib/icons'
import { SHORTCUT } from 'kb/services/layout'
import type LayoutService from 'kb/services/layout'

export default class SidebarToggle extends Component {
  @service declare layout: LayoutService

  title = `Sidebar (${SHORTCUT.sidebar})`

  <template>
    <Button
      @variant='ghost'
      @size='icon'
      class='kb-side-toggle'
      aria-controls='kb-sidebar'
      aria-expanded={{if this.layout.sidebarShown 'true' 'false'}}
      aria-label='Sidebar'
      aria-keyshortcuts='Control+B Meta+B'
      title={{this.title}}
      data-test-sidebar-toggle
      data-drawer-focus='sidebar'
      {{on 'click' this.layout.toggleSidebar}}
    >
      <Icon @icon={{PANEL_LEFT}} @size={{16}} />
    </Button>
  </template>
}
