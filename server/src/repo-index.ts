// The index of one repo of a tenant (PRD FR-4, WI-4): its project and its pages, from the files
// of the repo. This is a port of the parts of Skillsaw 0.5 that `skillsaw tree show` uses
// (`loadConfig`, `readRepo`, `layout`), so the tree of a tenant is the tree of `skillsaw tree`.
// The pages are read with parse5, as the server reads them for the anchors.
import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { parse } from 'parse5'
import type { DefaultTreeAdapterTypes } from 'parse5'
import type { IndexPage, IndexProject, IndexSection } from './index-source.ts'
import { attr, findElement, findElements, textContent } from './page-text.ts'
import { checkLogo } from './logo-check.ts'
import type { LogoType } from './logo-check.ts'

type Node = DefaultTreeAdapterTypes.Node
type Element = DefaultTreeAdapterTypes.Element

/** The Skillsaw kinds and their default folders, in the order of Skillsaw. */
export const KINDS = {
  adr: 'docs/adr',
  prd: 'docs/prd',
  'one-pager': 'docs/one-pagers',
  walkthrough: 'docs/walkthroughs',
  quality: 'docs/quality',
  'design-review': 'docs/design-reviews',
  triage: 'docs/triage',
} as const satisfies Record<string, string>

export type Kind = keyof typeof KINDS
const KIND_NAMES = Object.keys(KINDS) as Kind[]

export const CONFIG_PATH = '.skillsaw/config.json'
export const TREE_FILE = 'tree.json'
export const LINKS_FILE = 'links.json'
export const TREE_KEY = 'tree'
const NOT_PLACED = 'Not placed'
const SKILLSAW_KB = '<meta name="skillsaw:tree" content="1">'
const HTTP = /^https?:\/\/[^\s"'<>]+$/
const SCHEME = /^[a-z][a-z0-9+.-]*:/i
const DATE = /^\d{4}-\d{2}-\d{2}$/
const RANK: Readonly<Record<string, number>> = {
  'one-pager': 0,
  prd: 1,
  'design-review': 2,
  adr: 2,
  walkthrough: 3,
  quality: 3,
  triage: 3,
}

/** A repo that Lumberyard cannot read as a Skillsaw knowledge base: the text is the problem. */
export class RepoError extends Error {}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const flat = (text: string): string => text.split(/\s+/).filter(Boolean).join(' ')

// ---- the config ----

/** The folders of a repo: `.skillsaw/config.json` `docs`, and `tracker.pagesUrl`. */
export interface RepoConfig {
  docs: Record<Kind, string>
  /** The folder of tree.json and links.json. `''` is the root of the repo. */
  tree: string
  pagesUrl: string
  /** The `livery` block, with only its good values, or null (FR-11). */
  livery: RepoLivery | null
}

/** The livery of a repo. A colour is `#rrggbb` in lower case; `logo` is a path in the repo. */
export interface RepoLivery {
  name?: string
  accent?: string
  accentDark?: string
  logo?: string
  /**
   * The SHA-256 of the logo file, when the file passed `checkLogo` (FR-11, NFR-5). Null when the
   * file is not in the repo or the check refused it. A row from before this value has none.
   */
  logoHash?: string | null
  /** The type of the logo file that passed the check. */
  logoType?: LogoType
}

const COLOUR = /^#[0-9a-f]{6}$/i
/** The most characters of a livery name (FR-10). */
export const NAME_MAX = 40
/**
 * The characters that a livery name cannot have: the control characters (Postgres cannot keep a
 * NUL), the zero-width characters and the marks that change the direction of the text.
 */
export const NAME_REFUSED =
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/

/** The good values of a `livery` block, or null when it has none. */
function liveryOf(value: unknown): RepoLivery | null {
  if (!isRecord(value)) return null
  const livery: RepoLivery = {}
  const name = value['name']
  if (typeof name === 'string' && name.trim() && !NAME_REFUSED.test(name))
    livery.name = [...name.trim()].slice(0, NAME_MAX).join('')
  for (const key of ['accent', 'accentDark'] as const) {
    const colour = value[key]
    if (typeof colour === 'string' && COLOUR.test(colour)) livery[key] = colour.toLowerCase()
  }
  const logo = value['logo']
  if (typeof logo === 'string' && logo) {
    try {
      const path = inside('livery.logo', logo)
      if (path) livery.logo = path
    } catch (error) {
      // A logo out of the repo is not a problem of the index: the livery has no logo.
      if (!(error instanceof RepoError)) throw error
    }
  }
  return Object.keys(livery).length > 0 ? livery : null
}

/** A path inside the repo, with no `./` and no `/` at its end. Throws a RepoError. */
function inside(key: string, path: string): string {
  const clean = posix.normalize(path).replace(/\/+$/, '')
  if (posix.isAbsolute(clean) || clean === '..' || clean.startsWith('../'))
    throw new RepoError(`${CONFIG_PATH}: ${key} must be a path inside the repo`)
  return clean === '.' ? '' : clean
}

function commonParent(dirs: string[]): string {
  const parents = dirs.map(d => d.split('/').slice(0, -1))
  const first = parents[0] ?? []
  let n = 0
  while (n < first.length && parents.every(p => p[n] === first[n])) n++
  return first.slice(0, n).join('/')
}

/**
 * The config of a repo from the text of `.skillsaw/config.json`, or the defaults for null.
 * The folders follow Skillsaw: a kind with no folder goes next to the given ones.
 */
export function configOf(text: string | null): RepoConfig {
  let raw: Record<string, unknown> = {}
  if (text !== null) {
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch (error) {
      throw new RepoError(`${CONFIG_PATH} is not valid JSON: ${(error as Error).message}`)
    }
    if (!isRecord(value)) throw new RepoError(`${CONFIG_PATH} is not valid JSON: not an object`)
    raw = value
  }
  const given = Object.fromEntries(
    Object.entries(isRecord(raw['docs']) ? raw['docs'] : {}).filter(
      (e): e is [string, string] => typeof e[1] === 'string' && e[1] !== '',
    ),
  )
  const set = KIND_NAMES.filter(k => given[k]).map(k => inside(`docs.${k}`, given[k] ?? ''))
  const parent = commonParent(set)
  const docs = Object.fromEntries(
    KIND_NAMES.map(k => {
      const own = given[k]
      if (own) return [k, inside(`docs.${k}`, own)]
      const name = KINDS[k].split('/').at(-1) ?? k
      return [k, parent ? `${parent}/${name}` : KINDS[k]]
    }),
  ) as Record<Kind, string>
  const common = commonParent(Object.values(docs))
  const tree = given['tree'] ? inside('docs.tree', given['tree']) : common || 'docs'
  const tracker = isRecord(raw['tracker']) ? raw['tracker'] : {}
  const pagesUrl = typeof tracker['pagesUrl'] === 'string' ? tracker['pagesUrl'] : ''
  return {
    docs,
    tree,
    pagesUrl: HTTP.test(pagesUrl) ? pagesUrl.replace(/\/+$/, '') : '',
    livery: liveryOf(raw['livery']),
  }
}

/** The files of a repo that its index needs: the pages, tree.json, links.json and the tree page. */
export function keepOf(config: RepoConfig): (path: string) => boolean {
  const tree = new Set(
    [TREE_FILE, LINKS_FILE, 'index.html'].map(name => posix.join(config.tree, name)),
  )
  // The logo of the livery: the index checks it and keeps it (FR-11).
  if (config.livery?.logo) tree.add(config.livery.logo)
  const dirs = new Set(Object.values(config.docs))
  return path => {
    if (tree.has(path)) return true
    if (!path.endsWith('/index.html')) return false
    const folder = posix.dirname(posix.dirname(path))
    return dirs.has(folder === '.' ? '' : folder)
  }
}

// ---- tree.json ----

export interface TreeGroup {
  id: string
  title: string
  summary?: string
}

export interface TreeFile {
  title: string
  owner: string
  groups: TreeGroup[]
  place: Record<string, { group?: string; parent?: string; order?: number }>
  published: Record<string, { url?: string; hash?: string }>
}

/** tree.json, checked as Skillsaw checks it. Throws a RepoError with the problem. */
export function treeOf(text: string, path: string): TreeFile {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    throw new RepoError(`${path} is not valid JSON: ${(error as Error).message}`)
  }
  const fail = (why: string) => new RepoError(`${path}: ${why}`)
  if (!isRecord(value)) throw fail('must be a JSON object')
  const t = {
    title: 'Knowledge base',
    owner: 'skillsaw',
    groups: [],
    place: {},
    published: {},
    ...value,
  } as Record<string, unknown>
  if (typeof t['title'] !== 'string' || typeof t['owner'] !== 'string')
    throw fail('title and owner must be strings')
  const groups = t['groups']
  if (
    !Array.isArray(groups) ||
    !groups.every(g => isRecord(g) && typeof g['id'] === 'string' && typeof g['title'] === 'string')
  )
    throw fail('groups must be a list of { id, title }')
  if (!isRecord(t['place']) || !Object.values(t['place']).every(isRecord))
    throw fail('place must be an object of { group, parent, order }')
  if (!isRecord(t['published']) || !Object.values(t['published']).every(isRecord))
    throw fail('published must be an object of { url, hash }')
  return t as unknown as TreeFile
}

// ---- the pages ----

/** A tracker project of a page: `dd[data-meta=tracker][data-tracker=project]`. */
export interface PageProject {
  title: string
  url: string
}

/** A Skillsaw page of a repo, as `skillsaw tree` reads it. */
export interface RepoPage {
  key: string
  kind: Kind
  path: string
  title: string
  status: string
  state: string
  owner: string
  summary: string
  date: string
  changes: { date: string; author: string; change: string }[]
  cites: string[]
  project: PageProject | null
  sections: IndexSection[]
  html: string
  sha256: string
}

const hasClass = (element: Element, name: string) =>
  (attr(element, 'class') ?? '').split(/\s+/).includes(name)

const all = (root: Node, tag: string, className?: string): Element[] =>
  findElements(root, e => e.tagName === tag && (!className || hasClass(e, className)))

const first = (root: Node, tag: string, className?: string): Element | null =>
  findElement(root, e => e.tagName === tag && (!className || hasClass(e, className)))

const byId = (root: Node, id: string): Element | null =>
  findElement(root, e => attr(e, 'id') === id)

const text = (node: Node | null | undefined): string => (node ? flat(textContent(node)) : '')

const ABBREV = /(?:(?<![\p{L}\p{N}_])\p{L}\.){2,}$/u

/** The first sentence of a text, with at most `limit` characters (Skillsaw `shortSummary`). */
export function shortSummary(value: string, limit = 200): string {
  let out = flat(value)
  for (const m of out.matchAll(/[.!?]["')\]”’»]*(?=\s)|[。！？][」』）]*(?=.)/g)) {
    if (!ABBREV.test(out.slice(0, m.index + 1))) {
      out = out.slice(0, m.index + m[0].length)
      break
    }
  }
  if (out.length <= limit) return out
  const cut = out.slice(0, limit - 1)
  const at = cut.lastIndexOf(' ')
  return (at > 0 ? cut.slice(0, at) : cut).replace(/[,;:]+$/, '') + '…'
}

/** `p.lead`, else the first `p` of `#summary` (Skillsaw `leadSummary`). */
function leadSummary(doc: Node): string {
  const lead = first(doc, 'p', 'lead')
  if (lead) return textContent(lead)
  const summary = byId(doc, 'summary')
  const p = summary ? first(summary, 'p') : null
  return p ? textContent(p) : ''
}

/** Each `main.sheet section[id]` with an `h2` child, in page order. */
export function sectionsOf(doc: Node): IndexSection[] {
  const main = first(doc, 'main', 'sheet') ?? doc
  return all(main, 'section').flatMap(section => {
    const id = attr(section, 'id')
    const h2 = section.childNodes.find(
      (child): child is Element => 'tagName' in child && child.tagName === 'h2',
    )
    return id && h2 ? [{ id, title: text(h2) }] : []
  })
}

/** The key of the page that a relative link of the page at `from` goes to. */
function linkedKey(from: string, href: string, byPath: Map<string, string>): string | undefined {
  if (SCHEME.test(href) || href.startsWith('/')) return undefined
  const path = href.split('#')[0]?.split('?')[0] ?? ''
  if (!path) return undefined
  let to = posix.normalize(posix.join(posix.dirname(from), path))
  if (to.endsWith('/')) to += 'index.html'
  else if (!to.endsWith('.html')) to += '/index.html'
  return byPath.get(to)
}

/**
 * The Skillsaw pages of a repo: each `<docs folder>/<name>/index.html` with an h1, a status and
 * an owner. Another page is left out, as Skillsaw leaves it out.
 */
export function readPages(config: RepoConfig, files: ReadonlyMap<string, Uint8Array>): RepoPage[] {
  const read: { key: string; kind: Kind; path: string; bytes: Uint8Array; doc: Node }[] = []
  for (const kind of KIND_NAMES) {
    const dir = config.docs[kind]
    const prefix = dir ? `${dir}/` : ''
    const names = [...files.keys()]
      .filter(path => path.startsWith(prefix) && path.endsWith('/index.html'))
      .map(path => path.slice(prefix.length, -'/index.html'.length))
      .filter(name => name !== '' && !name.includes('/'))
      .sort((a, b) => a.localeCompare(b))
    for (const name of names) {
      const path = `${prefix}${name}/index.html`
      const bytes = files.get(path)
      if (!bytes) continue
      const doc = parse(new TextDecoder().decode(bytes))
      read.push({ key: `${kind}/${name}`, kind, path, bytes, doc })
    }
  }
  const byPath = new Map(read.map(r => [r.path, r.key]))
  const pages: RepoPage[] = []
  for (const r of read) {
    const cells = all(r.doc, 'dd').filter(dd => attr(dd, 'data-meta'))
    const cell = (name: string) => cells.find(dd => attr(dd, 'data-meta') === name)
    const h1 = first(r.doc, 'h1')
    const status = cell('status')
    const owner = cell('owner')
    if (!h1 || !status || !owner) continue
    const date = text(cell('created') ?? cell('date'))
    const cites = cells
      .filter(dd => attr(dd, 'data-meta') !== 'status')
      .flatMap(dd => all(dd, 'a').map(a => linkedKey(r.path, attr(a, 'href') ?? '', byPath)))
      .filter((k): k is string => !!k && k !== r.key)
    const tracker = cells.find(
      dd => attr(dd, 'data-meta') === 'tracker' && attr(dd, 'data-tracker') === 'project',
    )
    const link = tracker ? all(tracker, 'a').find(a => HTTP.test(attr(a, 'href') ?? '')) : null
    const changelog = byId(r.doc, 'changelog')
    pages.push({
      key: r.key,
      kind: r.kind,
      path: r.path,
      title: text(h1),
      status: text(first(status, 'span', 'tag')),
      state: attr(status, 'data-status') ?? '',
      owner: text(owner),
      summary: shortSummary(leadSummary(r.doc)),
      date: DATE.test(date) ? date : '',
      changes: (changelog ? all(changelog, 'tr') : [])
        .map(tr => all(tr, 'td').map(td => text(td)))
        .filter(c => c.length >= 3)
        .map(([date = '', author = '', change = '']) => ({ date, author, change })),
      cites,
      project: link
        ? { title: text(link) || (attr(link, 'href') ?? ''), url: attr(link, 'href') ?? '' }
        : null,
      sections: sectionsOf(r.doc),
      // Postgres keeps no NUL, and a browser drops it.
      html: new TextDecoder().decode(r.bytes).replaceAll('\0', ''),
      sha256: createHash('sha256').update(r.bytes).digest('hex'),
    })
  }
  return pages
}

// ---- the layout (Skillsaw `layout`) ----

const rank = (p: RepoPage) => RANK[p.kind] ?? 99

function dateOf(p: RepoPage): string {
  if (DATE.test(p.date)) return p.date
  return (
    p.changes
      .map(c => c.date)
      .filter(d => DATE.test(d))
      .sort()[0] ?? '9999-12-31'
  )
}

/** The parent of each page from its links: the oldest cited page of a lower rank. */
function citedParents(pages: Map<string, RepoPage>, also: Map<string, string[]>) {
  const parent = new Map<string, string>()
  for (const p of pages.values()) {
    const candidates = [...new Set(p.cites)]
      .map(k => pages.get(k))
      .filter((c): c is RepoPage => !!c && c.key !== p.key && rank(c) < rank(p))
      .sort(
        (a, b) =>
          dateOf(a).localeCompare(dateOf(b)) || rank(a) - rank(b) || a.key.localeCompare(b.key),
      )
    const top = candidates[0]
    if (!top) continue
    parent.set(p.key, top.key)
    for (const c of candidates.slice(1)) also.set(c.key, [...(also.get(c.key) ?? []), p.key])
  }
  return parent
}

/** The parents: the cited ones, then the parents of `place`. A loop drops its last manual link. */
function parentsOf(list: RepoPage[], file: TreeFile) {
  const pages = new Map(list.map(p => [p.key, p]))
  const also = new Map<string, string[]>()
  const cited = citedParents(pages, also)
  const parent = new Map(cited)
  const manual = new Set<string>()
  for (const [key, place] of Object.entries(file.place)) {
    if (pages.has(key) && place.parent && pages.has(place.parent)) {
      parent.set(key, place.parent)
      manual.add(key)
    }
  }
  for (const start of [...pages.keys()].sort()) {
    for (;;) {
      const path: string[] = []
      let at: string | undefined = start
      while (at !== undefined && !path.includes(at)) {
        path.push(at)
        at = parent.get(at)
      }
      if (at === undefined) break
      const cycle = path.slice(path.indexOf(at))
      const close = [...cycle].reverse().find(k => manual.has(k))
      // A loop with no manual link cannot be: a cited parent has a lower rank. Stop all the same.
      if (close === undefined) {
        parent.delete(at)
        continue
      }
      manual.delete(close)
      const auto = cited.get(close)
      if (auto === undefined) parent.delete(close)
      else parent.set(close, auto)
    }
  }
  return { parent, also }
}

/** The name of a tracker project: its title, or the last part of its URL for a URL title. */
function projectName(p: PageProject): string {
  if (!HTTP.test(p.title)) return p.title
  const last =
    p.url
      .replace(/[?#].*$/, '')
      .replace(/\/+$/, '')
      .split('/')
      .at(-1) ?? ''
  let words: string
  try {
    words = decodeURIComponent(last)
  } catch {
    words = last
  }
  words = words
    .replace(/-[0-9a-f]{6,}$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim()
  return words ? (words[0] ?? '').toUpperCase() + words.slice(1) : p.title
}

const projectId = (name: string) =>
  `project-${name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')}`

export interface TreeNode {
  key: string
  page: RepoPage
  children: TreeNode[]
}

export interface LaidGroup {
  id: string
  title: string
  summary: string
  nodes: TreeNode[]
}

/** The groups of the tree, each with its root pages and their children (Skillsaw `layout`). */
export function layout(list: RepoPage[], file: TreeFile): LaidGroup[] {
  const { parent } = parentsOf(list, file)
  const children = new Map<string, RepoPage[]>()
  const roots: RepoPage[] = []
  for (const p of list) {
    const up = parent.get(p.key)
    if (up === undefined) roots.push(p)
    else children.set(up, [...(children.get(up) ?? []), p])
  }
  const orderOf = (key: string) => {
    const o = file.place[key]?.order
    return typeof o === 'number' && Number.isFinite(o) ? o : Infinity
  }
  const byOrder = (a: RepoPage, b: RepoPage) => {
    const oa = orderOf(a.key)
    const ob = orderOf(b.key)
    return (
      (oa === ob ? 0 : oa < ob ? -1 : 1) ||
      dateOf(a).localeCompare(dateOf(b)) ||
      a.key.localeCompare(b.key)
    )
  }
  const sort = (ps: RepoPage[]) => [...ps].sort(byOrder)
  const node = (p: RepoPage): TreeNode => ({
    key: p.key,
    page: p,
    children: sort(children.get(p.key) ?? []).map(node),
  })
  const known = new Set(file.groups.map(g => g.id))
  const auto = new Map<string, TreeGroup>()
  for (const p of roots)
    if (p.project && !known.has(file.place[p.key]?.group ?? '')) {
      const title = projectName(p.project)
      const id = projectId(title)
      if (!known.has(id)) auto.set(id, { id, title })
    }
  const groupOf = (p: RepoPage) => {
    const g = file.place[p.key]?.group
    if (g && known.has(g)) return g
    if (!p.project) return ''
    const id = projectId(projectName(p.project))
    return known.has(id) || auto.has(id) ? id : ''
  }
  const autos = [...auto.values()].sort((a, b) => a.title.localeCompare(b.title))
  const seen = new Set<string>()
  const groups: LaidGroup[] = []
  for (const g of [...file.groups, ...autos, { id: '', title: NOT_PLACED }]) {
    if (seen.has(g.id)) continue
    seen.add(g.id)
    const nodes = sort(roots.filter(p => groupOf(p) === g.id)).map(node)
    if (nodes.length)
      groups.push({
        id: g.id,
        title: g.title,
        summary: typeof g.summary === 'string' ? g.summary : '',
        nodes,
      })
  }
  return groups
}

// ---- the repo ----

/** A repo of a tenant: its name on GitHub and the slug of its project. */
export interface RepoRef {
  /** `owner/name`. */
  repo: string
  /** The project slug: the first part of each page id. */
  project: string
}

/** The HTML of a page and the file it came from. */
export interface PageSource {
  path: string
  html: string
  sha256: string
}

/** The index of one repo: its project, its pages, their HTML, and links.json. */
export interface RepoIndex {
  project: IndexProject
  pages: IndexPage[]
  sources: Map<string, PageSource>
  links: Record<string, unknown> | null
  /** The livery of the config (FR-11). It is not in the project, which the app gets. */
  livery: RepoLivery | null
  /** The bytes of the logo of the livery, when the file passed `checkLogo`. */
  liveryLogo: Uint8Array | null
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/')

const githubUrl = (repo: string, path: string) =>
  `https://github.com/${encodePath(repo)}${path ? `/tree/HEAD/${encodePath(path)}` : ''}`

/** A project with no pages and a line that says why. */
export function emptyProject(ref: RepoRef, problem: string, config?: RepoConfig): RepoIndex {
  return {
    project: {
      slug: ref.project,
      repo: ref.repo,
      name: ref.repo.split('/').at(-1) ?? ref.repo,
      docs: githubUrl(ref.repo, config?.tree ?? ''),
      pagesUrl: config?.pagesUrl ?? '',
      kb: '',
      problem,
      groups: [],
    },
    pages: [],
    sources: new Map(),
    links: null,
    // The logo file was not read: the livery has no logo.
    livery: config?.livery ? liveryLogoOf(config.livery, null).livery : null,
    liveryLogo: null,
  }
}

const LOGO_TYPES: Record<string, LogoType> = { '.png': 'image/png', '.svg': 'image/svg+xml' }

/**
 * The livery with the hash and the type of its logo file, when the file is there and passes
 * `checkLogo` (DEC-6). Else the livery has a null hash: the team shows its mark.
 */
function liveryLogoOf(
  livery: RepoLivery,
  bytes: Uint8Array | null,
): { livery: RepoLivery; logo: Uint8Array | null } {
  if (!livery.logo) return { livery, logo: null }
  const type = LOGO_TYPES[posix.extname(livery.logo).toLowerCase()]
  const checked = bytes && type ? checkLogo(bytes, type) : null
  if (!bytes || !checked?.ok) return { livery: { ...livery, logoHash: null }, logo: null }
  const logoHash = createHash('sha256').update(bytes).digest('hex')
  return { livery: { ...livery, logoHash, logoType: checked.type }, logo: bytes }
}

/** The problem of a repo with no tree.json. */
export const noTree = (path: string) =>
  `The repo has no Skillsaw knowledge base: there is no ${path}.`

/**
 * The index of a repo from its files (paths with no top folder, as `keepOf` keeps them). A repo
 * with no tree.json has 0 pages and a problem. A bad tree.json gives a RepoError.
 */
export function repoIndex(
  ref: RepoRef,
  config: RepoConfig,
  files: ReadonlyMap<string, Uint8Array>,
): RepoIndex {
  const decode = (path: string) => {
    const bytes = files.get(path)
    return bytes ? new TextDecoder().decode(bytes) : null
  }
  const treePath = posix.join(config.tree, TREE_FILE)
  const treeText = decode(treePath)
  const logo = config.livery
    ? liveryLogoOf(
        config.livery,
        config.livery.logo ? (files.get(config.livery.logo) ?? null) : null,
      )
    : null
  const withLogo = (index: RepoIndex): RepoIndex => ({
    ...index,
    livery: logo?.livery ?? null,
    liveryLogo: logo?.logo ?? null,
  })
  if (treeText === null) return withLogo(emptyProject(ref, noTree(treePath), config))
  const tree = treeOf(treeText, treePath)
  const links = linksOf(decode(posix.join(config.tree, LINKS_FILE)))
  const pagesUrl = config.pagesUrl
  const urlOf = (key: string, path: string) => {
    const url = tree.published[key]?.url
    if (typeof url === 'string' && HTTP.test(url)) return url
    if (pagesUrl) return `${pagesUrl}/${encodePath(path)}`
    return `https://github.com/${ref.repo}/blob/HEAD/${encodePath(path)}`
  }
  const kbPath = posix.join(config.tree, 'index.html')
  const kbFile = decode(kbPath)
  const kbUrl = tree.published[TREE_KEY]?.url
  const kb =
    typeof kbUrl === 'string' && HTTP.test(kbUrl)
      ? kbUrl
      : kbFile?.includes(SKILLSAW_KB) && pagesUrl
        ? `${pagesUrl}/${kbPath}`
        : ''
  const pages: IndexPage[] = []
  const sources = new Map<string, PageSource>()
  const groups = layout(readPages(config, files), tree).map(g => {
    const ids: string[] = []
    const visit = (nodes: TreeNode[], parent: string | null) => {
      for (const n of nodes) {
        const p = n.page
        const id = `${ref.project}/${p.key}`
        ids.push(id)
        pages.push({
          id,
          project: ref.project,
          key: p.key,
          kind: p.kind,
          title: p.title,
          status: p.status,
          state: p.state,
          owner: p.owner,
          summary: p.summary,
          date: p.date,
          url: urlOf(p.key, p.path),
          parent,
          group: g.title,
          sections: p.sections,
          sha256: p.sha256,
          changes: p.changes,
        })
        sources.set(id, { path: p.path, html: p.html, sha256: p.sha256 })
        visit(n.children, id)
      }
    }
    visit(g.nodes, null)
    return { id: g.id, title: g.title, summary: g.summary, pages: ids }
  })
  const name = tree.title && tree.title !== 'Knowledge base' ? tree.title : null
  return {
    project: {
      slug: ref.project,
      repo: ref.repo,
      name: name ?? ref.repo.split('/').at(-1) ?? ref.repo,
      docs: githubUrl(ref.repo, config.tree),
      pagesUrl,
      kb,
      problem: '',
      groups,
    },
    pages,
    sources,
    links,
    livery: logo?.livery ?? null,
    liveryLogo: logo?.logo ?? null,
  }
}

/** links.json (Kiln LinksFile, version 1), or null when it is not there or not version 1. */
function linksOf(text: string | null): Record<string, unknown> | null {
  if (text === null) return null
  try {
    const value: unknown = JSON.parse(text)
    return isRecord(value) && value['version'] === 1 ? value : null
  } catch {
    return null
  }
}
