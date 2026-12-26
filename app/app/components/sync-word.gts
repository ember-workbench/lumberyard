// The sync state of the app as one quiet word: `Saved`, or `Saving` while a change goes out. It speaks
// up only when the app is offline, with the count of the changes that wait.
import Component from '@glimmer/component'
import { service } from '@ember/service'
import type { DovetailService } from '@dovetail-ts/ember'

export default class SyncWord extends Component {
  @service declare dovetail: DovetailService

  get state(): 'saved' | 'saving' | 'offline' {
    if (this.dovetail.status === 'offline') return 'offline'
    return this.dovetail.queued ? 'saving' : 'saved'
  }

  get text(): string {
    const { queued } = this.dovetail
    if (this.state === 'offline') return queued ? `Offline, ${queued} to send` : 'Offline'
    return this.state === 'saving' ? 'Saving' : 'Saved'
  }

  <template>
    <span class='kb-side-sync' role='status' data-state={{this.state}} data-test-sync>
      {{this.text}}
    </span>
  </template>
}
