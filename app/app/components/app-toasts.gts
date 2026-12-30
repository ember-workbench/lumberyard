// The toasts of the app: the Joinery Toaster, and Dovetail's bridge, which shows each new
// notification and each sync event (offline, back online, a refused write) as a toast.
import Component from '@glimmer/component'
import { service } from '@ember/service'
import { Toaster } from '@ember-joinery/ember'
import { ToastBridge } from '@dovetail-ts/notifications'
import type { DovetailService } from '@dovetail-ts/ember'
import type LayoutService from 'kb/services/layout'
import type SessionService from 'kb/services/session'

export default class AppToasts extends Component {
  @service declare layout: LayoutService
  @service declare session: SessionService
  @service declare dovetail: DovetailService

  <template>
    <Toaster @position='bottom-right' @theme={{this.layout.theme}} />
    {{#if this.session.inbox}}
      <ToastBridge @inbox={{this.session.inbox}} @client={{this.dovetail.sync}} />
    {{/if}}
  </template>
}
