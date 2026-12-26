// The landing page draws the app and names its parts. Each word here is in the app and on the page,
// so a change of the app that makes the page wrong fails this test, and a change of the page too.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const words = markup =>
  markup
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
const html = readFileSync(join(root, 'docs/site/index.html'), 'utf8')
const page = words(html)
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

test('the share image has the title of the page in its text, and it is in the site', () => {
  const [, title] = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)
  const [, alt] = /property="og:image:alt"\s+content="([^"]*)"/.exec(html)
  const [, file] = /property="og:image" content="[^"]*\/([^"/]+)"/.exec(html)
  assert.ok(
    alt.includes(
      title
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    ),
    alt,
  )
  // The width and the height are in bytes 16 to 23 of a PNG.
  const png = readFileSync(join(root, 'docs/site', file))
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630])
})
