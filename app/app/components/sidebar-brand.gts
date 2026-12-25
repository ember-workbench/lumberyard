// The brand of the sidebar, in its link: the logo or the mark of the team and its name with a team
// livery, else Lumberyard.
import Component from '@glimmer/component'
import { service } from '@ember/service'
import type LiveryService from 'kb/services/livery'
import config from 'kb/config/environment'

// Under the root URL of the build: the demo of the site is at /lumberyard/demo/.
const LOGO = `${config.rootURL}logo.svg`

export default class SidebarBrand extends Component {
  @service declare livery: LiveryService

  <template>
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
  </template>
}
