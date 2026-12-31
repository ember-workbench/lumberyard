// Our script in a page, in the sandbox of the frame. The page has a `<base>`, as the server gives it,
// and it does what the runtime of a Skillsaw page does.
import { module, test } from 'qunit'
import { PAGE_SCRIPT } from '../../../server/src/page-script.ts'
import type { Mark, PageState } from 'kb/lib/frame-messages'

const PAGE = `<!doctype html><head><base href="https://files.test/~link/a/"><script>${PAGE_SCRIPT}</script></head>
<main><section id="one"><h2>One <a class="sk-part-link" href="#one">link</a></h2><p>first words</p></section>
<div style="height: 3000px"></div><section id="two"><p>last words</p></section></main>
<script>
const say = () => parent.postMessage({ test: {
  hash: location.hash, entries: history.length, atHome: location.protocol === 'blob:', scroll: scrollY,
  layers: [...CSS.highlights.keys()],
} }, '*')
addEventListener('message', ({ data }) => {
  if (data.run === 'go') history.replaceState(null, '', '#two')
  if (data.run === 'click') document.querySelector('.sk-part-link').click()
  if (data.run === 'top') scrollTo(0, 0)
  if (data.run) setTimeout(say, 50)
})
document.querySelector('main').addEventListener('click', e => {
  e.preventDefault()
  if (location.hash !== '#one') location.replace('#one')
})
</script>`

interface Said {
  hash: string
  entries: number
  atHome: boolean
  scroll: number
  layers: string[]
}

module('Unit | the script in a page', function (hooks) {
  let frame: HTMLIFrameElement
  hooks.beforeEach(async function () {
    frame = document.createElement('iframe')
    frame.sandbox.add('allow-scripts')
    frame.style.height = '300px'
    frame.src = URL.createObjectURL(new Blob([PAGE], { type: 'text/html;charset=utf-8' }))
    const loaded = new Promise(resolve => frame.addEventListener('load', resolve))
    document.querySelector('#ember-testing')?.append(frame)
    await loaded
  })
  hooks.afterEach(() => {
    URL.revokeObjectURL(frame.src)
    frame.remove()
  })

  /** Does one thing in the page, and gives the state of the page after it. */
  const run = (what: string) =>
    new Promise<Said>((resolve, reject) => {
      const end = setTimeout(() => reject(new Error(`no answer after "${what}"`)), 3000)
      const listen = ({ data, source }: MessageEvent<{ test?: Said }>) => {
        if (source !== frame.contentWindow || !data.test) return
        clearTimeout(end)
        window.removeEventListener('message', listen)
        resolve(data.test)
      }
      window.addEventListener('message', listen)
      frame.contentWindow?.postMessage({ run: what }, '*')
    })
  const mark = (id: string, exact: string, look: Mark['look']): Mark => ({
    id,
    section: null,
    exact,
    prefix: '',
    suffix: '',
    look,
  })
  const show = (marks: Mark[], reveal: string | null) => {
    const lumberyard: PageState = { css: '', marks, reveal, shortcuts: [] }
    frame.contentWindow?.postMessage({ lumberyard }, '*')
  }

  // A `#part` is relative to the base, which is not the page. WebKit refuses that URL, and the page
  // then does not scroll. In each browser, a link to a part opens a file that is not there.
  test('a part of the page is a part of the page, and not of its base', async function (assert) {
    const went = await run('go')
    assert.deepEqual([went.hash, went.atHome], ['#two', true])
    const clicked = await run('click')
    assert.deepEqual([clicked.hash, clicked.atHome], ['#one', true])
    // The app has the history: an entry of the page would need one more press of Back.
    assert.strictEqual(clicked.entries, went.entries, 'no entry of the history')
  })

  test('the page scrolls to a thread again, after one that has no text in the page', async function (assert) {
    const marks = [mark('b', 'last words', 'active')]
    show(marks, 'b')
    assert.true((await run('look')).scroll > 0, 'the first time')
    await run('top')
    show(marks, 'b')
    assert.strictEqual((await run('look')).scroll, 0, 'a change of a mark does not scroll')
    show(marks, 'lost')
    show(marks, 'b')
    assert.true((await run('look')).scroll > 0, 'the second time')
  })

  test('the thread in focus is over the other threads', async function (assert) {
    show([mark('a', 'first words', 'active')], 'a')
    show([mark('a', 'first words', 'thread'), mark('b', 'first', 'active')], 'b')
    const { layers } = await run('look')
    assert.deepEqual(layers, ['kb-thread', 'kb-thread-active'])
  })
})
