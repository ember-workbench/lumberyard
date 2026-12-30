import EmberApp from 'ember-cli/lib/broccoli/ember-app.js'
import { compatBuild } from '@embroider/compat'
import { setConfig } from '@warp-drive/core/build-config'

export default async function (defaults) {
  const { buildOnce } = await import('@embroider/vite')
  const app = new EmberApp(defaults, {})
  // The build macros of WarpDrive. Each host of the engine needs them.
  setConfig(app, import.meta.dirname, { compatWith: '5.9' })
  return compatBuild(app, buildOnce)
}
