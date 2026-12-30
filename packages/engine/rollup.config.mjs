// Builds the engine from the source of the app (../../app/app): there is one copy of the code. The
// engine has the controllers, routes, services and templates of the app. It does not have what a
// host gives: the page (page.css, index.html), the config and the service `lumberyard-host`.
import { existsSync, globSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { babel } from '@rollup/plugin-babel'
import { Addon } from '@embroider/addon-dev/rollup'

const APP = resolve(import.meta.dirname, '../../app/app')
const SRC = resolve(import.meta.dirname, 'src')
/** The styles, in the order of app.ts. */
const STYLES = ['app', 'comments', 'notes', 'files', 'livery', 'workspace']
const MODULES = '\0lumberyard:modules'

const addon = new Addon({ srcDir: 'src', destDir: 'dist' })

/** The file of an import with no extension, or with the `.js` of the generated files. */
const fileOf = path =>
  [path, `${path}.ts`, `${path}.gts`, path.replace(/\.js$/, '.ts')].find(
    file => /\.\w+$/.test(file) && existsSync(file),
  )

const app = {
  name: 'lumberyard:app',
  resolveId(id, importer) {
    if (id === 'lumberyard:modules') return MODULES
    if (id === './lumberyard.css') return { id, external: true }
    if (id.startsWith('kb/')) return fileOf(join(APP, id.slice('kb/'.length)))
    if (id.startsWith('.') && importer?.startsWith(APP)) return fileOf(join(dirname(importer), id))
    return null
  },
  load(id) {
    if (id === MODULES) return moduleMap()
    if (id.endsWith('.svg'))
      return `export default ${JSON.stringify(`data:image/svg+xml,${encodeURIComponent(readFileSync(id, 'utf8'))}`)}`
    return null
  },
  generateBundle() {
    const css = STYLES.map(name => readFileSync(join(APP, `styles/${name}.css`), 'utf8')).join('\n')
    this.emitFile({ type: 'asset', fileName: 'lumberyard.css', source: css })
    // It has only types and no import, so it is also a declaration file.
    this.emitFile({
      type: 'asset',
      fileName: 'host.d.ts',
      source: readFileSync(join(APP, 'lib/host.ts'), 'utf8'),
    })
  },
}

/** The modules of the resolver of the engine, by their path. A file of `src` wins. */
function moduleMap() {
  const files = new Map()
  for (const folder of [APP, SRC])
    for (const file of globSync('{controllers,routes,services,templates}/**/*.{ts,gts}', {
      cwd: folder,
    }))
      files.set(file, join(folder, file))
  files.delete('services/lumberyard-host.ts')
  const entries = [...files].sort()
  return [
    ...entries.map(([, file], i) => `import * as m${i} from ${JSON.stringify(file)}`),
    `export default { ${entries.map(([name], i) => `'./${name}': m${i}`).join(', ')} }`,
  ].join('\n')
}

export default {
  // An import that no dependency has is an error here, not in the build of a host.
  onwarn(warning) {
    throw new Error(warning.message)
  },
  output: addon.output(),
  plugins: [
    app,
    addon.publicEntrypoints(['engine.js', 'routes.js']),
    addon.dependencies(),
    babel({
      extensions: ['.js', '.gjs', '.ts', '.gts'],
      babelHelpers: 'bundled',
      configFile: resolve(import.meta.dirname, 'babel.config.json'),
    }),
    addon.gjs(),
    addon.clean(),
  ],
}
