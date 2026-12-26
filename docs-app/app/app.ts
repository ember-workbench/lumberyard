import Application from '@ember/application'
import compatModules from '@embroider/virtual/compat-modules'
import Resolver from 'ember-resolver'
import loadInitializers from 'ember-load-initializers'
import config from 'docs-app/config/environment'
// The Joinery tokens: the colours of the guide (app.css maps them).
import '@ember-joinery/ember/tokens.css'
import './styles/app.css'
import './styles/workbench-footer.css'
import './styles/workbench-guide.css'

export default class App extends Application {
  modulePrefix = config.modulePrefix
  podModulePrefix = config.podModulePrefix
  Resolver = Resolver.withModules(compatModules)
}

loadInitializers(App, config.modulePrefix, compatModules)
