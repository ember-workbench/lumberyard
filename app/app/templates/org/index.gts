import { service } from '@ember/service'
import Component from '@glimmer/component'
import { Alert } from '@ember-joinery/ember'
import PageTree from 'kb/components/page-tree'
import PageSearch from 'kb/components/page-search'
import RecentChanges from 'kb/components/recent-changes'
import FeatureOff from 'kb/components/feature-off'
import { currentOrg } from 'kb/lib/org'
import type KbService from 'kb/services/kb'
import type SessionService from 'kb/services/session'
import type FlagsService from 'kb/services/flags'

/** `/<org>`: the pages of the team. */
export default class OrgIndexTemplate extends Component {
  @service declare kb: KbService
  @service declare session: SessionService
  @service declare flags: FlagsService

  get org(): string {
    return currentOrg()
  }

  <template>
    <div class='kb-page kb-home' data-test-home>
      {{#if this.kb.missing}}
        <FeatureOff
          @title='No such team'
          @text={{if
            this.session.signedIn
            'Lumberyard has no team with this name, or you are not in it.'
            'Lumberyard has no public team with this name. Sign in to see the teams that you are in.'
          }}
          data-test-team-missing={{this.org}}
        />
      {{else}}
        <header class='kb-page-head'>
          <h1>{{this.kb.name}}</h1>
          <p class='kb-muted'>
            The PRDs, the ADRs and the other pages of each Workbench project.
            {{#if this.kb.index.changed}}Changed {{this.kb.index.changed}}.{{/if}}
          </p>
        </header>
        {{#if this.kb.error}}
          <Alert @variant='destructive' data-test-index-error as |a|>
            <a.Title>The index did not load</a.Title>
            <a.Description>{{this.kb.error}}</a.Description>
          </Alert>
        {{else}}
          <PageSearch />
          {{#if this.flags.viewerV2}}
            {{! The tree is in the sidebar of the workspace (FR-8). }}
            <RecentChanges />
          {{else}}
            <PageTree />
          {{/if}}
        {{/if}}
      {{/if}}
    </div>
  </template>
}
