// The bundle of the Vercel Function (server/scripts/vercel-build.mjs). `pnpm test` runs it with
// `node --test scripts/*.test.mjs`. The function has no files of the repo next to it: the bundle
// must load in a folder that has only `index.mjs`.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it } from 'node:test'
import { bundle } from '../server/scripts/vercel-build.mjs'

it('the function loads with no other file of the repo', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'lumberyard-vercel-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'functions', 'index.func', 'index.mjs')
  await bundle(file)
  // With no DATABASE_URL, the entry (server/src/vercel.ts) stops with this message after each
  // module of the bundle loads. Thus the test needs no Postgres.
  const { stderr } = spawnSync(process.execPath, [file], {
    cwd: dir,
    env: { KB_INDEX: 'index.json' },
    encoding: 'utf8',
    timeout: 60_000,
  })
  assert.match(stderr, /Error: Set DATABASE_URL: a function has no disk for PGlite\./)
})
