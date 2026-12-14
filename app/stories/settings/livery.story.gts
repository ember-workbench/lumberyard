// The settings of the team livery (the flag `kb.team-livery`), as an owner of Acme Labs sees
// them: the form, the contrast check, the logo upload, "Use the repo livery" and the preview.
import type Owner from '@ember/owner'
import type { StorySetup } from '@jig-ts/ember'
import Component from '@glimmer/component'
import { service } from '@ember/service'
import LiverySettings from 'kb/components/livery-settings'
import type LiveryService from 'kb/services/livery'
import { ACME_LIVERY } from '../../fake/fixtures.ts'
import { liveSetup, workspaceSetup } from '../support.gts'

/** Loads the livery of the team, as the `org` route does. */
const loadLivery: StorySetup = async ({ owner }) => {
  await ((owner as Owner).lookup('service:livery') as LiveryService).load()
}

export const story = {
  name: 'Settings/Team livery',
  parameters: { order: 10 },
  setup: [
    ...liveSetup(undefined, {
      flags: { 'kb.team-livery': true },
      owners: ['ana'],
      livery: ACME_LIVERY,
      repoLivery: {
        repo: 'acme/handbook',
        name: 'Acme Labs',
        accent: '#2f5bd3',
        accentDark: '#8fb0ff',
      },
    }),
    workspaceSetup,
    loadLivery,
  ],
}

/** The settings with the livery that the setup loaded. */
class Settings extends Component {
  @service declare livery: LiveryService

  <template>
    {{#if this.livery.livery}}
      <LiverySettings @livery={{this.livery.livery}} />
    {{/if}}
  </template>
}

export const template = <template><Settings /></template>
