// A note as a Skillsaw `note` page (CONTRACT.md, "Publish a note"): the Yjs updates of the note
// give the Tiptap JSON, StarterKit gives the HTML, and the page frame is the frame of the other
// Skillsaw pages. Each text is escaped. Each h2 section gets a stable id from its title.
import { getSchema } from '@tiptap/core'
import type { JSONContent } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { renderToHTMLString } from '@tiptap/static-renderer/pm/html-string'
import { yXmlFragmentToProseMirrorRootNode } from '@tiptap/y-tiptap'
import * as Y from 'yjs'
import { fromBase64 } from '@dovetail-ts/protocol'
import { normalizeText } from './anchor.ts'
import { findElement, findElements, attr, textContent } from './page-text.ts'
import { parse } from 'parse5'
import type { DocumentStatus } from './types.ts'

/** The extensions of the editor of the app. */
export const EXTENSIONS = [StarterKit]
const schema = getSchema(EXTENSIONS)

/** The Tiptap JSON of the Yjs updates (base64) of a note. `field` is the root of Tiptap. */
export function bodyOf(updates: string[], field = 'default'): JSONContent {
  const doc = new Y.Doc()
  for (const update of updates) if (update) Y.applyUpdate(doc, fromBase64(update))
  // A round trip through JSON gives plain objects (ProseMirror gives attrs with no prototype).
  const json: unknown = yXmlFragmentToProseMirrorRootNode(
    doc.getXmlFragment(field),
    schema,
  ).toJSON()
  return JSON.parse(JSON.stringify(json)) as JSONContent
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** The text of a node: its text and the text of its children. */
export function textOf(node: JSONContent): string {
  if (node.type === 'hardBreak') return ' '
  return (node.text ?? '') + (node.content ?? []).map(textOf).join('')
}

/** True when the body has text. */
export const hasText = (body: JSONContent) => textOf(body).trim() !== ''

/** A lower-case ASCII slug: letters, digits and hyphens, at most `max` characters. */
export function slugify(text: string, fallback: string, max = 60): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, max)
    .replace(/^-+|-+$/g, '')
  return slug || fallback
}

/** The Skillsaw key of a note: `notes/<yyyy-mm-dd>-<slug>`. The file is `docs/<key>/index.html`. */
export const noteKey = (title: string, date: string) => `notes/${date}-${slugify(title, 'note')}`

export interface ChangeRow {
  date: string
  author: string
  change: string
}

const STATUS_LABELS: Record<DocumentStatus, string> = {
  draft: 'Draft',
  'in-review': 'In review',
  current: 'Current',
  superseded: 'Superseded',
}

export interface NotePage {
  /** The id of the document: `<meta name="note:source" content="kb:doc:<id>">`. */
  id: string
  title: string
  status: DocumentStatus
  owner: string
  /** The date of the note (yyyy-mm-dd): the day it was made. */
  date: string
  /** The day of this publish (yyyy-mm-dd). */
  updated: string
  body: JSONContent
  /** Each row of the changelog, the oldest first. */
  changelog: ChangeRow[]
}

interface Section {
  id: string
  title: string
  nodes: JSONContent[]
}

const isSectionHeading = (node: JSONContent) =>
  node.type === 'heading' && Number(node.attrs?.['level'] ?? 1) <= 2

/** Gives each section an id from its title that no other section of the page has. */
function sectionIds(): (title: string) => string {
  const used = new Set(['changelog'])
  return title => {
    const base = slugify(title, 'section')
    let candidate = base
    for (let n = 2; used.has(candidate); n++) candidate = `${base}-${n}`
    used.add(candidate)
    return candidate
  }
}

/** One section for each section heading. The first of `nodes` is a section heading. */
function headedSections(nodes: JSONContent[], id: (title: string) => string): Section[] {
  const sections: Section[] = []
  for (const node of nodes) {
    if (isSectionHeading(node)) {
      const title = normalizeText(textOf(node)) || 'Section'
      sections.push({ id: id(title), title, nodes: [] })
    } else sections.at(-1)?.nodes.push(node)
  }
  return sections
}

const isShown = (node: JSONContent) => textOf(node).trim() !== '' || node.type === 'horizontalRule'

/** The lead (the first paragraph before the first section) and the sections of the body. */
export function splitBody(body: JSONContent, title: string): { lead: string; sections: Section[] } {
  const nodes = body.content ?? []
  const first = nodes.findIndex(isSectionHeading)
  const intro = first === -1 ? nodes : nodes.slice(0, first)
  const leadAt = intro.findIndex(n => n.type === 'paragraph' && textOf(n).trim() !== '')
  const rest = intro.filter((n, i) => i !== leadAt)
  const id = sectionIds()
  const summary = rest.some(isShown) ? [{ id: id('Summary'), title: 'Summary', nodes: rest }] : []
  return {
    lead: normalizeText(leadAt === -1 ? title : textOf(intro[leadAt] ?? {})),
    sections: [...summary, ...(first === -1 ? [] : headedSections(nodes.slice(first), id))],
  }
}

const html = (nodes: JSONContent[]) =>
  nodes.length === 0
    ? ''
    : renderToHTMLString({ extensions: EXTENSIONS, content: { type: 'doc', content: nodes } })

const e = escapeHtml

const headerHtml = (page: NotePage, lead: string) => `<header>
  <div class="overline">Note</div>
  <h1>${e(page.title)}</h1>
  <p class="lead">${e(lead)}</p>
  <dl class="meta">
    <div><dt>Status</dt><dd data-meta="status" data-status="${e(page.status)}"><span class="tag">${e(STATUS_LABELS[page.status])}</span></dd></div>
    <div><dt>Owner</dt><dd data-meta="owner">${e(page.owner)}</dd></div>
    <div><dt>Date</dt><dd data-meta="date"><time>${e(page.date)}</time></dd></div>
    <div><dt>Updated</dt><dd data-meta="updated"><time>${e(page.updated)}</time></dd></div>
  </dl>
</header>`

const sectionHtml = (s: Section) =>
  `<section id="${e(s.id)}">\n  <h2>${e(s.title)}</h2>\n  ${html(s.nodes)}\n</section>\n`

const rowHtml = (r: ChangeRow) =>
  `      <tr><td class="num">${e(r.date)}</td><td>${e(r.author)}</td><td>${e(r.change)}</td></tr>`

/**
 * The HTML of the note page. A publish compares it with the file in git, so each character
 * counts: another space makes a new commit.
 */
export function renderNotePage(page: NotePage): string {
  const { lead, sections } = splitBody(page.body, page.title)
  return `<!doctype html>
<meta charset="utf-8">
<title>${e(page.title)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="note:source" content="kb:doc:${e(page.id)}">
<!-- skillsaw:style --><!-- /skillsaw:style -->

<div class="shell">
<nav class="toc" aria-label="Contents"></nav>
<main class="sheet">

${headerHtml(page, lead)}

${sections.map(sectionHtml).join('\n')}
<section id="changelog">
  <h2>Changelog</h2>
  <div class="table-wrap"><table>
    <thead><tr><th>Date</th><th>Author</th><th>Change</th></tr></thead>
    <tbody>
${page.changelog.map(rowHtml).join('\n')}
    </tbody>
  </table></div>
</section>

<p class="foot">Lumberyard wrote this page from a note. Git is the source of truth: the app does not write over a change in git.</p>
</main>
</div>
<!-- skillsaw:script --><!-- /skillsaw:script -->
`
}

/** The changelog rows and the updated date of a note page that is in git now. */
export function readNotePage(text: string): { changelog: ChangeRow[]; updated: string } {
  const document = parse(text)
  const changelog = findElement(
    document,
    el => el.tagName === 'section' && attr(el, 'id') === 'changelog',
  )
  const rows = (changelog ? findElements(changelog, el => el.tagName === 'tr') : [])
    .map(tr =>
      findElements(tr, el => el.tagName === 'td').map(td => normalizeText(textContent(td))),
    )
    .filter(cells => cells.length >= 3)
    .map(([date, author, change]) => ({
      date: date ?? '',
      author: author ?? '',
      change: change ?? '',
    }))
  const updated = findElement(
    document,
    el => el.tagName === 'dd' && attr(el, 'data-meta') === 'updated',
  )
  return { changelog: rows, updated: updated ? normalizeText(textContent(updated)) : '' }
}
