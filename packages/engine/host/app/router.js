import EmberRouter from '@embroider/router'
import config from './config/environment'

export default class Router extends EmberRouter {
  location = config.locationType
  rootURL = config.rootURL
}

Router.map(function () {
  this.route('sign-in')
  this.mount('@lumberyard-ts/engine', { as: 'lumberyard', path: '/lumberyard' })
})
