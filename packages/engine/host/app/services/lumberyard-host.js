import Service from '@ember/service'

/** The host of Lumberyard (`LumberyardHost` of `@lumberyard-ts/engine/host`). */
export default class LumberyardHostService extends Service {
  api = '/api/lumberyard'
  root = '/lumberyard/'
  signInUrl = '/sign-in'
  team = 'acme-labs'

  // The session of this host is the cookie of the Lumberyard server.
  async signOut() {
    await fetch(`${this.api}/auth/logout`, { method: 'POST' })
    location.assign('/')
  }
}
