import Component from '@glimmer/component'
import { service } from '@ember/service'
import FeatureOff from 'kb/components/feature-off'
import OpenComments from 'kb/components/open-comments'
import type FlagsService from 'kb/services/flags'
import type SessionService from 'kb/services/session'

/** `/<org>/comments`: the threads of all the pages (the `kb.comments` flag). */
export default class CommentsTemplate extends Component {
  @service declare flags: FlagsService
  @service declare session: SessionService

  <template>
    <div class='kb-page kb-page--wide' data-test-route='comments'>
      <header class='kb-page-head'>
        <h1>Comments</h1>
        <p class='kb-muted'>The comment threads of all the pages. Open one to read it in its page.</p>
      </header>
      {{#if this.flags.comments}}
        {{#if this.session.canRead}}
          <OpenComments />
        {{else if this.session.signedIn}}
          <FeatureOff
            @title='Only for the team'
            @text='Only the people of this team can read the comments.'
            data-test-feature='comments'
          />
        {{else}}
          <FeatureOff
            @title='Sign in'
            @text='Sign in to read the comments.'
            data-test-feature='comments'
          />
        {{/if}}
      {{else}}
        <FeatureOff
          @title='Comments are off'
          @text='The comments of Lumberyard are off for you.'
          data-test-feature='comments'
        />
      {{/if}}
    </div>
  </template>
}
