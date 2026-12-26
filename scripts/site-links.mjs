#!/usr/bin/env node
// Checks that each local link of docs/site/index.html resolves. A guide link (guide/x/y.md) must
// name a page of docs-app/app/templates, because the guide is one page app: Pages serves its
// deep links through 404.html. Each other link must be a file in docs/site. The parts that the
// Pages build makes (guide/, stories/, demo/, docs/) must be there too.
//
//   pnpm site:check          after `pnpm site:build`; pages.yml runs it before the upload
//   pnpm site:serve          serves docs/site at http://127.0.0.1:4173/lumberyard/
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))

/** The folders that the Pages build writes into docs/site. They are not in git. */
export const BUILT = ['guide/', 'stories/', 'demo/', 'docs/']

/** The values of an attribute, without code blocks, whose text can look like markup. */
export const attributes = (text, name) =>
  [
    ...text.replace(/<pre>[\s\S]*?<\/pre>/g, '').matchAll(new RegExp(`\\s${name}="([^"]*)"`, 'g')),
  ].map(match => match[1])

/** The links and sources of a page that stay on the site. */
export const localLinks = html =>
  [...attributes(html, 'href'), ...attributes(html, 'src')].filter(
    url => !/^(https?:|#|mailto:|data:)/.test(url) && url !== './',
  )

/** The page paths of the guide (`start/installation.md`), and each section folder (`demos/`). */
export function guidePages(templates) {
  const pages = new Set()
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        pages.add(`${prefix}${entry.name}/`)
        walk(join(dir, entry.name), `${prefix}${entry.name}/`)
      } else if (entry.name.endsWith('.md')) pages.add(`${prefix}${entry.name}`)
    }
  }
  walk(templates, '')
  return pages
}

/**
 * The problems of the local links of `site`/index.html, as messages. `built(file)` tells if a
 * file of a built part is there; a test can fake it.
 */
export function checkSite(site, pages, { built = file => existsSync(file) } = {}) {
  const problems = []
  for (const url of new Set(localLinks(readFileSync(join(site, 'index.html'), 'utf8')))) {
    const path = url.split(/[?#]/)[0]
    if (path.startsWith('guide/') && path !== 'guide/') {
      const page = path.slice('guide/'.length)
      if (!pages.has(page)) problems.push(`${url}: no guide page ${page}`)
      continue
    }
    const file = join(site, path.endsWith('/') ? `${path}index.html` : path)
    const exists = BUILT.some(prefix => path.startsWith(prefix)) ? built(file) : existsSync(file)
    if (!exists)
      problems.push(
        `${url}: docs/site/${path.endsWith('/') ? `${path}index.html` : path} is missing`,
      )
  }
  return problems
}

const TYPES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain',
  '.wasm': 'application/wasm',
}

/**
 * Serves `dir` at /lumberyard/, as Pages does. `mounts` serves a folder from elsewhere. A path that is not a file gets 404.html when it is there.
 */
export function serve(dir, { port = 0, mounts = {} } = {}) {
  const base = '/lumberyard/'
  const server = createServer((request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, 'http://x').pathname))
    const send = (file, status = 200) => {
      response.statusCode = status
      response.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream')
      // Gzip, as Pages sends it, so a local Lighthouse run measures the same bytes.
      if (/\bgzip\b/.test(request.headers['accept-encoding'] ?? '')) {
        response.setHeader('content-encoding', 'gzip')
        return response.end(gzipSync(readFileSync(file)))
      }
      response.end(readFileSync(file))
    }
    if (path === '/lumberyard') {
      response.writeHead(301, { location: base })
      return response.end()
    }
    if (!path.startsWith(base)) {
      response.statusCode = 404
      return response.end()
    }
    const rest = path.slice(base.length)
    const mount = Object.keys(mounts).find(prefix => rest.startsWith(prefix))
    const from = mount ? resolve(mounts[mount]) : resolve(dir)
    let file = join(from, mount ? rest.slice(mount.length) : rest)
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
    if (file.startsWith(from) && existsSync(file)) return send(file)
    const notFound = join(dir, '404.html')
    if (existsSync(notFound)) return send(notFound, 404)
    response.statusCode = 404
    response.end()
  })
  return new Promise(done =>
    server.listen(port, '127.0.0.1', () =>
      done({ server, url: `http://127.0.0.1:${server.address().port}/` }),
    ),
  )
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const site = join(repoRoot, 'docs', 'site')
  if (process.argv.includes('--serve')) {
    const { url } = await serve(site, { port: 4173 })
    console.log(`${url}lumberyard/`)
  } else {
    const problems = checkSite(site, guidePages(join(repoRoot, 'docs-app', 'app', 'templates')))
    for (const problem of problems) console.error(`site-links: ${problem}`)
    if (problems.length > 0) process.exitCode = 1
    else console.log('site-links: each local link resolves')
  }
}
