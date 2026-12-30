// The index of the knowledge base (`index.json`, version 1, CONTRACT.md "The index") and the
// tree that the app shows: projects, then groups, then pages nested by `parent`.

export interface IndexSection {
  id: string
  title: string
}

export interface IndexChange {
  date: string
  author: string
  change: string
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
  changes: IndexChange[]
}

export interface IndexGroup {
  id: string
  title: string
  summary: string
  pages: string[]
}

export interface IndexProject {
  slug: string
  repo: string
  name: string
  docs: string
  pagesUrl: string
  kb: string
  problem: string
  groups: IndexGroup[]
}

export interface KbIndex {
  version: 1
  name: string
  url: string | null
  changed: string
  projects: IndexProject[]
  pages: IndexPage[]
}

/** A page of the tree, with the pages under it. */
export interface TreePage {
  page: IndexPage
  children: TreePage[]
}

export interface TreeGroup {
  id: string
  title: string
  summary: string
  pages: TreePage[]
}

export interface TreeProject {
  project: IndexProject
  groups: TreeGroup[]
  /** The number of pages of the project. */
  count: number
}

/** The id of the group of pages that no group of the project lists. */
export const OTHER_GROUP = '~other'

/**
 * The tree of the index. In each group, a page whose parent is in the same project goes under
 * its parent; the other pages are the roots of the group. Each page shows once.
 */
export function buildTree(index: KbIndex): TreeProject[] {
  return index.projects.map(project => {
    const pages = index.pages.filter(page => page.project === project.slug)
    const nodes = nodesOf(pages)
    const groups = groupsOf(project, pages, nodes)
    return { project, groups: groups.filter(group => group.pages.length > 0), count: pages.length }
  })
}

/** The nodes of the pages of one project, by page id. */
type Nodes = Map<string, TreePage>

/** True when the page goes under its parent: a different page of the same project. */
const isChild = (page: IndexPage, nodes: Nodes) =>
  page.parent !== null && page.parent !== page.id && nodes.has(page.parent)

/** A node for each page, with the nodes of its children. */
function nodesOf(pages: IndexPage[]): Nodes {
  const nodes: Nodes = new Map(pages.map(page => [page.id, { page, children: [] }]))
  for (const page of pages) {
    if (isChild(page, nodes))
      nodes.get(page.parent ?? '')?.children.push(nodes.get(page.id) as TreePage)
  }
  return nodes
}

/** The groups of a project with their root pages, then the group of the pages in no group. */
function groupsOf(project: IndexProject, inProject: IndexPage[], nodes: Nodes): TreeGroup[] {
  const placed = new Set<string>()
  const groups = project.groups.map(({ id, title, summary, pages }) => ({
    id,
    title,
    summary,
    pages: pages.flatMap(page => place(page, nodes, placed)),
  }))
  const rest = inProject.filter(page => !placed.has(page.id) && !isChild(page, nodes))
  if (rest.length) {
    groups.push({
      id: OTHER_GROUP,
      title: groups.length ? 'Other pages' : 'Pages',
      summary: '',
      pages: rest.map(page => nodes.get(page.id) as TreePage),
    })
  }
  return groups
}

/** Places a page that a group lists. Gives its node when it is a new root, else nothing. */
function place(id: string, nodes: Nodes, placed: Set<string>): TreePage[] {
  const node = nodes.get(id)
  if (!node || placed.has(id)) return []
  placed.add(id)
  return isChild(node.page, nodes) ? [] : [node]
}

/** A search document for each page, and for each section of each page. */
export interface SearchDoc {
  id: string
  /** The page id. */
  page: string
  /** The section id, or '' for the page itself. */
  section: string
  title: string
  /** The title of the page, for a section. */
  pageTitle: string
  project: string
  kind: string
  summary: string
}

/** The documents of the Scribe index: one for each page, and one for each section. */
export function searchDocs(index: KbIndex): SearchDoc[] {
  const projects = new Map(index.projects.map(project => [project.slug, project.name]))
  const docs: SearchDoc[] = []
  for (const page of index.pages) {
    const project = projects.get(page.project) ?? page.project
    docs.push({
      id: page.id,
      page: page.id,
      section: '',
      title: page.title,
      pageTitle: page.title,
      project,
      kind: page.kind,
      summary: page.summary,
    })
    for (const section of page.sections) {
      docs.push({
        id: `${page.id}#${section.id}`,
        page: page.id,
        section: section.id,
        title: section.title,
        pageTitle: page.title,
        project,
        kind: page.kind,
        summary: '',
      })
    }
  }
  return docs
}

/** A path without `index.html` and without the slash at its end. */
function trimPath(path: string): string {
  return path
    .replace(/\/index\.html?$/i, '')
    .replace(/\.html?$/i, '')
    .replace(/\/+$/, '')
}

/** The path of a URL to compare: decoded, with `trimPath`. A bad escape stays as it is. */
function pathOf(url: URL): string {
  try {
    return trimPath(decodeURI(url.pathname))
  } catch {
    return trimPath(url.pathname)
  }
}

const NO_HOST = 'kb.invalid'

/**
 * The id of the page that a link of a page goes to, or null. A link in a page in the frame can
 * be a path of the server (`/api/orgs/<org>/pages/<page id>`, or `/api/pages/<page id>` of the
 * configured team), a path that ends with the key of a page (the frame resolves a relative link
 * against the path of its page), or the public URL of a page.
 * `from` is the page of the link: a key of its own project wins.
 */
export function pageIdAt(index: KbIndex, link: string, from?: string): string | null {
  const url = parse(link, `http://${NO_HOST}/`)
  if (!url) return null
  return url.host === NO_HOST ? pageAtPath(index, pathOf(url), from) : publicPage(index, url)
}

/** The URL of a link, or null when it is not a URL. */
function parse(link: string, base: string): URL | null {
  try {
    return new URL(link, base)
  } catch {
    return null
  }
}

/** The page with this public URL (or this URL in a local build), or null. */
function publicPage(index: KbIndex, url: URL): string | null {
  const path = pathOf(url)
  for (const page of index.pages) {
    const own = parse(page.url, index.url ?? `http://${NO_HOST}/`)
    if (own?.host === url.host && pathOf(own) === path) return page.id
  }
  return null
}

/** The page of a path with no host, or null. `from` is the page of the link. */
function pageAtPath(index: KbIndex, path: string, from?: string): string | null {
  const byId = new Map(index.pages.map(page => [page.id, page]))
  // A path of the server: `/api/orgs/<org>/pages/<page id>` or `/api/pages/<page id>`. A host app
  // can have a prefix before it.
  const served = /\/api\/(?:orgs\/[^/]+\/)?pages\/(.+)$/.exec(path)?.[1]
  if (served && byId.has(served)) return served
  // A path that ends with the key of a page.
  const project = from ? byId.get(from)?.project : undefined
  const matches = index.pages.filter(page => path === page.key || path.endsWith(`/${page.key}`))
  const same = matches.find(page => page.project === project)
  return (same ?? matches[0])?.id ?? null
}
