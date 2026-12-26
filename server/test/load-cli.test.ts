// The commands of `pnpm load` (src/load-cli.ts), each in a process of its own.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Kb } from '../src/app.ts'
import { Signer } from '../src/auth.ts'
import type { Db } from '../src/db.ts'
import { testDb } from './helpers.ts'
import { SECRET, testKb } from './kb.ts'

const CLI = fileURLToPath(new URL('../src/load-cli.ts', import.meta.url))
const LOAD_SECRET = 'a-load-secret-with-more-than-32-characters'

let db: Db
let kb: Kb
let origin: string
let dir: string

before(async () => {
  db = await testDb()
  ;({ kb } = await testKb(db, { KB_LOAD_SECRET: LOAD_SECRET, KB_PUBLIC_URL: '' }))
  origin = (await kb.listen(0, '127.0.0.1')).url
  dir = await mkdtemp(join(tmpdir(), 'kb-load-'))
})

after(async () => {
  await kb.close()
  await db.close()
  await rm(dir, { recursive: true })
})

/** Runs the command. The environment has only what a test gives. */
function load(args: string[], env: Record<string, string> = {}) {
  return new Promise<{ code: number; out: string; err: string }>(done => {
    const child = execFile(process.execPath, [CLI, ...args], { env }, (_error, out, err) =>
      done({ code: child.exitCode ?? -1, out, err }),
    )
  })
}

describe('pnpm load', () => {
  it('says how to use it, and what is not set', async () => {
    const usage = await load([])
    assert.equal(usage.code, 1)
    assert.match(usage.err, /^Usage: pnpm load seed \| run \| sessions \| remove/)
    const missing: [string[], string][] = [
      [['seed'], 'Set DATABASE_URL.'],
      [['remove'], 'Set DATABASE_URL.'],
      [['seed', '--origin', origin], 'Set KB_LOAD_SECRET.'],
      [['sessions'], 'Set KB_SECRET.'],
      [['run'], 'Set KB_SECRET.'],
    ]
    for (const [args, message] of missing) {
      const { code, err } = await load(args)
      assert.deepEqual([code, err.trim()], [1, message], args.join(' '))
    }
    const env = { KB_SECRET: SECRET }
    assert.match((await load(['run'], env)).err, /Give --origin/)
    assert.match((await load(['sessions', '--logins', 'ana'], env)).err, /Give --logins and --out/)
    assert.match((await load(['sessions', '--out', 'x'], env)).err, /Give --logins and --out/)
  })

  it('seeds a deploy, writes the sessions, runs the clients and removes the seed', async () => {
    const env = { KB_LOAD_SECRET: LOAD_SECRET, KB_SECRET: SECRET }
    const seed = ['--origin', `${origin}/`, '--prefix', 'cli', '--tenants', '1']
    const wrong = await load(['seed', ...seed], { KB_LOAD_SECRET: 'wrong' })
    assert.equal(wrong.code, 1)
    assert.match(wrong.err, /POST \/api\/load\/seed: 401 /)

    const seeded = await load(['seed', ...seed, '--people', '2'], env)
    assert.equal(seeded.code, 0, seeded.err)
    const answer = JSON.parse(seeded.out) as { tenants: string[]; people: number }
    assert.deepEqual([answer.tenants, answer.people], [['cli-01'], 2])

    const out = join(dir, 'result.json')
    const times = ['--every', '0.05', '--for', '0.2', '--ramp', '0', '--p95', '5000']
    const ran = await load(['run', ...seed, '--people', '2', ...times, '--out', out], env)
    assert.equal(ran.code, 0, ran.out + ran.err)
    assert.match(ran.out, /The load test passed\.\n$/)
    const result = JSON.parse(await readFile(out, 'utf8')) as {
      clients: number
      joined: number
      writes: number
      acked: number
      times: number[]
      writeMs: Record<string, number>
    }
    assert.deepEqual([result.clients, result.joined], [2, 2])
    assert.equal(result.acked, result.writes)
    assert.equal(result.times.length, result.acked)
    assert.equal(result.writeMs['max'], Math.round(Math.max(...result.times)))

    const slow = ['--people', '1', '--every', '0.05', '--for', '0.1', '--ramp', '0', '--p95', '0']
    const failed = await load(['run', ...seed, ...slow], env)
    assert.equal(failed.code, 1)
    assert.match(failed.out, /The load test failed\.\n$/)

    const logins = ['--logins', 'ana, bo']
    assert.equal((await load(['seed', ...seed, ...logins], env)).code, 0)
    const file = join(dir, 'sessions.json')
    const wrote = await load(['sessions', '--prefix', 'cli', ...logins, '--out', file], env)
    assert.match(wrote.out, /^Wrote the sessions of ana, bo in cli-01 to /)
    assert.equal((await stat(file)).mode & 0o777, 0o600, 'only the user reads the file')
    const { org, sessions } = JSON.parse(await readFile(file, 'utf8')) as {
      org: string
      sessions: Record<string, string>
    }
    assert.equal(org, 'cli-01')
    const session = new Signer(SECRET).verify('session', sessions['bo']?.split('=')[1])
    assert.equal(session?.['u'], 'seed:cli-01.bo')

    const removed = await load(['remove', '--origin', origin, '--prefix', 'cli'], env)
    assert.deepEqual(JSON.parse(removed.out), { removed: 1 })
  })
})
