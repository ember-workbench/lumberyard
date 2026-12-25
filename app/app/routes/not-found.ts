import Route from '@ember/routing/route'
import { service } from '@ember/service'
import { setOrg } from 'kb/lib/org'
import type FlagsService from 'kb/services/flags'
import type SessionService from 'kb/services/session'

/**
 * A URL that no route has. No team is loaded here, so each flag is off, and the links of the bar
 * go to the configured team.
 */
export default class NotFoundRoute extends Route {
  @service declare flags: FlagsService
  @service declare session: SessionService

  beforeModel(): void {
    setOrg(this.session.home)
    this.flags.allOff()
  }
}
