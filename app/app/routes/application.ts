import Route from '@ember/routing/route'
import { service } from '@ember/service'
import type ObserveService from 'kb/services/observe'
import type SessionService from 'kb/services/session'

/**
 * Starts Benchdog Observe (with an endpoint in the config), and loads the user (and starts the
 * live client) before each route. The `org` route loads a team.
 */
export default class ApplicationRoute extends Route {
  @service declare observe: ObserveService
  @service declare session: SessionService

  async beforeModel(): Promise<void> {
    this.observe.start()
    await this.session.load()
  }
}
