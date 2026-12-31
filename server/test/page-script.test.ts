import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { it } from 'node:test'
import { FILE, pageScript } from '../scripts/page-script.ts'

it('has the current script of the frame: run `pnpm page-script` after a change', async () => {
  assert.equal(await readFile(FILE, 'utf8'), await pageScript())
})
