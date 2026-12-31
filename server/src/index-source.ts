// The index of the knowledge base (`index.json`, CONTRACT.md "The index") and the HTML of its
// pages. `KB_INDEX` is a path or a URL. A page URL is absolute (http or https), or relative to
// `index.json` in a local build.
//
// A served page gets a `<base href>`, so its relative assets and links resolve: the page URL for
// a remote page, and the files route of its folder for a local page. The files route maps
// `<project>/` to the docs folder of the project (the page folder without the key of the page),
// so `../../assets/x.js` from a page works. It serves only files of a known type in those folders
// and in the pages root, with no hidden file and no way out.
import { createHash } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { withBase } from './base.ts'
import { typeOf } from './mime.ts'
import { PAGE_SCRIPT } from './page-script.ts'

export interface IndexSection {
  id: string
  title: string
}

export interface IndexPage {
  id: string
  project: string
  key: string
  kind: string
  title: string
  status: string
  state: string
  owner: string
  summary: string
  date: string
  url: string
  parent: string | null
  group: string
  sections: IndexSection[]
  sha256: string
  changes: { date: string; author: string; change: string }[]
}

export interface IndexProject {
  slug: string
  repo: string
  name: string
  docs: string
  pagesUrl: string
  kb: string
  problem: string
  groups: { id: string; title: string; summary: string; pages: string[] }[]
}

export interface KbIndex {
  version: 1
  name: string
  url: string | null
  changed: string
  projects: IndexProject[]
  pages: IndexPage[]
}

/** A page that the server cannot give: 404 (no such page) or 502 (the source failed). */
export class PageError extends Error {
  readonly status: 404 | 502
  constructor(status: 404 | 502, message: string) {
    super(message)
    this.status = status
  }
}

const HTTP = /^https?:\/\//i
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const MAX_PAGE_BYTES = 10 * 1024 * 1024
const MAX_FILE_BYTES = 20 * 1024 * 1024
const MAX_REDIRECTS = 3

/** Gets a value of an LRU map, and makes it the newest. */
function recall<V>(cache: Map<string, V>, key: string): V | undefined {
  const value = cache.get(key)
  if (value !== undefined) {
    cache.delete(key)
    cache.set(key, value)
  }
  return value
}

/** Puts a value in an LRU map of at most `size` entries. */
function remember<V>(cache: Map<string, V>, key: string, value: V, size: number): void {
  cache.set(key, value)
  while (cache.size > size) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

/** The docs folder of a page: its folder without the parts of its key, or null when they differ. */
function docsFolderOf(folder: string, key: string[]): string | null {
  if (key.length === 0) return null
  let at = folder
  for (let i = key.length - 1; i >= 0; i--) {
    if (basename(at) !== key[i]) return null
    at = dirname(at)
  }
  return at
}

/** The folder of the file of a page URL, or null when the URL is not a path. */
function folderOf(url: string, base: URL): string | null {
  try {
    return dirname(fileURLToPath(new URL(url, base)))
  } catch {
    return null
  }
}

/** The docs folder of a page in `folder`, when the id of the page is `<project>/<key>`. */
function docsOfPage(page: IndexPage, folder: string): string | null {
  const key = typeof page.key === 'string' ? page.key.split('/').filter(Boolean) : []
  return page.id === `${page.project}/${key.join('/')}` ? docsFolderOf(folder, key) : null
}

/** Mounts each project that has one docs folder, when no page has the path of the project. */
function addProjects(mounts: Map<string, string>, projects: Map<string, Set<string>>): void {
  for (const [project, folders] of projects) {
    const [docs] = folders
    if (docs !== undefined && folders.size === 1 && !mounts.has(project)) mounts.set(project, docs)
  }
}

const SCRIPT = `<script data-lumberyard>${PAGE_SCRIPT}</script>`
/** The version of our script, for the etag of a page. */
export const SCRIPT_HASH = createHash('sha256').update(SCRIPT).digest('hex')

/** A served page: the HTML with its base and our script, the sha256 of the original file, and the base. */
export interface ServedPage {
  html: string
  sha256: string
  base: string
}

const hasTexts = (value: unknown, keys: string[]): value is Record<string, unknown> =>
  isRecord(value) && keys.every(key => typeof value[key] === 'string')

/** Checks the parts of `index.json` that the server uses. Throws with the first problem. */
export function checkIndex(value: unknown): KbIndex {
  if (!isRecord(value)) throw new Error('index.json is not an object')
  if (value['version'] !== 1)
    throw new Error(`index.json has version ${String(value['version'])}, not 1`)
  const { projects, pages } = value
  if (!Array.isArray(projects) || !Array.isArray(pages))
    throw new Error('index.json has no projects or pages')
  for (const [i, p] of projects.entries())
    if (!hasTexts(p, ['slug', 'repo']))
      throw new Error(`index.json: projects[${i}] has no slug or repo`)
  for (const [i, p] of pages.entries()) checkPage(p, i)
  return value as unknown as KbIndex
}

function checkPage(page: unknown, i: number): void {
  if (!hasTexts(page, ['id', 'url', 'sha256']))
    throw new Error(`index.json: pages[${i}] has no id, url or sha256`)
  if (!Array.isArray(page['sections'])) throw new Error(`index.json: pages[${i}] has no sections`)
}

export interface IndexSourceOptions {
  /** `KB_INDEX`: a path or an http(s) URL. */
  location: string
  /** The folder that each local page must be in. Default: the folder of `index.json`. */
  pagesRoot?: string | null
  fetch?: typeof fetch
  /** The count of pages that the cache keeps. Default 200. */
  cacheSize?: number
  /** An index in memory: `load` gives it, and reads no file. For a tenant with no index yet. */
  memory?: KbIndex
  /** The index and the pages of an installed tenant, from the database (PRD FR-4). */
  store?: PageStore
}

/**
 * The index, the pages and the files of an installed tenant. Each page gets the files route as
 * its base, so a private repo serves its assets through the server too.
 */
export interface PageStore {
  index(): Promise<KbIndex>
  /** The HTML of a page, or null when the store has none. */
  html(id: string): Promise<string | null>
  /** A file of the files route (the parts are checked), or null. */
  file(path: string[]): Promise<Uint8Array | null>
}

/** An index with no project and no page. */
export const emptyIndex = (name: string): KbIndex => ({
  version: 1,
  name,
  url: null,
  changed: '',
  projects: [],
  pages: [],
})

async function storedFile(
  store: PageStore,
  path: string[],
): Promise<{ bytes: Uint8Array; type: string }> {
  const type = typeOf(path.at(-1) ?? '')
  const bytes = type ? await store.file(path) : null
  if (!type || !bytes) throw new PageError(404, 'No such file.')
  return { bytes, type }
}

/** The path with no link in it, or null when there is no such file. */
const realOrNull = (path: string) => realpath(path).catch(() => null)

/** The loaded index, and the HTML of its pages, cached by sha256. */
export class IndexSource {
  readonly location: string
  readonly #remote: boolean
  readonly #pagesRoot: string | null
  readonly #fetch: typeof fetch
  readonly #cacheSize: number
  /** The original HTML, by sha256. */
  readonly #cache = new Map<string, string>()
  /** The HTML with its base and our script, by sha256 and base. */
  readonly #served = new Map<string, string>()
  #index: KbIndex | null = null
  #pages = new Map<string, IndexPage>()
  #hosts = new Set<string>()
  /** The files route of a local index: a URL path (`<project>` or `<page id>`) to its folder. */
  #mounts = new Map<string, string>()
  readonly #memory: KbIndex | null
  readonly #store: PageStore | null

  constructor(options: IndexSourceOptions) {
    this.#memory = options.memory ?? null
    this.#store = options.store ?? null
    this.#remote = HTTP.test(options.location)
    this.location = this.#remote ? options.location : resolve(options.location)
    this.#pagesRoot = options.pagesRoot ? resolve(options.pagesRoot) : null
    this.#fetch = options.fetch ?? fetch
    this.#cacheSize = options.cacheSize ?? 200
  }

  get index(): KbIndex {
    if (!this.#index) throw new Error('The index is not loaded yet.')
    return this.#index
  }

  get loaded(): boolean {
    return this.#index !== null
  }

  page(id: string): IndexPage | undefined {
    return this.#pages.get(id)
  }

  project(slug: string): IndexProject | undefined {
    return this.#index?.projects.find(p => p.slug === slug)
  }

  /** The hosts that the page route can fetch from: the hosts of the URLs of the index. */
  get hosts(): ReadonlySet<string> {
    return this.#hosts
  }

  /**
   * Loads the index again. Gives the ids of the pages whose sha256 changed (none at the first
   * load). On an error, the old index stays.
   */
  async load(): Promise<string[]> {
    const index = checkIndex(await this.#readIndex())
    const old = this.#pages
    const pages = new Map(index.pages.map(p => [p.id, p]))
    const changed = [...pages.values()]
      .filter(p => old.has(p.id) && old.get(p.id)?.sha256 !== p.sha256)
      .map(p => p.id)
    this.#index = index
    this.#pages = pages
    this.#hosts = hostsOf(index, this.#remote ? this.location : null)
    this.#mounts = this.#remote || this.#store || this.#memory ? new Map() : this.#mountsOf(index)
    return changed
  }

  /**
   * The folders of the files route. Each local page mounts its folder at its id. When the folder
   * ends with the key of the page, and the id is `<project>/<key>`, the docs folder above it
   * mounts at `<project>`. Two pages of a project with two docs folders give no project mount.
   */
  #mountsOf(index: KbIndex): Map<string, string> {
    const mounts = new Map<string, string>()
    /** The docs folders of the pages of each project. */
    const projects = new Map<string, Set<string>>()
    const base = pathToFileURL(dirname(this.location) + sep)
    for (const page of index.pages) {
      const folder = HTTP.test(page.url) ? null : folderOf(page.url, base)
      if (folder === null) continue
      mounts.set(page.id, folder)
      const docs = docsOfPage(page, folder)
      if (docs !== null)
        projects.set(page.project, (projects.get(page.project) ?? new Set()).add(docs))
    }
    addProjects(mounts, projects)
    return mounts
  }

  async #readIndex(): Promise<unknown> {
    if (this.#store) return this.#store.index()
    if (this.#memory) return this.#memory
    return JSON.parse(
      this.#remote ? await this.#fetchIndex() : await readFile(this.location, 'utf8'),
    )
  }

  async #fetchIndex(): Promise<string> {
    const response = await this.#fetch(this.location, { headers: { accept: 'application/json' } })
    if (!response.ok) throw new Error(`GET ${this.location}: ${response.status}`)
    return response.text()
  }

  /** The HTML of a page and the sha256 of the index for it. Throws a PageError. */
  async html(id: string): Promise<{ html: string; sha256: string }> {
    const page = this.#pages.get(id)
    if (!page) throw new PageError(404, `No page ${id} in the index.`)
    const cached = page.sha256 ? recall(this.#cache, page.sha256) : undefined
    if (cached !== undefined) return { html: cached, sha256: page.sha256 }
    const read = this.#store ? await this.#stored(this.#store, page) : await this.#original(page)
    if (page.sha256) remember(this.#cache, page.sha256, read.html, this.#cacheSize)
    return read
  }

  async #stored(store: PageStore, page: IndexPage): Promise<{ html: string; sha256: string }> {
    const html = await store.html(page.id)
    if (html === null) throw new PageError(502, `No HTML for ${page.id}.`)
    return { html, sha256: page.sha256 }
  }

  async #original(page: IndexPage): Promise<{ html: string; sha256: string }> {
    const bytes = await this.#read(page)
    const sha256 = page.sha256 || createHash('sha256').update(bytes).digest('hex')
    return { html: new TextDecoder().decode(bytes), sha256 }
  }

  /**
   * The HTML of a page for the app: the original HTML with a `<base href>`. `files` is the URL
   * path of the files route, as `../../../files/`. The sha256 is the sha256 of the original file.
   */
  async served(id: string, files: string): Promise<ServedPage> {
    const { html, sha256 } = await this.html(id)
    const page = this.#pages.get(id)
    if (!page) throw new PageError(404, `No page ${id} in the index.`)
    const base = this.#baseOf(page, files)
    const key = `${sha256}\n${base}`
    const cached = page.sha256 ? recall(this.#served, key) : undefined
    if (cached !== undefined) return { html: cached, sha256, base }
    const served = withBase(html, base, SCRIPT)
    if (page.sha256) remember(this.#served, key, served, this.#cacheSize)
    return { html: served, sha256, base }
  }

  /** The URL of a remote page, or the files route of the folder of another page. */
  #baseOf(page: IndexPage, files: string): string {
    if (!this.#store && HTTP.test(page.url)) return new URL(page.url).href
    if (!this.#store && this.#remote) return new URL(page.url, this.location).href
    return `${files}${page.id.split('/').map(encodeURIComponent).join('/')}/`
  }

  /**
   * A file of the files route of a local index: `path` is the decoded parts of the URL path
   * after the route. Throws a 404 PageError for each file that it does not serve.
   */
  async file(path: string[]): Promise<{ bytes: Uint8Array; type: string }> {
    const missing = new PageError(404, 'No such file.')
    // A part with `/`, `\`, a control character, or a first `.` (`.`, `..`, a hidden file) is refused.
    if (path.some(part => /^$|^\.|[/\\\u0000-\u001f\u007f]/.test(part))) throw missing
    if (this.#store) return storedFile(this.#store, path)
    for (let i = path.length - 1; i >= 1; i--) {
      const folder = this.#mounts.get(path.slice(0, i).join('/'))
      if (folder !== undefined) return this.#mounted(folder, path.slice(i))
    }
    throw missing
  }

  async #mounted(folder: string, rest: string[]): Promise<{ bytes: Uint8Array; type: string }> {
    const missing = new PageError(404, 'No such file.')
    const type = typeOf(rest.at(-1) ?? '')
    if (!type) throw missing
    const real = await realOrNull(join(folder, ...rest))
    const roots = await Promise.all(
      [this.#pagesRoot ?? dirname(this.location), folder].map(realOrNull),
    )
    if (!real || !roots.every(root => root && real.startsWith(root + sep))) throw missing
    const info = await stat(real)
    if (!info.isFile() || info.size > MAX_FILE_BYTES) throw missing
    return { bytes: new Uint8Array(await readFile(real)), type }
  }

  async #read(page: IndexPage): Promise<Uint8Array> {
    if (HTTP.test(page.url)) return this.#get(new URL(page.url))
    if (this.#remote) return this.#get(new URL(page.url, this.location))
    return this.#readFile(page)
  }

  /** GET an allowed URL. A redirect goes only to an allowed host too. */
  async #get(url: URL): Promise<Uint8Array> {
    let at = url
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      this.#checkHost(at)
      const response = await this.#fetch(at, {
        redirect: 'manual',
        headers: { accept: 'text/html' },
      })
      const location = response.headers.get('location')
      if (response.status >= 300 && response.status < 400 && location) {
        at = new URL(location, at)
        continue
      }
      return bodyOf(response, at)
    }
    throw new PageError(502, `Too many redirects from ${url.href}.`)
  }

  #checkHost(url: URL): void {
    if (!/^https?:$/.test(url.protocol) || !this.#hosts.has(url.host))
      throw new PageError(502, `The host of ${url.href} is not in the index.`)
  }

  /** Reads a local page: an HTML file in the pages root, with no way out of it. */
  async #readFile(page: IndexPage): Promise<Uint8Array> {
    const base = dirname(this.location)
    const root = await realOrNull(this.#pagesRoot ?? base)
    let file: string
    try {
      file = fileURLToPath(new URL(page.url, pathToFileURL(base + sep)))
    } catch {
      throw new PageError(502, `The URL of ${page.id} is not a path.`)
    }
    const real = await realOrNull(file)
    if (!root || !real) throw new PageError(502, `No file for ${page.id}.`)
    if (!real.startsWith(root + sep))
      throw new PageError(502, `The file of ${page.id} is not in the pages folder.`)
    if (!['.html', '.htm'].includes(extname(real).toLowerCase()))
      throw new PageError(502, `The file of ${page.id} is not an HTML file.`)
    return new Uint8Array(await readFile(real))
  }
}

async function bodyOf(response: Response, url: URL): Promise<Uint8Array> {
  if (!response.ok) throw new PageError(502, `GET ${url.href}: ${response.status}`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.length > MAX_PAGE_BYTES) throw new PageError(502, `${url.href} is too large.`)
  return bytes
}

/** The hosts of each absolute http(s) URL of the index, and of the index itself. */
export function hostsOf(index: KbIndex, indexUrl: string | null): Set<string> {
  const urls = [
    indexUrl,
    index.url,
    ...index.projects.flatMap(p => [p.docs, p.pagesUrl, p.kb]),
    ...index.pages.map(p => p.url),
  ]
  const hosts = new Set<string>()
  for (const url of urls) {
    if (!url || !HTTP.test(url)) continue
    try {
      hosts.add(new URL(url).host)
    } catch {
      // Not a URL: no host.
    }
  }
  return hosts
}
