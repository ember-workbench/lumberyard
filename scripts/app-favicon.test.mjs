// The app page links its favicon. `pnpm test` runs it with `node --test scripts/*.test.mjs`.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { it } from 'node:test'

const APP = new URL('../app/', import.meta.url)

it('the app page links the favicon, and the file is in app/public', () => {
  const html = readFileSync(new URL('index.html', APP), 'utf8')
  const link = html.match(/<link[^>]*rel="icon"[^>]*>/)
  assert.ok(link, 'app/index.html has no <link rel="icon">')
  const href = link[0].match(/href="\/([^"]+)"/)?.[1]
  assert.ok(href, 'the icon link has no root href')
  assert.ok(existsSync(new URL(`public/${href}`, APP)), `app/public/${href} does not exist`)
})
