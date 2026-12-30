import Component from '@glimmer/component'
import { service } from '@ember/service'
import FeatureOff from 'kb/components/feature-off'
import LiverySettings from 'kb/components/livery-settings'
import type FlagsService from 'kb/services/flags'
import type LiveryService from 'kb/services/livery'
import type SessionService from 'kb/services/session'

/** `/<org>/settings/livery`: the team livery (the `kb.team-livery` flag). Owners only (FR-12). */
export default class SettingsLiveryTemplate extends Component {
  @service declare flags: FlagsService
  @service declare livery: LiveryService
  @service declare session: SessionService

  <template>
    <div class='kb-page kb-page--wide' data-test-route='settings-livery'>
      <header class='kb-page-head'>
        <h1>Team livery</h1>
        <p class='kb-muted'>The look of Lumberyard and of the pages that it shows, for each member
          of this team.</p>
      </header>
      {{#if this.flags.teamLivery}}
        {{#if this.session.isOwner}}
          {{#if this.livery.livery}}
            <LiverySettings @livery={{this.livery.livery}} />
          {{else}}
            <FeatureOff
              @title='The livery did not load'
              @text='Load the page again. The form shows when the livery of the team loads.'
              data-test-feature='livery'
            />
          {{/if}}
        {{else}}
          <FeatureOff
            @title='Only owners'
            @text='Only an owner of this team can change its livery.'
            data-test-feature='livery'
          />
        {{/if}}
      {{else}}
        <FeatureOff
          @title='The team livery is off'
          @text='The team livery of Lumberyard is off for you.'
          data-test-feature='livery'
        />
      {{/if}}
    </div>
  </template>
}
