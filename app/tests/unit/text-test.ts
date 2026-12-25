// The texts for the screen (lib/text.ts).
import { module, test } from 'qunit'
import { cut, initialsOf } from 'kb/lib/text'

module('Unit | text', function () {
  test('a long text is cut at a whole character', function (assert) {
    assert.strictEqual(cut('abcd', 4), 'abcd')
    assert.strictEqual(cut('abcde', 4), 'abcd…')
    assert.strictEqual(cut('abc🎉e', 4), 'abc…', 'an emoji is not cut in half')
    assert.strictEqual(cut('ab🎉e', 4), 'ab🎉…')
  })

  test('the initials are the first characters of the first two words', function (assert) {
    assert.strictEqual(initialsOf('Ana Lima Reis'), 'AL')
    assert.strictEqual(initialsOf('ana'), 'A')
    assert.strictEqual(initialsOf(' ana  lima '), 'AL')
    assert.strictEqual(initialsOf('🎉 Party'), '🎉P', 'an emoji is not cut in half')
    assert.strictEqual(initialsOf('?'), '?')
  })
})
