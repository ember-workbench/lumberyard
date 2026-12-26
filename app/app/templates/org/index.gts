import { service } from '@ember/service'
import Component from '@glimmer/component'
import { Alert } from '@ember-joinery/ember'
import PagesHome from 'kb/components/pages-home'
import FeatureOff from 'kb/components/feature-off'
import { currentOrg } from 'kb/lib/org'
import type KbService from 'kb/services/kb'
import type SessionService from 'kb/services/session'

/** `/<org>`: the pages of the team. */
export default class OrgIndexTemplate extends Component {
  @service declare kb: KbService
  @service declare session: SessionService

  get org(): string {
    return currentOrg()
  }

  <template>
    {{#if this.kb.missing}}
      <div class='kb-page' data-test-home>
        <FeatureOff
          @title='No such team'
          @text={{if
            this.session.signedIn
            'Lumberyard has no team with this name, or you are not in it.'
            'Lumberyard has no public team with this name. Sign in to see the teams that you are in.'
          }}
          data-test-team-missing={{this.org}}
        />
      </div>
    {{else if this.kb.error}}
      <div class='kb-page' data-test-home>
        <header class='kb-page-head'><h1>{{this.kb.name}}</h1></header>
        <Alert @variant='destructive' data-test-index-error as |a|>
          <a.Title>The index did not load</a.Title>
          <a.Description>{{this.kb.error}}</a.Description>
        </Alert>
      </div>
    {{else}}
      <div class='kb-home' data-test-home>
        <PagesHome />
      </div>
    {{/if}}
  </template>
}
