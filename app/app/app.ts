import Application from '@ember/application'
import compatModules from '@embroider/virtual/compat-modules'
import Resolver from 'ember-resolver'
import loadInitializers from 'ember-load-initializers'
import config from 'kb/config/environment'
// WarpDrive's reactivity on Ember's autotracking.
import '@warp-drive/ember/install'
// The Joinery tokens and components (Tailwind is not needed), then the Lattice theme, then the
// styles of the app.
import '@ember-joinery/ember/tokens.css'
import '@ember-joinery/ember/themes/zinc.css'
import '@ember-joinery/ember/joinery.css'
import '@ember-formwright/ember/theme.css'
import '@ember-lattice/theme/lattice.css'
import './styles/page.css'
import './styles/app.css'
import './styles/comments.css'
import './styles/notes.css'
import './styles/files.css'
// The workspace: the livery tokens, then the styles on them.
import './styles/livery.css'
import './styles/workspace.css'

export default class App extends Application {
  modulePrefix = config.modulePrefix
  podModulePrefix = config.podModulePrefix
  Resolver = Resolver.withModules(compatModules)
}

loadInitializers(App, config.modulePrefix, compatModules)
