// The team of the page, and a menu with the teams of the user and the link that adds a team (the
// install of the Lumberyard GitHub App). A change of team loads the app again: one load shows one
// team.
import Component from '@glimmer/component'
import { tracked } from '@glimmer/tracking'
import { service } from '@ember/service'
import { fn } from '@ember/helper'
import type RouterService from '@ember/routing/router-service'
import { Button, DropdownMenu } from '@ember-joinery/ember'
import { currentOrg } from 'kb/lib/org'
import type ApiService from 'kb/services/api'
import type FlagsService from 'kb/services/flags'
import type KbService from 'kb/services/kb'
import type SessionService from 'kb/services/session'
import StorageDialog from './storage-dialog.gts'

const ROLE: Record<string, string> = { owner: 'Owner', editor: 'Editor', member: 'Member' }

export interface TeamMenuSignature {
  Element: HTMLButtonElement | HTMLAnchorElement
  /** The content of the button, with the name of the team. The default is the name. */
  Blocks: { default: [team: string] }
}

export default class TeamMenu extends Component<TeamMenuSignature> {
  @service declare api: ApiService
  @service declare flags: FlagsService
  @service declare router: RouterService
  @service declare kb: KbService
  @service declare session: SessionService

  get org(): string {
    return currentOrg()
  }

  /** The name of the current team: its name in the list of the user, or its slug. */
  get name(): string {
    return this.session.team?.name ?? this.org
  }

  isCurrent = (org: string): boolean => org === this.org

  roleOf = (role: string | null): string => (role ? (ROLE[role] ?? role) : 'Reader')

  open = (org: string): void => {
    if (org !== this.org) this.api.reload(`/${encodeURIComponent(org)}`)
  }

  /** The settings of the team livery: for owners, with the flag `kb.team-livery`. */
  get canChangeLivery(): boolean {
    return this.flags.teamLivery && this.session.isOwner
  }

  /** The Storage dialog: for owners, with the flag `lumberyard.storage-modes` (ADR-0008). */
  get canChangeStorage(): boolean {
    return this.flags.storageModes && this.session.isOwner
  }

  @tracked storageOpen = false

  openStorage = (): void => {
    this.storageOpen = true
  }

  setStorageOpen = (open: boolean): void => {
    this.storageOpen = open
  }

  openLivery = (): void => {
    this.router.transitionTo('settings.livery', this.org)
  }

  install = (): void => {
    if (this.session.installUrl) this.api.reload(this.session.installUrl)
  }

  <template>
    <DropdownMenu @name='team' as |m|>
      <Button
        @variant='ghost'
        @size='sm'
        class={{if (has-block) 'kb-side-brand' 'kb-team'}}
        data-test-team-menu
        {{m.trigger}}
        ...attributes
      >
        {{#if (has-block)}}
          {{yield this.name}}
        {{else}}
          <span data-test-team-name>{{this.name}}</span>
          <span aria-hidden='true'>▾</span>
        {{/if}}
      </Button>
      <m.Content class='kb-team-list' data-test-team-list>
        <m.Label>Your teams</m.Label>
        {{#each this.session.teams as |team|}}
          <m.Item
            @onSelect={{fn this.open team.org}}
            class='kb-team-item'
            aria-current={{if (this.isCurrent team.org) 'true'}}
            data-test-team={{team.org}}
          >
            {{team.name}}
            <span class='kb-muted' data-test-team-role>{{this.roleOf team.role}}</span>
          </m.Item>
        {{/each}}
        {{#if this.canChangeLivery}}
          <m.Separator />
          <m.Item @onSelect={{this.openLivery}} data-test-team-livery>Team livery</m.Item>
        {{/if}}
        {{#if this.canChangeStorage}}
          {{#unless this.canChangeLivery}}<m.Separator />{{/unless}}
          <m.Item @onSelect={{this.openStorage}} data-test-team-storage>Storage</m.Item>
        {{/if}}
        {{#if this.session.installUrl}}
          <m.Separator />
          <m.Item @onSelect={{this.install}} data-test-team-install>Add a team…</m.Item>
        {{/if}}
      </m.Content>
    </DropdownMenu>
    {{#if this.storageOpen}}
      <StorageDialog @onOpenChange={{this.setStorageOpen}} />
    {{/if}}
  </template>
}
