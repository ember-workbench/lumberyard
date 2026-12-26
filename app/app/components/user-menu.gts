// The signed-in user: the avatar, and a menu with the login and Sign out.
import Component from '@glimmer/component'
import { service } from '@ember/service'
import { Avatar, Button, DropdownMenu } from '@ember-joinery/ember'
import { initialsOf } from 'kb/lib/text'
import type SessionService from 'kb/services/session'

export default class UserMenu extends Component {
  @service declare session: SessionService

  get initials(): string {
    return initialsOf(this.session.user?.name || this.session.user?.login || '?')
  }

  get label(): string {
    return `Account of ${this.session.user?.name ?? ''}`
  }

  signOut = () => void this.session.signOut()

  <template>
    <DropdownMenu @name='user' as |m|>
      <Button @variant='ghost' @size='icon' class='kb-user' data-test-user-menu {{m.trigger}}>
        <Avatar @size='sm' @src={{this.session.user.avatarUrl}} as |a|>
          <a.Image alt='' />
          <a.Fallback>{{this.initials}}</a.Fallback>
        </Avatar>
        {{! The name comes from the content: the initials when they show, then this text. }}
        <span class='kb-visually-hidden'>{{this.label}}</span>
      </Button>
      <m.Content>
        <m.Label data-test-user-name>{{this.session.user.name}}
          <span class='kb-muted'>@{{this.session.user.login}}</span></m.Label>
        <m.Separator />
        <m.Item @onSelect={{this.signOut}} data-test-sign-out>Sign out</m.Item>
      </m.Content>
    </DropdownMenu>
  </template>
}
