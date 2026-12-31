// A script of the page can send each message, so the app reads them as the text of a stranger.
import { module, test } from 'qunit'
import { pageEvent } from 'kb/lib/frame-messages'

const quote = { exact: 'a', prefix: '', suffix: '' }
const box = { top: 1, bottom: 2, left: 3 }
const selected = { type: 'selected', selection: { section: 's', quote }, box }

module('Unit | frame messages', function () {
  test('gives each event of our script, with its known fields only', function (assert) {
    for (const event of [
      { type: 'loaded' },
      { type: 'unselected' },
      selected,
      { type: 'selected', selection: { section: null, quote: null }, box: null },
      { type: 'moved', box },
      { type: 'moved', box: null },
      { type: 'clicked', ids: ['1', '2'] },
      { type: 'shortcut', key: 'b' },
    ])
      assert.deepEqual(pageEvent({ lumberyard: { ...event, more: 1 } }) as unknown, event)
  })

  test('refuses each other thing', function (assert) {
    for (const event of [
      { type: 'other' },
      { ...selected, selection: { section: 1, quote } },
      { ...selected, selection: { section: 's' } },
      { ...selected, selection: { section: 's', quote: { ...quote, exact: 'a'.repeat(1001) } } },
      { ...selected, selection: { section: 's', quote: { ...quote, prefix: 'a'.repeat(33) } } },
      { ...selected, box: { ...box, top: Infinity } },
      { ...selected, box: { ...box, left: '0; position: fixed' } },
      { type: 'moved' },
      { type: 'clicked', ids: 'all' },
      { type: 'clicked', ids: [{}] },
      { type: 'shortcut', key: 'Enter' },
    ])
      assert.strictEqual(pageEvent({ lumberyard: event }), null, JSON.stringify(event).slice(0, 90))
    for (const data of [null, 'loaded', 1, {}, { lumberyard: 'loaded' }, { skillsawKb: 1 }])
      assert.strictEqual(pageEvent(data), null)
  })
})
