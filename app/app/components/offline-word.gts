// `Offline`, only while the app is offline: for the places that do not show the sync state (the bar
// of a phone, and the icon rail).
import Component from '@glimmer/component'
import { service } from '@ember/service'
import type { DovetailService } from '@dovetail-ts/ember'

export default class OfflineWord extends Component<{ Element: HTMLSpanElement }> {
  @service declare dovetail: DovetailService

  get offline(): boolean {
    return this.dovetail.status === 'offline'
  }

  <template>
    <span role='status' data-test-offline ...attributes>
      {{#if this.offline}}<span class='kb-offline'>Offline</span>{{/if}}
    </span>
  </template>
}
