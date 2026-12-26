// The one format of the dates (lib/time.ts): relative up to a week, then `Nov 20`.
import { module, test } from 'qunit'
import { changedLabel, dateLabel } from 'kb/lib/time'

const NOW = new Date(2026, 11, 26, 12, 0).getTime()
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const before = (ms: number) => dateLabel(new Date(NOW - ms).toISOString(), NOW)

module('Unit | time', function () {
  test('a time is relative up to a week, then it is the date', function (assert) {
    assert.strictEqual(before(20_000), 'just now')
    assert.strictEqual(before(5 * MINUTE), '5 min ago')
    assert.strictEqual(before(3 * HOUR), '3 h ago')
    assert.strictEqual(before(DAY), '1 d ago')
    assert.strictEqual(before(7 * DAY), '7 d ago')
    assert.strictEqual(before(8 * DAY), 'Dec 18')
    assert.strictEqual(before(36 * DAY), 'Nov 20')
    assert.strictEqual(before(400 * DAY), 'Nov 21, 2025', 'another year has its year')
  })

  test('a day of the index has no hours', function (assert) {
    const day = (iso: string) => dateLabel(iso, NOW)
    assert.strictEqual(day('2026-12-26'), 'today')
    assert.strictEqual(day('2026-12-25'), 'yesterday')
    assert.strictEqual(day('2026-12-19'), '7 d ago')
    assert.strictEqual(day('2026-12-18'), 'Dec 18')
    assert.strictEqual(day('2026-11-20'), 'Nov 20')
    assert.strictEqual(day('2026-12-27'), 'Dec 27', 'a day to come')
  })

  test('a record with no time is new, and a time to come is now', function (assert) {
    assert.strictEqual(dateLabel(undefined, NOW), 'just now')
    assert.strictEqual(dateLabel('soon', NOW), 'just now')
    assert.strictEqual(before(-HOUR), 'just now')
  })

  test('a sentence has "on" before a date only', function (assert) {
    assert.strictEqual(changedLabel('2026-11-20', NOW), 'changed on Nov 20')
    assert.strictEqual(changedLabel('2026-12-24', NOW), 'changed 2 d ago')
    assert.strictEqual(changedLabel('2026-12-26', NOW), 'changed today')
  })
})
