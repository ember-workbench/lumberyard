// The foot of the sidebar: the user with the sync state, or the sign-in, the collapse button and
// the theme button. The sync state is one quiet word, `Saved`; it speaks up when the app is offline.
import Component from '@glimmer/component'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { Button, Icon } from '@ember-joinery/ember'
import type { IconNode } from '@ember-joinery/ember/components/icon'
import type LayoutService from 'kb/services/layout'
import type SessionService from 'kb/services/session'
import { MOON, SUN } from 'kb/lib/icons'
import OfflineWord from './offline-word.gts'
import SidebarToggle from './sidebar-toggle.gts'
import SignIn from './sign-in.gts'
import SyncWord from './sync-word.gts'
import UserMenu from './user-menu.gts'

export interface SidebarFootSignature {
  /** False for the icon rail, which has no room for the sync state. */
  Args: { expanded: boolean }
}

export default class SidebarFoot extends Component<SidebarFootSignature> {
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
          <SyncWord />
        </div>
        {{#unless @expanded}}<OfflineWord />{{/unless}}
      {{else if this.session.signedOut}}
        <SignIn />
      {{/if}}
      {{#unless this.layout.narrow}}<SidebarToggle />{{/unless}}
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
