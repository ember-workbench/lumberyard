// The host of Lumberyard alone: the app and the server have one origin and no prefix.
import Service from '@ember/service'
import config from 'kb/config/environment'
import type { LumberyardHost } from 'kb/lib/host'

export default class LumberyardHostService extends Service implements LumberyardHost {
  readonly api = ''
  readonly root = config.rootURL
  readonly signInUrl = '/auth/github'
  // The name before the engine: a new name loses the writes that wait in a browser.
  readonly database = 'dovetail'
  readonly devLogin = config.kb.devLogin
  readonly observe = config.observe
}

declare module '@ember/service' {
  interface Registry {
    'lumberyard-host': LumberyardHost
  }
}
