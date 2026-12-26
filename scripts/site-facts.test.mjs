// The landing page draws the app and names its parts. Each word here is in the app and on the page,
// so a change of the app that makes the page wrong fails this test, and a change of the page too.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const words = html =>
  html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
const page = words(readFileSync(join(root, 'docs/site/index.html'), 'utf8'))
const source = readdirSync(join(root, 'app/app'), { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && /\.g?ts$/.test(entry.name))
  .map(entry => readFileSync(join(entry.parentPath, entry.name), 'utf8'))
  .join('\n')

for (const label of ['Pages', 'Comments', 'Notes', 'Inbox', 'Open the published page'])
  test(`"${label}" is in the app and on the landing page`, () => {
    assert.ok(source.includes(label), 'the app')
    assert.ok(page.includes(label), 'the page')
  })

test('the landing page names no part of the old layout', () => {
  assert.doesNotMatch(page, /top bar|the bell/i)
  assert.doesNotMatch(source, /kb\.viewer-v2/)
})
