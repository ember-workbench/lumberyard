// Benchdog Observe in the app (kb/lib/observe): the application route starts RUM once. Each
// route change is a page view. With no endpoint in the host, this does nothing.
import Service, { service } from '@ember/service'
import type RouterService from '@ember/routing/router-service'
import type Transition from '@ember/routing/transition'
import type { Rum } from '@benchdog-ts/rum'
import type { LumberyardHost } from 'kb/lib/host'
import { startRum } from 'kb/lib/observe'

export default class ObserveService extends Service {
  @service('lumberyard-host') declare host: LumberyardHost
  @service declare router: RouterService

  /** The RUM core, or null when RUM is off. */
  rum: Rum | null = null
  #started = false
  #endRoute: (() => void) | null = null

  /** Starts RUM, once. */
  start(): void {
    if (this.#started) return
    this.#started = true
    this.rum = this.host.observe ? startRum(this.host.observe) : null
    const rum = this.rum
    if (!rum) return
    // The route spans have the route names. The page view records have the path (`url.path`,
    // no query string): it has the slug of the team and the id of the page, not a secret.
    this.router.on('routeWillChange', (transition: Transition) => {
      if (!transition.to) return
      this.#endRoute?.()
      this.#endRoute = rum.route(transition.to.name, transition.from?.name)
    })
    this.router.on('routeDidChange', () => {
      this.#endRoute?.()
      this.#endRoute = null
    })
  }

  willDestroy(): void {
    super.willDestroy()
    this.rum?.stop()
  }
}

declare module '@ember/service' {
  interface Registry {
    observe: ObserveService
  }
}
