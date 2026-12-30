import Service, { service } from '@ember/service'

/** The host of Lumberyard (`LumberyardHost` of `@lumberyard-ts/engine/host`). */
export default class LumberyardHostService extends Service {
  @service router

  api = '/api/lumberyard'
  root = '/lumberyard/'
  signInUrl = '/sign-in'

  async signOut() {
    this.router.transitionTo('index')
  }
}
