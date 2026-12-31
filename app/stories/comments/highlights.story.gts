// The highlights of the threads in the text of a page (the CSS Custom Highlight API): the open
// threads, the thread in focus, and the text of a new thread. The DOM of the text does not change.
// In the app they paint the page in the frame; here they paint a copy of a section.
import { modifier } from 'ember-modifier'
import { createStoryProps } from '@jig-ts/ember'
import { highlightCss } from 'kb/lib/highlights'
import { paint } from '../../frame/highlights.ts'

const props = createStoryProps({
  active: {
    type: 'select',
    label: 'Thread in focus',
    options: ['none', 'the same contract', 'committed'] as const,
    defaultValue: 'committed',
  },
  draft: { type: 'boolean', label: 'A new thread', defaultValue: true },
})

const THREADS = ['the same contract', 'The generated files are committed.']
const DRAFT = 'the schemas, the enums and the validators'
// In a constant, so the format of the template does not break the text of the draft range.
const SUMMARY = `The client and the server read the same contract. Codegen reads it and writes ${DRAFT}.`

/** The range of the first `text` in `root`. */
function rangeOf(root: Element, text: string): Range | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = (node as Text).data.indexOf(text)
    if (at === -1) continue
    const range = document.createRange()
    range.setStart(node, at)
    range.setEnd(node, at + text.length)
    return range
  }
  return null
}

const ranges = (root: Element, texts: string[]) =>
  texts.map(text => rangeOf(root, text)).filter((range): range is Range => range !== null)

const highlights = modifier((element: HTMLElement, [active, draft]: [string, boolean]) => {
  const focused = THREADS.find(text => active !== 'none' && text.includes(active))
  paint({
    thread: ranges(
      element,
      THREADS.filter(text => text !== focused),
    ),
    active: focused ? ranges(element, [focused]) : [],
    draft: draft ? ranges(element, [DRAFT]) : [],
  })
  return () => paint({})
})

export const story = { name: 'Comments/Highlights', props, parameters: { order: 5 } }

export const template = <template>
  <style>
    {{(highlightCss)}}
  </style>
  <article
    style='max-width: 40rem; padding: 1.5rem; background: var(--background); color: var(--foreground); line-height: 1.7'
    {{highlights props.active props.draft}}
  >
    <section id='summary'>
      <h2>Summary</h2>
      <p>{{SUMMARY}}</p>
    </section>
    <section id='goals'>
      <h2>Goals</h2>
      <p>One contract for each record. The generated files are committed.</p>
    </section>
  </article>
</template>
