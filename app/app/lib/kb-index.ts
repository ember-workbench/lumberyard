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
  const byId = new Map(index.pages.map(page => [page.id, page]))
  return index.projects.map(project => {
    const pages = index.pages.filter(page => page.project === project.slug)
    const nodes = new Map(pages.map(page => [page.id, { page, children: [] } as TreePage]))
    const isChild = (page: IndexPage) =>
      page.parent !== null && page.parent !== page.id && nodes.has(page.parent)
    for (const page of pages) {
      if (isChild(page)) nodes.get(page.parent ?? '')?.children.push(nodes.get(page.id) as TreePage)
    }
    const placed = new Set<string>()
    const groups: TreeGroup[] = []
    for (const group of project.groups) {
      const roots: TreePage[] = []
      for (const id of group.pages) {
        const page = byId.get(id)
        if (!page || placed.has(id) || page.project !== project.slug) continue
        placed.add(id)
        if (!isChild(page)) roots.push(nodes.get(id) as TreePage)
      }
      groups.push({ id: group.id, title: group.title, summary: group.summary, pages: roots })
    }
    const rest = pages.filter(page => !placed.has(page.id) && !isChild(page))
    if (rest.length) {
      groups.push({
        id: OTHER_GROUP,
        title: groups.length ? 'Other pages' : 'Pages',
        summary: '',
        pages: rest.map(page => nodes.get(page.id) as TreePage),
      })
    }
    return { project, groups: groups.filter(group => group.pages.length > 0), count: pages.length }
  })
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
  let url: URL
  try {
    url = new URL(link, `http://${NO_HOST}/`)
  } catch {
    return null
  }
  const path = pathOf(url)
  // The public URL of a page (or its URL in a local build).
  if (url.host !== NO_HOST) {
    for (const page of index.pages) {
      let own: URL
      try {
        own = new URL(page.url, index.url ?? `http://${NO_HOST}/`)
      } catch {
        continue
      }
      if (own.host === url.host && pathOf(own) === path) return page.id
    }
    return null
  }
  const byId = new Map(index.pages.map(page => [page.id, page]))
  // A path of the server: `/api/orgs/<org>/pages/<page id>` or `/api/pages/<page id>`.
  const served = /^\/api\/(?:orgs\/[^/]+\/)?pages\/(.+)$/.exec(path)?.[1]
  if (served && byId.has(served)) return served
  // A path that ends with the key of a page.
  const project = from ? byId.get(from)?.project : undefined
  const matches = index.pages.filter(page => path === page.key || path.endsWith(`/${page.key}`))
  const same = matches.find(page => page.project === project)
  return (same ?? matches[0])?.id ?? null
}
