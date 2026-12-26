// The brand of the sidebar and of the bar of a phone: the logo or the mark of the team and its name
// with a team livery, else Lumberyard. With `@team`, the name of the team is under it.
import Component from '@glimmer/component'
import { service } from '@ember/service'
import type LiveryService from 'kb/services/livery'
import config from 'kb/config/environment'

// Under the root URL of the build: the demo of the site is at /lumberyard/demo/.
const LOGO = `${config.rootURL}logo.svg`

const PRODUCT = 'Lumberyard'

export default class SidebarBrand extends Component<{ Args: { team?: string } }> {
  @service declare livery: LiveryService

  get name(): string {
    return this.livery.team?.name ?? PRODUCT
  }

  /** The second line. A livery with the name of its team has the name of the app there. */
  get under(): string | undefined {
    return this.args.team === this.name ? PRODUCT : this.args.team
  }

  <template>
    {{! The team livery: the name and the mark are text only (the security review). }}
    {{#if this.livery.logo}}
      <img
        src={{this.livery.logo}}
        alt=''
        width='26'
        height='26'
        class='kb-side-logo'
        data-test-brand-logo
      />
    {{else if this.livery.team}}
      <span class='kb-side-mark' aria-hidden='true' data-test-brand-mark>
        {{this.livery.team.mark}}
      </span>
    {{else}}
      <img src={{LOGO}} alt='' width='26' height='26' class='kb-side-logo' />
    {{/if}}
    <span class='kb-side-label kb-side-names'>
      <span class='kb-side-product' data-test-brand-name>{{this.name}}</span>
      {{#if @team}}
        <span class='kb-side-under' data-test-brand-team>{{this.under}}</span>
      {{/if}}
    </span>
  </template>
}
