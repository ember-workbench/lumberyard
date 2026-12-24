// The reader of the tarball of a repo (PRD WI-4): the top folder of GitHub, the commit of the
// global header, the long paths, and the limits.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { gzipSync } from 'node:zlib'
import { TarError, untar, untarGzip } from '../src/tarball.ts'
import { tarOf } from './fake-github-app.ts'

const TOP = 'Acme-Labs-widgets-0a1b2c3'
const SHA = '0a1b2c3d4e5f60718293a4b5c6d7e8f901234567'
const LONG = `docs/prd/${'a-very-long-name-'.repeat(6)}x/index.html`

/** A stream that gives the bytes in chunks of `size`. */
async function* chunks(bytes: Uint8Array, size = 100): AsyncIterable<Uint8Array> {
  for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size)
}

const text = (bytes: Uint8Array | undefined) => (bytes ? Buffer.from(bytes).toString() : undefined)

const repo = () =>
  tarOf(
    [
      { path: `${TOP}/`, data: '', type: '5' },
      { path: `${TOP}/README.md`, data: '# Widgets\n' },
      { path: `${TOP}/docs/tree.json`, data: '{"title":"Widgets"}' },
      { path: `${TOP}/docs/adr/0001-x/index.html`, data: '<h1>ADR</h1>' },
      { path: `${TOP}/${LONG}`, data: '<h1>Long</h1>' },
      {
        path: `${TOP}/docs/adr/0002-gnu-${'n'.repeat(90)}/index.html`,
        data: 'gnu',
        longName: 'gnu',
      },
      { path: `${TOP}/docs/big.png`, data: Buffer.alloc(3000, 7) },
    ],
    SHA,
  )

describe('the tarball reader', () => {
  it('keeps the files that it is asked for, with no top folder, and gives the commit', async () => {
    const { files, commit } = await untar(chunks(repo()), {
      keep: path => path.startsWith('docs/') && !path.endsWith('.png'),
    })
    assert.equal(commit, SHA)
    assert.deepEqual(
      [...files.keys()].sort(),
      [
        'docs/adr/0001-x/index.html',
        `docs/adr/0002-gnu-${'n'.repeat(90)}/index.html`,
        LONG,
        'docs/tree.json',
      ].sort(),
    )
    assert.equal(text(files.get('docs/tree.json')), '{"title":"Widgets"}')
    assert.equal(text(files.get(LONG)), '<h1>Long</h1>', 'a long path of a pax header')
    assert.equal(text(files.get(`docs/adr/0002-gnu-${'n'.repeat(90)}/index.html`)), 'gnu')
  })

  it('reads a gzip stream', async () => {
    const stream = new Response(gzipSync(repo())).body
    assert.ok(stream)
    const { files } = await untarGzip(stream, { keep: path => path === 'README.md' })
    assert.equal(text(files.get('README.md')), '# Widgets\n')
  })

  it('skips a file that is larger than the limit', async () => {
    const { files } = await untar(chunks(repo()), { keep: () => true, maxFileBytes: 2000 })
    assert.equal(files.has('docs/big.png'), false)
    assert.equal(files.has('README.md'), true)
  })

  it('stops when the kept files or the whole tarball are too large', async () => {
    await assert.rejects(
      untar(chunks(repo()), { keep: () => true, maxKeptBytes: 1000 }),
      (error: unknown) =>
        error instanceof TarError && error.message === 'The pages of the repo are too large.',
    )
    await assert.rejects(
      untar(chunks(repo()), { keep: () => false, maxTarBytes: 4096 }),
      (error: unknown) =>
        error instanceof TarError && error.message === 'The tarball is too large.',
    )
  })

  it('stops the download when it refuses the tarball, and when it has read the end', async () => {
    let cancelled = 0
    const endless = () =>
      new ReadableStream<Uint8Array>({
        start: controller => controller.enqueue(new Uint8Array(repo())),
        pull: controller => controller.enqueue(new Uint8Array(512)),
        cancel: () => void cancelled++,
      }) as unknown as AsyncIterable<Uint8Array>
    await assert.rejects(untar(endless(), { keep: () => true, maxKeptBytes: 1000 }), TarError)
    assert.equal(cancelled, 1)
    await untar(endless(), { keep: () => true })
    assert.equal(cancelled, 2)
  })

  it('refuses a header with a bad checksum and a tarball that ends too soon', async () => {
    const bad = repo()
    bad[512 * 3 + 10] = 0x41
    await assert.rejects(untar(chunks(bad), { keep: () => true }), TarError)
    const short = repo().subarray(0, 512 * 4 + 100)
    await assert.rejects(untar(chunks(short), { keep: () => true }), TarError)
  })

  it('reads a tarball with no commit and no end blocks', async () => {
    const tar = tarOf([{ path: `${TOP}/a.txt`, data: 'a' }])
    const { files, commit } = await untar(chunks(tar.subarray(0, tar.length - 1024)), {
      keep: () => true,
    })
    assert.equal(commit, null)
    assert.equal(text(files.get('a.txt')), 'a')
  })
})
