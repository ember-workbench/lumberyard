// The anchor rule of the contract (CONTRACT.md, "comment-thread"). The first modules are the tests
// of server/src/anchor.ts and server/src/page-text.ts (server/test/anchor.test.ts), ported as they
// are: the app and the server must agree. The last modules test the app side: a selection in the
// page of the frame, and a highlight in it, when the frame text is not the HTML text.
import { module, test } from 'qunit'
import {
  CONTEXT,
  MAX_EXACT,
  NOT_IN_PAGE,
  TOO_LONG,
  anchorOfSelection as anchorOfText,
  anchorText,
  findAnchor,
  isLost,
  normalizeText,
  pageText,
  placeAnchor as placeInText,
  quoteOf,
  sameAtEnd,
  sameAtStart,
} from 'kb/lib/anchor'
import type { Anchor, PageText } from 'kb/lib/anchor'
import { anchorElement, rangeIn, selectionOf, spanOf, textMap } from '../../frame/anchor.ts'

/** A selection in the frame, then its anchor in the app. */
function anchorOfSelection(range: Range, page: PageText, hash: string) {
  const selection = selectionOf(range)
  return selection && anchorOfText(selection, page, hash)
}

/** The place of an anchor in the app, then its range in the frame. */
function placeAnchor(anchor: Anchor, page: PageText | null, doc: Document) {
  const { lost, start, quote } = placeInText(anchor, page)
  return { lost, start, range: quote && rangeIn(doc, anchor.section, quote) }
}

const anchor = (
  exact: string,
  prefix = '',
  suffix = '',
  section: string | null = null,
): Anchor => ({
  section,
  exact,
  prefix,
  suffix,
  pageHash: 'h',
})

module('Unit | anchor | normalizeText', function () {
  test('changes each run of whitespace to one space and trims', function (assert) {
    assert.strictEqual(normalizeText('  a\n\n  b\t c  '), 'a b c')
  })

  test('counts the no-break space and other Unicode spaces as whitespace, as \\s does', function (assert) {
    assert.strictEqual(normalizeText('a  b c'), 'a b c')
  })

  test('gives an empty string for whitespace only', function (assert) {
    assert.strictEqual(normalizeText(' \n\t '), '')
  })
})

module('Unit | anchor | quoteOf', function () {
  const text = 'The quick brown fox jumps over the lazy dog, and the dog does not move at all.'

  test('takes the exact text and the 32 characters on each side', function (assert) {
    const start = text.indexOf('lazy dog')
    const q = quoteOf(text, { start, end: start + 'lazy dog'.length })
    assert.strictEqual(q.exact, 'lazy dog')
    assert.strictEqual(q.prefix, text.slice(start - CONTEXT, start))
    assert.strictEqual(q.prefix.length, CONTEXT)
    assert.strictEqual(q.suffix, text.slice(start + 8, start + 8 + CONTEXT))
  })

  test('takes fewer characters at the start and at the end of the text', function (assert) {
    const q = quoteOf('abc def', { start: 0, end: 3 })
    assert.deepEqual(q, { exact: 'abc', prefix: '', suffix: ' def' })
    const r = quoteOf('abc def', { start: 4, end: 7 })
    assert.deepEqual(r, { exact: 'def', prefix: 'abc ', suffix: '' })
  })

  test('refuses an empty range, a range out of the text and a selection that is too long', function (assert) {
    assert.throws(() => quoteOf('abc', { start: 1, end: 1 }), RangeError)
    assert.throws(() => quoteOf('abc', { start: 2, end: 9 }), RangeError)
    const long = 'x'.repeat(MAX_EXACT + 1)
    assert.throws(() => quoteOf(long, { start: 0, end: long.length }), RangeError)
    assert.strictEqual(quoteOf(long, { start: 1, end: long.length }).exact.length, MAX_EXACT)
  })
})

module('Unit | anchor | sameAtEnd and sameAtStart', function () {
  test('count the same characters from the end and from the start', function (assert) {
    assert.strictEqual(sameAtEnd('hello world', 'big world'), 6)
    assert.strictEqual(sameAtEnd('abc', 'xyz'), 0)
    assert.strictEqual(sameAtStart('world peace', 'world war'), 6)
    assert.strictEqual(sameAtStart('', 'abc'), 0)
  })
})

module('Unit | anchor | findAnchor', function () {
  test('finds prefix + exact + suffix', function (assert) {
    const text = 'one two three two four'
    assert.deepEqual(findAnchor(text, anchor('two', 'three ', ' four')), { start: 14, end: 17 })
  })

  test('finds exact alone when the context changed', function (assert) {
    const text = 'Alpha beta gamma.'
    assert.deepEqual(findAnchor(text, anchor('beta', 'NEW CONTEXT ', ' OTHER')), {
      start: 6,
      end: 10,
    })
  })

  test('takes the occurrence whose prefix and suffix match the most characters', function (assert) {
    const text = 'see the cat. A big cat sat. The small cat ran.'
    // The prefix matches "small " at the third cat, the suffix " ran" too.
    const found = findAnchor(text, anchor('cat', 'The tiny small ', ' ran away'))
    assert.deepEqual(found, { start: text.lastIndexOf('cat'), end: text.lastIndexOf('cat') + 3 })
    // Only the suffix tells the second cat.
    const second = findAnchor(text, anchor('cat', 'zzz', ' sat'))
    assert.deepEqual(second, { start: text.indexOf('cat sat'), end: text.indexOf('cat sat') + 3 })
  })

  test('takes the first occurrence on a tie', function (assert) {
    const text = 'x a y a z'
    assert.deepEqual(findAnchor(text, anchor('a', 'q', 'q')), { start: 2, end: 3 })
  })

  test('finds an overlapping occurrence', function (assert) {
    const text = 'aaa b'
    assert.deepEqual(findAnchor(text, anchor('aa', '', ' b')), { start: 1, end: 3 })
  })

  test('gives null when exact is not in the text, or is empty', function (assert) {
    assert.strictEqual(findAnchor('abc', anchor('zzz')), null)
    assert.strictEqual(findAnchor('abc', anchor('')), null)
  })

  test('finds again an anchor that quoteOf made, for each occurrence', function (assert) {
    const text = normalizeText('The plan. The plan is good. The plan is late. The plan.')
    for (let at = text.indexOf('The plan'); at !== -1; at = text.indexOf('The plan', at + 1)) {
      const range = { start: at, end: at + 'The plan'.length }
      assert.deepEqual(findAnchor(text, quoteOf(text, range)), range)
    }
  })
})

module('Unit | anchor | anchorText and isLost', function () {
  const page = {
    main: 'All the text. Summary text here.',
    sections: new Map([['summary', 'Summary text here.']]),
  }

  test('gives the section text, main for null, and an empty text for a section that is gone', function (assert) {
    assert.strictEqual(anchorText(page, 'summary'), 'Summary text here.')
    assert.strictEqual(anchorText(page, null), page.main)
    assert.strictEqual(anchorText(page, 'gone'), '')
  })

  test('is lost only when exact is not in its section', function (assert) {
    assert.false(isLost(page, anchor('text here', 'x', 'y', 'summary')))
    assert.true(isLost(page, anchor('All the text', '', '', 'summary')))
    assert.false(isLost(page, anchor('All the text', '', '', null)))
    assert.true(isLost(page, anchor('text', '', '', 'gone')))
  })
})

module('Unit | anchor | pageText', function () {
  const html = `<!doctype html><title>T</title>
  <nav>Not in main</nav>
  <main class="sheet">
    <header><h1>Title &amp; more</h1></header>
    <section id="summary">
      <h2>Summary</h2>
      <p>The   first
         line.<!-- a comment --></p>
      <script type="text/x-mermaid">flowchart LR
        A --> B</script>
      <template><p>Not text</p></template>
    </section>
    <section id="summary"><h2>Second with the same id</h2></section>
    <section><h2>No id</h2></section>
    <section id="outer"><h2>Outer</h2><section id="inner"><h2>Inner</h2><p>deep</p></section></section>
  </main>`

  test('gives the normalized textContent of main and of each section with an id', function (assert) {
    const text = pageText(html)
    assert.strictEqual(
      text.sections.get('summary'),
      'Summary The first line. flowchart LR A --> B',
      'script text is in textContent, comments and templates are not',
    )
    // As in the browser: no space comes between two tags with no whitespace between them.
    assert.strictEqual(text.sections.get('outer'), 'OuterInnerdeep')
    assert.strictEqual(text.sections.get('inner'), 'Innerdeep')
    assert.true(text.main.startsWith('Title & more Summary The first line.'))
    assert.false(text.main.includes('Not in main'))
    assert.strictEqual(text.sections.size, 3)
  })

  test('uses body when the page has no main', function (assert) {
    assert.strictEqual(pageText('<p>Only  <b>body</b></p>').main, 'Only body')
  })
})

// ---------- the app side ----------

/** A page document with `main` and its sections, from HTML. */
function page(html: string): Document {
  return new DOMParser().parseFromString(
    `<!doctype html><body><main>${html}</main></body>`,
    'text/html',
  )
}

/** The HTML text of a page, as `pageText` gives it for the same HTML. */
function text(html: string): ReturnType<typeof pageText> {
  return pageText(`<!doctype html><body><main>${html}</main></body>`)
}

/** A range over the `n`th occurrence (from 0) of `needle` in the text nodes of `element`. */
function rangeOver(element: Element, needle: string, n = 0): Range {
  const doc = element.ownerDocument
  const walker = doc.createTreeWalker(element, 4)
  let seen = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const data = (node as Text).data
    for (let at = data.indexOf(needle); at !== -1; at = data.indexOf(needle, at + 1)) {
      if (seen++ === n) {
        const range = doc.createRange()
        range.setStart(node, at)
        range.setEnd(node, at + needle.length)
        return range
      }
    }
  }
  throw new Error(`No occurrence ${n} of ${needle}.`)
}

function sectionIn(doc: Document, id: string): Element {
  const section = anchorElement(doc, id)
  if (!section) throw new Error(`No section ${id}.`)
  return section
}

module('Unit | anchor | the page in the frame', function () {
  test('the text map of an element is its normalized textContent', function (assert) {
    const doc = page(`
      <section id="s">
        <h2>Title</h2>
        <p>One   <em>two</em>
           three</p>
        <p>four</p>
        <script>var x = 1</script>
      </section>`)
    const section = sectionIn(doc, 's')
    const map = textMap(section)
    assert.strictEqual(map.text, normalizeText(section.textContent ?? ''))
    assert.strictEqual(map.text, 'Title One two three four var x = 1')
    assert.strictEqual(map.positions.length, map.text.length)
    // Two blocks with no whitespace between them join, as in textContent.
    const joined = page('<section id="j"><h2>A</h2><p>b</p></section>')
    assert.strictEqual(textMap(sectionIn(joined, 'j')).text, 'Ab')
  })

  test('the span of a selection has no whitespace at its ends, and stops at the element', function (assert) {
    const doc = page(`
      <section id="a"> <h2>A</h2> <p>End of the first section. </p> </section>
      <section id="b"> <h2>B</h2> <p>Start of the second.</p> </section>`)
    const first = sectionIn(doc, 'a')
    const map = textMap(first)
    const range = doc.createRange()
    const from = rangeOver(first, 'first section')
    const to = rangeOver(sectionIn(doc, 'b'), 'Start')
    range.setStart(from.startContainer, from.startOffset - 1)
    range.setEnd(to.endContainer, to.endOffset)
    const span = spanOf(map, range)
    assert.strictEqual(map.text.slice(span.start, span.end), 'first section.')
  })
})

module('Unit | anchor | a selection gets its anchor from the HTML text', function () {
  const html = `
    <section id="summary">
      <h2>Summary</h2>
      <p>The queue keeps each write. The queue sends each write.</p>
      <pre class="mermaid">flowchart LR
        q[Write queue] --> s[Sync server]</pre>
    </section>
    <section id="other"> <h2>Other</h2> <p>The queue is here too.</p> </section>`

  /** The same page, as its scripts changed it: a button in each heading, a diagram drawn. */
  function live(): Document {
    const doc = page(html)
    for (const h2 of doc.querySelectorAll('section > h2')) h2.append(' Share')
    const pre = doc.querySelector('pre.mermaid')
    const drawn = doc.createElement('div')
    drawn.textContent = 'Write queue → Sync server'
    pre?.replaceWith(drawn)
    return doc
  }

  test('prefix and suffix come from the HTML text, and the selection picks the occurrence', function (assert) {
    const doc = live()
    const summary = sectionIn(doc, 'summary')
    const raw = text(html)
    const second = anchorOfSelection(rangeOver(summary, 'The queue', 1), raw, 'hash-1')
    assert.deepEqual(second, {
      anchor: {
        section: 'summary',
        exact: 'The queue',
        prefix: 'Summary The queue keeps each write. '.slice(-CONTEXT),
        suffix: ' sends each write. flowchart LR ',
        pageHash: 'hash-1',
      },
      problem: null,
    })
    // In the frame, the text before the first occurrence is "Summary Share ".
    const first = anchorOfSelection(rangeOver(summary, 'The queue', 0), raw, 'hash-1')
    assert.strictEqual(first?.anchor?.prefix, 'Summary ')
    assert.strictEqual(first?.anchor?.suffix, ' keeps each write. The queue sen')
  })

  test('a selection across elements and line breaks gives one exact text', function (assert) {
    const source = `<section id="s">
      <h2>S</h2>
      <p>First <strong>bold
      part</strong> and</p>
      <p>next paragraph</p>
    </section>`
    const doc = page(source)
    const section = sectionIn(doc, 's')
    const range = doc.createRange()
    range.setStart(rangeOver(section, 'bold').startContainer, 0)
    range.setEnd(rangeOver(section, 'next').startContainer, 4)
    const found = anchorOfSelection(range, text(source), 'h')
    assert.strictEqual(found?.anchor?.exact, 'bold part and next')
    assert.strictEqual(found?.anchor?.prefix, 'S First ')
    assert.strictEqual(found?.anchor?.suffix, ' paragraph')
  })

  test('text that is not in the HTML (a drawn diagram, a button) gets no anchor', function (assert) {
    const doc = live()
    const summary = sectionIn(doc, 'summary')
    const raw = text(html)
    assert.deepEqual(anchorOfSelection(rangeOver(summary, 'queue → Sync'), raw, 'h'), {
      anchor: null,
      problem: NOT_IN_PAGE,
    })
    assert.strictEqual(
      anchorOfSelection(rangeOver(summary, 'Share'), raw, 'h')?.problem,
      NOT_IN_PAGE,
    )
  })

  test('a selection outside the sections is anchored in main, and one outside main has none', function (assert) {
    const source = '<h1>Title words</h1> <section id="s"> <h2>S</h2> <p>Body.</p> </section>'
    const doc = page(source)
    const main = doc.querySelector('main')
    if (!main) throw new Error('No main.')
    const found = anchorOfSelection(rangeOver(main, 'Title'), text(source), 'h')
    assert.deepEqual(found?.anchor, {
      section: null,
      exact: 'Title',
      prefix: '',
      suffix: ' words S Body.',
      pageHash: 'h',
    })
    const outside = doc.createElement('p')
    outside.textContent = 'Footer'
    doc.body.append(outside)
    assert.strictEqual(anchorOfSelection(rangeOver(doc.body, 'Footer'), text(source), 'h'), null)
  })

  test('a selection of more than 1000 characters gets no anchor', function (assert) {
    const long = 'word '.repeat(250)
    const source = `<section id="s"><p>${long}</p></section>`
    const doc = page(source)
    const p = doc.querySelector('p')
    if (!p) throw new Error('No p.')
    const range = doc.createRange()
    range.selectNodeContents(p)
    assert.strictEqual(anchorOfSelection(range, text(source), 'h')?.problem, TOO_LONG)
  })
})

module('Unit | anchor | a thread is placed with the HTML text, then in the frame', function () {
  const html = `
    <section id="s">
      <h2>Plan</h2>
      <p>The plan is good. The plan is late.</p>
      <pre class="mermaid">The plan</pre>
    </section>`

  test('the occurrence of the HTML text is the one that is painted', function (assert) {
    // In the frame, a drawn diagram has "The plan" before the text, and the heading a button.
    const doc = page(html)
    const section = sectionIn(doc, 's')
    section.querySelector('h2')?.append(' Share The plan')
    const raw = text(html)
    const late = { ...anchor('The plan', 'Plan The plan is good. ', ' is late. The plan', 's') }
    const place = placeAnchor(late, raw, doc)
    assert.false(place.lost)
    assert.strictEqual(place.start, raw.sections.get('s')?.indexOf('The plan is late'))
    const range = place.range
    assert.strictEqual(range?.toString(), 'The plan')
    assert.strictEqual(
      range?.startContainer.textContent?.indexOf('The plan is late'),
      range?.startOffset,
    )
  })

  test('a text that is not in the HTML is lost, even when the frame shows it', function (assert) {
    const doc = page(html)
    sectionIn(doc, 's').append('A drawn label')
    const place = placeAnchor(anchor('A drawn label', '', '', 's'), text(html), doc)
    assert.deepEqual(place, { lost: true, start: null, range: null })
  })

  test('with no HTML text yet, the anchor is looked for in the frame only', function (assert) {
    const doc = page(html)
    const place = placeAnchor(anchor('is late', '', '', 's'), null, doc)
    assert.false(place.lost)
    assert.strictEqual(place.range?.toString(), 'is late')
  })

  test('an anchor is found again when the whitespace of the page changed', function (assert) {
    const before =
      '<section id="s"> <h2>S</h2> <p>Keep each write in the queue until the server answers.</p> </section>'
    const doc = page(before)
    const found = anchorOfSelection(
      rangeOver(sectionIn(doc, 's'), 'in the queue'),
      text(before),
      'h',
    )
    const made = found?.anchor
    if (!made) throw new Error('No anchor.')
    const after = `<section id="s">
      <h2>S</h2>
      <p>Keep each   write
         in   the
         queue until the server answers.</p></section>`
    const place = placeAnchor(made, text(after), page(after))
    assert.strictEqual(normalizeText(place.range?.toString() ?? ''), 'in the queue')
  })
})
