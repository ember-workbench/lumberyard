// The foot of the sidebar: the user with the sync state, or the sign-in, and the theme button.
import Component from '@glimmer/component'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { Button, Icon } from '@ember-joinery/ember'
import type { IconNode } from '@ember-joinery/ember/components/icon'
import { ConnectionBadge, SyncStatus } from '@dovetail-ts/ember'
import type LayoutService from 'kb/services/layout'
import type SessionService from 'kb/services/session'
import { MOON, SUN } from 'kb/lib/icons'
import UserMenu from './user-menu.gts'
import SignIn from './sign-in.gts'

export default class SidebarFoot extends Component {
  @service declare layout: LayoutService
  @service declare session: SessionService

  get themeIcon(): IconNode {
    return this.layout.theme === 'dark' ? SUN : MOON
  }

  get themeLabel(): string {
    return `Use the ${this.layout.theme === 'dark' ? 'light' : 'dark'} theme`
  }

  <template>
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
  </template>
}
