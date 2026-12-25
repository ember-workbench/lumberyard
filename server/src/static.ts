// The built app (`app/dist`): its files, and `index.html` for each app route (the SPA fallback).
// A path never leaves the folder, also through a link.
import { readFile, realpath, stat } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { typeOf } from './mime.ts'

/** The route of a page in the app: `/<slug>/p/<page id>`. */
const PAGE_ROUTE = /^\/[^/]+\/p\/./

/** The decoded path of a URL, or null when it is not a path of the web. */
function pathOf(pathname: string): string | null {
  try {
    const path = decodeURIComponent(pathname)
    return path.includes('\0') || path.includes('\\') ? null : path
  } catch {
    return null
  }
}

/** The file of `root` for a URL path, or null. A folder gives its `index.html`. */
async function fileOf(root: string, pathname: string): Promise<string | null> {
  const path = pathOf(pathname)
  if (path === null) return null
  const file = resolve(root, `.${path}`)
  if (file !== root && !file.startsWith(root + sep)) return null
  return realFile(root, file).catch(() => null)
}

/** The path of a file with no link in it, or null when it is out of the folder or not a file. */
async function realFile(root: string, given: string): Promise<string | null> {
  const isFolder = (await stat(given)).isDirectory()
  const real = await realpath(isFolder ? join(given, 'index.html') : given)
  if (!real.startsWith((await realpath(root)) + sep)) return null
  return (await stat(real)).isFile() ? real : null
}

const missing = (text: string) =>
  new Response(text, {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  })

/** Serves the app of `root`. Null when the request is not for the app (not a GET or HEAD). */
export async function serveApp(root: string, request: Request): Promise<Response | null> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null
  const absolute = resolve(root)
  const { pathname } = new URL(request.url)
  const file = await fileOf(absolute, pathname)
  // The build puts a hash in the name of each file in assets/, so they can stay in a cache.
  if (file !== null) return answerOf(request, file, /\/assets\//.test(pathname))
  // An app route gets index.html, so the router of the app can show it: a path with no file
  // extension, or a page of a team. The id of a page can have a dot (`release-1.2`).
  if (extname(pathname) !== '' && !PAGE_ROUTE.test(pathname)) return missing('Not found\n')
  const page = await fileOf(absolute, '/index.html')
  if (page !== null) return answerOf(request, page, false)
  return missing('The app is not built. Run `npm run build` in app/, or set KB_APP_DIST.\n')
}

async function answerOf(request: Request, file: string, hashed: boolean): Promise<Response> {
  const body = await readFile(file)
  return new Response(request.method === 'HEAD' ? null : new Uint8Array(body), {
    headers: {
      'content-type': typeOf(file) ?? 'application/octet-stream',
      'content-length': String(body.length),
      'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff',
    },
  })
}
