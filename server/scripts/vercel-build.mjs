// Builds the deploy of Vercel (ADR-0007) in `.vercel/output`, with the Build Output API:
//
// - `static/`: the files of the built app (`app/dist`), with no `index.html`. The CDN serves them.
// - `functions/index.func/`: one Node function. `index.mjs` is `src/vercel.ts` with its packages,
//   in one file, and `dist/` is a copy of the built app for the routes of the app. `fixtures/`
//   has the pages of the seed of the load test (`KB_LOAD_SECRET`, src/load.ts).
// - `config.json`: the routes (a file first, else the function) and the jobs of Vercel Cron.
//
// Build the app first: `pnpm build:app`. Then `pnpm --filter lumberyard-server build:vercel`.
import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const server = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const root = resolve(server, '..')
const dist = join(root, 'app', 'dist')
const out = join(root, '.vercel', 'output')
const fn = join(out, 'functions', 'index.func')

/** The jobs of Vercel Cron: the routes of `/api/cron/:job` (CONTRACT.md). */
export const CRONS = [
  { path: '/api/cron/pulls', schedule: '*/5 * * * *' },
  { path: '/api/cron/index', schedule: '*/5 * * * *' },
  { path: '/api/cron/purge', schedule: '17 3 * * *' },
]

/** The longest run of the function, in seconds: the most that the Pro plan permits. */
export const MAX_DURATION = 800

/** The settings of the function (`.vc-config.json`). */
const FUNCTION = {
  runtime: 'nodejs24.x',
  handler: 'index.mjs',
  launcherType: 'Nodejs',
  shouldAddHelpers: false,
  supportsResponseStreaming: true,
  maxDuration: MAX_DURATION,
}

/** The settings of the deploy (`config.json`). */
const DEPLOY = {
  version: 3,
  routes: [{ handle: 'filesystem' }, { src: '/(.*)', dest: '/index' }],
  crons: CRONS,
}

const writeJson = (file, value) => writeFile(file, JSON.stringify(value, null, 2))

/** Copies the files of the app that the CDN serves: each one but `index.html`. */
async function copyStatics(files) {
  const statics = join(out, 'static')
  await mkdir(statics, { recursive: true })
  for (const name of files) {
    if (name === 'index.html') continue
    await cp(join(dist, name), join(statics, name), { recursive: true })
  }
}

/** Puts the server and its packages in one file, `outfile`. */
export const bundle = (outfile = join(fn, 'index.mjs')) =>
  build({
    entryPoints: [join(server, 'src', 'vercel.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    // Optional native parts of `pg` and `ws`, and PGlite, which a function does not use.
    external: ['@electric-sql/pglite', 'pg-native', 'bufferutil', 'utf-8-validate'],
    // Some packages call `require` for the modules of Node.
    banner: {
      js: "import { createRequire as __kbRequire } from 'node:module'; const require = __kbRequire(import.meta.url);",
    },
    legalComments: 'none',
    logLevel: 'warning',
  })

async function main() {
  const files = await readdir(dist).catch(() => null)
  if (!files?.includes('index.html')) throw new Error('Build the app first: pnpm build:app.')
  await rm(out, { recursive: true, force: true })
  await copyStatics(files)
  await mkdir(fn, { recursive: true })
  await bundle()
  await cp(dist, join(fn, 'dist'), { recursive: true })
  await cp(join(server, 'test', 'fixtures', 'pages'), join(fn, 'fixtures', 'pages'), {
    recursive: true,
  })
  await writeJson(join(fn, '.vc-config.json'), FUNCTION)
  await writeJson(join(out, 'config.json'), DEPLOY)
  console.log(`vercel-build: wrote ${out}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
