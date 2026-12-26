// The list of the pages on the home page: the filters with their counts, and a section for each
// project with a row for each page. Plain functions on the tree of the index (`kb-index.ts`).
import type { IndexPage, TreeGroup, TreePage, TreeProject } from './kb-index.ts'

/** A filter of the list. */
export interface PageFilter {
  id: string
  label: string
  /** True for a filter by kind: a phone has no room for it. */
  byKind: boolean
  matches: (page: IndexPage) => boolean
}

const byState = (id: string, label: string): PageFilter => ({
  id,
  label,
  byKind: false,
  matches: page => page.state === id,
})

const byKind = (id: string, label: string): PageFilter => ({
  id,
  label,
  byKind: true,
  matches: page => page.kind === id,
})

const ALL: PageFilter = { id: 'all', label: 'All', byKind: false, matches: () => true }

const FILTERS: readonly PageFilter[] = [
  ALL,
  byState('draft', 'Drafts'),
  byState('accepted', 'Accepted'),
  byKind('prd', 'PRDs'),
  byKind('adr', 'ADRs'),
]

/** The filter with this id, or the filter that shows each page. */
export const filterOf = (id: string): PageFilter => FILTERS.find(f => f.id === id) ?? ALL

/** The filters that have a page, with the number of their pages. */
export function filtersOf(pages: IndexPage[]): { filter: PageFilter; count: number }[] {
  return FILTERS.map(filter => ({ filter, count: pages.filter(filter.matches).length })).filter(
    ({ count }) => count > 0,
  )
}

/** The states of a page that is finished: its board end is dark. */
const FINISHED = new Set(['accepted', 'current', 'shipped', 'done'])

/** One row of the list: a page. */
export interface PageRow {
  page: IndexPage
  /** What the page is about: its summary, or the page that it is a part of. */
  about: string
  finished: boolean
}

export interface PageRowGroup {
  id: string
  /** The title of the group, or '' when the head of the section has it. */
  title: string
  rows: PageRow[]
}

/** One project of the list. */
export interface PageSection {
  slug: string
  name: string
  /** `Codegen, 2 pages`, or `3 groups, 12 pages`. */
  about: string
  groups: PageRowGroup[]
}

/** `text` with no full stop at its end, when it is one sentence. */
export const oneLine = (text: string): string =>
  /[.!?]\s/.test(text) ? text : text.replace(/\.$/, '')

const plural = (n: number, one: string): string => (n === 1 ? `1 ${one}` : `${n} ${one}s`)

/** The rows of a page and of the pages under it. */
function rowsOf(node: TreePage, parent?: IndexPage): PageRow[] {
  const { page, children } = node
  const about = page.summary ? oneLine(page.summary) : parent ? `Part of ${parent.title}` : ''
  return [
    { page, about, finished: FINISHED.has(page.state) },
    ...children.flatMap(child => rowsOf(child, page)),
  ]
}

function groupOf(group: TreeGroup, filter: PageFilter): PageRowGroup {
  const rows = group.pages.flatMap(node => rowsOf(node)).filter(row => filter.matches(row.page))
  return { id: group.id, title: group.title, rows }
}

function sectionOf({ project, groups }: TreeProject, filter: PageFilter): PageSection {
  const shown = groups.map(group => groupOf(group, filter)).filter(group => group.rows.length > 0)
  const [first] = shown
  const count = shown.reduce((sum, group) => sum + group.rows.length, 0)
  const one = first && shown.length === 1
  return {
    slug: project.slug,
    name: project.name,
    about: `${one ? first.title : plural(shown.length, 'group')}, ${plural(count, 'page')}`,
    groups: one ? [{ ...first, title: '' }] : shown,
  }
}

/** A section for each project that has a page of the filter. */
export function sectionsOf(tree: TreeProject[], filter: PageFilter): PageSection[] {
  return tree.map(entry => sectionOf(entry, filter)).filter(section => section.groups.length > 0)
}

/** `3 pages in 2 projects`. */
export function summaryOf(pages: IndexPage[]): string {
  const projects = new Set(pages.map(page => page.project)).size
  return `${plural(pages.length, 'page')} in ${plural(projects, 'project')}`
}

/** The last day with a change, and how many pages changed on it, or null with no change. */
export function lastChange(pages: IndexPage[]): { date: string; pages: string } | null {
  const dates = pages.flatMap(page => page.changes.map(change => change.date)).sort()
  const date = dates[dates.length - 1]
  if (!date) return null
  const count = pages.filter(page => page.changes.some(change => change.date === date)).length
  return { date, pages: plural(count, 'page') }
}
