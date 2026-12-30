import Component from '@glimmer/component'
import { service } from '@ember/service'
import FeatureOff from 'kb/components/feature-off'
import type FlagsService from 'kb/services/flags'
import type SessionService from 'kb/services/session'

/** `/<org>/files` and its routes: the files (`KB_DRIVE`), for the people of the team. */
export default class FilesTemplate extends Component {
  @service declare flags: FlagsService
  @service declare session: SessionService

  /** Why the files do not show, or null. A user with public comments has no role, so no files. */
  get closed(): { title: string; text: string } | null {
    if (!this.flags.files)
      return { title: 'Files are off', text: 'This Lumberyard server keeps no files.' }
    if (!this.session.signedIn)
      return { title: 'Sign in', text: 'Sign in to read and write the files.' }
    if (!this.session.role)
      return {
        title: 'Only for the team',
        text: 'Only the people of this team can read the files.',
      }
    return null
  }

  <template>
    {{#if this.closed}}
      <div class='kb-page' data-test-route='files'>
        <FeatureOff
          @title={{this.closed.title}}
          @text={{this.closed.text}}
          data-test-feature='files'
        />
      </div>
    {{else}}
      {{outlet}}
    {{/if}}
  </template>
}
