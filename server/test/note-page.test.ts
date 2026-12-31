// The note page: Yjs updates to Tiptap JSON, to HTML, to a Skillsaw `note` page.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { getSchema } from '@tiptap/core'
import type { JSONContent } from '@tiptap/core'
import { prosemirrorJSONToYDoc } from '@tiptap/y-tiptap'
import { parse } from 'parse5'
import * as Y from 'yjs'
import { toBase64 } from '@dovetail-ts/protocol'
import {
  EXTENSIONS,
  bodyOf,
  escapeHtml,
  noteKey,
  readNotePage,
  renderNotePage,
  slugify,
  splitBody,
} from '../src/note-page.ts'
import type { NotePage } from '../src/note-page.ts'
import { attr, findElement, findElements, pageText, textContent } from '../src/page-text.ts'

const p = (text: string, marks?: JSONContent['marks']): JSONContent => ({
  type: 'paragraph',
  content: [{ type: 'text', text, ...(marks ? { marks } : {}) }],
})
const h = (level: number, text: string): JSONContent => ({
  type: 'heading',
  attrs: { level },
  content: [{ type: 'text', text }],
})
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content })

/** The Yjs updates of a Tiptap document, as the editor of the app makes them. */
export function updatesOf(body: JSONContent): string[] {
  const ydoc = prosemirrorJSONToYDoc(getSchema(EXTENSIONS), body, 'default')
  return [toBase64(Y.encodeStateAsUpdate(ydoc))]
}

const page = (body: JSONContent, change: Partial<NotePage> = {}): NotePage => ({
  id: '0b9f2c1e-4d6a-4c3b-9e8f-1a2b3c4d5e6f',
  title: 'Release plan',
  status: 'draft',
  owner: 'Ana Lima',
  date: '2026-12-01',
  updated: '2026-12-06',
  body,
  changelog: [{ date: '2026-12-06', author: 'Ana Lima', change: 'First version.' }],
  ...change,
})

describe('slugify and noteKey', () => {
  it('make a lower-case ASCII slug', () => {
    assert.equal(slugify('Café & Crème: the plan!', 'x'), 'cafe-creme-the-plan')
    assert.equal(slugify('  --  ', 'section'), 'section')
    assert.equal(slugify('a'.repeat(80), 'x').length, 60)
    assert.equal(noteKey('Release plan', '2026-12-06'), 'notes/2026-12-06-release-plan')
    assert.equal(noteKey('???', '2026-12-06'), 'notes/2026-12-06-note')
  })
})

describe('bodyOf', () => {
  it('gives the Tiptap JSON of the Yjs updates, also of many updates', () => {
    const body = doc(h(2, 'Why'), p('Because.'))
    assert.deepEqual(bodyOf(updatesOf(body)), body)
    const ydoc = new Y.Doc()
    const updates: string[] = []
    ydoc.on('update', (u: Uint8Array) => updates.push(toBase64(u)))
    Y.applyUpdate(
      ydoc,
      Y.encodeStateAsUpdate(
        prosemirrorJSONToYDoc(getSchema(EXTENSIONS), doc(p('One.')), 'default'),
      ),
    )
    Y.applyUpdate(
      ydoc,
      Y.encodeStateAsUpdate(
        prosemirrorJSONToYDoc(getSchema(EXTENSIONS), doc(p('Two.')), 'default'),
      ),
    )
    assert.equal(updates.length, 2)
    assert.equal(bodyOf(updates).content?.length, 2)
    assert.deepEqual(bodyOf([]), { type: 'doc' })
    assert.deepEqual(bodyOf(['']), bodyOf([]), 'an empty update is skipped')
  })
})

describe('splitBody', () => {
  it('takes the lead from the first paragraph, and the rest before the first heading as a Summary', () => {
    const { lead, sections } = splitBody(
      doc(p('The   lead.'), p('More intro.'), h(2, 'Plan'), p('Step one.')),
      'T',
    )
    assert.equal(lead, 'The lead.')
    assert.deepEqual(
      sections.map(s => [s.id, s.title, s.nodes.length]),
      [
        ['summary', 'Summary', 1],
        ['plan', 'Plan', 1],
      ],
    )
  })

  it('starts a section at each h1 and h2, keeps h3 in its section, and gives unique ids', () => {
    const { sections } = splitBody(
      doc(h(1, 'Plan'), h(3, 'Detail'), p('x'), h(2, 'Plan'), h(2, 'Changelog'), h(2, '!!!')),
      'T',
    )
    assert.deepEqual(
      sections.map(s => s.id),
      ['plan', 'plan-2', 'changelog-2', 'section'],
    )
    assert.equal(sections[0]?.nodes.length, 2)
  })

  it('gives a heading with no text the title Section, and a heading with no level a section', () => {
    const { sections } = splitBody(doc({ type: 'heading' }, p('x')), 'T')
    assert.deepEqual(
      sections.map(s => [s.id, s.title, s.nodes.length]),
      [['section', 'Section', 1]],
    )
  })

  it('makes a Summary of a line before the first heading, and none of empty paragraphs', () => {
    const only = (node: JSONContent) => splitBody(doc(p('Lead.'), node), 'T').sections.length
    assert.equal(only({ type: 'horizontalRule' }), 1)
    assert.equal(only(p('  ')), 0)
  })

  it('reads a line break in the lead as a space', () => {
    const [one, two] = [p('One').content ?? [], p('two').content ?? []]
    const lead = { type: 'paragraph', content: [...one, { type: 'hardBreak' }, ...two] }
    assert.equal(splitBody(doc(lead), 'T').lead, 'One two')
  })

  it('uses the title as the lead when the body has no paragraph before a heading', () => {
    const { lead, sections } = splitBody(doc(h(2, 'Only'), p('Text')), 'The  title')
    assert.equal(lead, 'The title')
    assert.deepEqual(
      sections.map(s => s.id),
      ['only'],
    )
  })
})

describe('renderNotePage', () => {
  const body = doc(
    p('We ship in two steps.'),
    h(2, 'Steps'),
    { type: 'bulletList', content: [{ type: 'listItem', content: [p('Step one')] }] },
    p('Read ', [{ type: 'bold' }]),
    h(2, 'Risks'),
    p('Late.'),
  )

  it('fills each part of the Skillsaw page contract', () => {
    const html = renderNotePage(page(body))
    const tree = parse(html)
    const find = (match: Parameters<typeof findElement>[1]) => findElement(tree, match)
    const text = (match: Parameters<typeof findElement>[1]) => {
      const el = find(match)
      return el ? textContent(el).trim() : null
    }
    assert.equal(
      text(e => e.tagName === 'h1'),
      'Release plan',
    )
    const status = find(e => e.tagName === 'dd' && attr(e, 'data-meta') === 'status')
    assert.ok(status)
    assert.equal(attr(status, 'data-status'), 'draft')
    assert.equal(
      textContent(
        findElements(status, e => e.tagName === 'span' && attr(e, 'class') === 'tag')[0] ?? status,
      ),
      'Draft',
    )
    assert.equal(
      text(e => e.tagName === 'dd' && attr(e, 'data-meta') === 'owner'),
      'Ana Lima',
    )
    assert.equal(
      text(e => e.tagName === 'dd' && attr(e, 'data-meta') === 'date'),
      '2026-12-01',
    )
    assert.equal(
      text(e => e.tagName === 'p' && attr(e, 'class') === 'lead'),
      'We ship in two steps.',
    )
    const meta = find(e => e.tagName === 'meta' && attr(e, 'name') === 'note:source')
    assert.equal(meta && attr(meta, 'content'), 'kb:doc:0b9f2c1e-4d6a-4c3b-9e8f-1a2b3c4d5e6f')
    const main = find(e => e.tagName === 'main' && attr(e, 'class') === 'sheet')
    assert.ok(main)
    const sections = findElements(main, e => e.tagName === 'section' && Boolean(attr(e, 'id')))
    assert.deepEqual(
      sections.map(s => attr(s, 'id')),
      ['steps', 'risks', 'changelog'],
    )
    for (const section of sections)
      assert.equal(findElements(section, e => e.tagName === 'h2').length, 1)
    assert.deepEqual(readNotePage(html).changelog, page(body).changelog)
    assert.equal(readNotePage(html).updated, '2026-12-06')
    assert.equal(pageText(html).sections.get('risks'), 'Risks Late.')
  })

  it('escapes each text, and keeps no script link', () => {
    const evil = '<script>alert("x")</script>'
    const html = renderNotePage(
      page(
        doc(
          p(evil),
          h(2, evil),
          p('link', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }]),
        ),
        {
          title: evil,
          owner: evil,
          changelog: [{ date: evil, author: evil, change: evil }],
        },
      ),
    )
    assert.ok(!html.includes('<script>alert'), 'no script from the note')
    assert.ok(!html.includes('javascript:'))
    assert.equal(textContent(findElement(parse(html), e => e.tagName === 'h1') ?? parse('')), evil)
    assert.equal(escapeHtml(`a&b<c>"d'`), 'a&amp;b&lt;c&gt;&quot;d&#39;')
  })

  it('gives the same page for the same note, also at a later time', t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-06T10:00:00.000Z') })
    const first = renderNotePage(page(body))
    t.mock.timers.setTime(Date.parse('2028-01-31T23:59:59.000Z'))
    assert.equal(renderNotePage(page(body)), first)
  })
})
