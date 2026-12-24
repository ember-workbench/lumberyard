// A reader of the tarball of a repo (`GET /repos/{owner}/{repo}/tarball`, PRD WI-4): a gzip tar
// stream. It keeps only the files that `keep` names, so a large repo costs time but not memory.
// GitHub puts each file in one top folder (`<owner>-<repo>-<sha>/`): the paths here have no top
// folder. The global pax header of GitHub has the commit SHA (`comment`).

/** The files of a tarball, by path, and the commit of the global header. */
export interface Untarred {
  files: Map<string, Uint8Array>
  commit: string | null
}

export interface UntarOptions {
  /** True for each path (with no top folder) that the reader keeps. */
  keep(path: string): boolean
  /** The largest file that the reader keeps. A larger one is skipped. Default 10 MB. */
  maxFileBytes?: number
  /** The most bytes of all the kept files. More is an error. Default 64 MB. */
  maxKeptBytes?: number
  /** The most bytes of the tar stream (after gzip). More is an error. Default 1 GB. */
  maxTarBytes?: number
}

/** A tarball that the reader refuses: it is not a tar, or it is too large. */
export class TarError extends Error {}

const BLOCK = 512

/** Reads exact counts of bytes from a stream of chunks. */
class Bytes {
  readonly #chunks: AsyncIterator<Uint8Array>
  #buffer: Buffer = Buffer.alloc(0)
  #total = 0
  readonly #max: number

  constructor(source: AsyncIterable<Uint8Array>, max: number) {
    this.#chunks = source[Symbol.asyncIterator]()
    this.#max = max
  }

  /** `n` bytes, or null at the end of the stream. A part of `n` bytes is an error. */
  async read(n: number): Promise<Buffer | null> {
    while (this.#buffer.length < n) {
      const next = await this.#chunks.next()
      if (next.done) {
        if (this.#buffer.length === 0) return null
        throw new TarError('The tarball ends in the middle of a file.')
      }
      this.#total += next.value.length
      if (this.#total > this.#max) throw new TarError('The tarball is too large.')
      this.#buffer = Buffer.concat([this.#buffer, next.value])
    }
    const out = this.#buffer.subarray(0, n)
    this.#buffer = this.#buffer.subarray(n)
    return out
  }

  /** Stops the stream: a stream of `fetch` else keeps its connection. */
  async stop(): Promise<void> {
    await this.#chunks.return?.()
  }

  /** Skips `n` bytes. */
  async skip(n: number): Promise<void> {
    let left = n
    while (left > 0) {
      const part = Math.min(left, 1024 * 1024)
      if ((await this.read(part)) === null) throw new TarError('The tarball ends too soon.')
      left -= part
    }
  }
}

const text = (block: Buffer, start: number, length: number): string => {
  const raw = block.subarray(start, start + length)
  const end = raw.indexOf(0)
  return raw.subarray(0, end < 0 ? raw.length : end).toString('utf8')
}

/** A number field: octal text, or base 256 when the first bit is set. */
function numberOf(block: Buffer, start: number, length: number): number {
  const raw = block.subarray(start, start + length)
  if ((raw[0] ?? 0) & 0x80) {
    let value = (raw[0] ?? 0) & 0x7f
    for (let i = 1; i < raw.length; i++) value = value * 256 + (raw[i] ?? 0)
    return value
  }
  const digits = text(block, start, length).trim()
  if (digits === '') return 0
  if (!/^[0-7]+$/.test(digits)) throw new TarError('The tarball has a bad header.')
  return parseInt(digits, 8)
}

/** The records of a pax header: `<length> <key>=<value>\n`. */
function paxOf(body: Buffer): Map<string, string> {
  const records = new Map<string, string>()
  let at = 0
  while (at < body.length) {
    const space = body.indexOf(0x20, at)
    if (space < 0) break
    const length = Number(body.subarray(at, space).toString('ascii'))
    if (!Number.isInteger(length) || length <= 0) break
    const record = body.subarray(space + 1, at + length - 1).toString('utf8')
    const equals = record.indexOf('=')
    if (equals > 0) records.set(record.slice(0, equals), record.slice(equals + 1))
    at += length
  }
  return records
}

/** The path with no top folder, or null for the top folder itself. */
function inner(path: string): string | null {
  const clean = path.replace(/^\.\//, '')
  const at = clean.indexOf('/')
  if (at < 0) return null
  const rest = clean.slice(at + 1)
  return rest === '' ? null : rest
}

const padded = (size: number) => Math.ceil(size / BLOCK) * BLOCK

/** Reads a tar stream (not gzip). */
export async function untar(
  source: AsyncIterable<Uint8Array>,
  options: UntarOptions,
): Promise<Untarred> {
  const maxFile = options.maxFileBytes ?? 10 * 1024 * 1024
  const maxKept = options.maxKeptBytes ?? 64 * 1024 * 1024
  const bytes = new Bytes(source, options.maxTarBytes ?? 1024 * 1024 * 1024)
  try {
    return await readEntries(bytes, options, { maxFile, maxKept })
  } finally {
    await bytes.stop()
  }
}

async function readEntries(
  bytes: Bytes,
  options: UntarOptions,
  { maxFile, maxKept }: { maxFile: number; maxKept: number },
): Promise<Untarred> {
  const files = new Map<string, Uint8Array>()
  let commit: string | null = null
  let kept = 0
  let nextPath: string | null = null
  let nextSize: number | null = null
  for (;;) {
    const header = await bytes.read(BLOCK)
    if (header === null || header.every(b => b === 0)) break
    let sum = 0
    for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : (header[i] ?? 0)
    if (sum !== numberOf(header, 148, 8)) throw new TarError('The tarball has a bad header.')
    const type = String.fromCharCode(header[156] ?? 0)
    const size = nextSize ?? numberOf(header, 124, 12)
    const prefix = text(header, 345, 155)
    const name = nextPath ?? (prefix ? `${prefix}/${text(header, 0, 100)}` : text(header, 0, 100))
    nextPath = null
    nextSize = null
    if (type === 'x' || type === 'g' || type === 'L') {
      if (size > 1024 * 1024) throw new TarError('The tarball has a header that is too large.')
      const body = (await bytes.read(padded(size)))?.subarray(0, size)
      if (!body) throw new TarError('The tarball ends too soon.')
      if (type === 'L') {
        nextPath = text(body, 0, body.length)
        continue
      }
      const records = paxOf(body)
      if (type === 'g') {
        commit = records.get('comment') ?? commit
        continue
      }
      nextPath = records.get('path') ?? null
      const paxSize = records.get('size')
      nextSize = paxSize !== undefined && /^\d+$/.test(paxSize) ? Number(paxSize) : null
      continue
    }
    const path = inner(name)
    const isFile = type === '0' || type === '\0' || type === '7'
    if (isFile && path !== null && size <= maxFile && options.keep(path)) {
      const body = await bytes.read(padded(size))
      if (!body) throw new TarError('The tarball ends too soon.')
      kept += size
      if (kept > maxKept) throw new TarError('The pages of the repo are too large.')
      files.set(path, new Uint8Array(body.subarray(0, size)))
    } else {
      await bytes.skip(padded(size))
    }
  }
  return { files, commit }
}

/** Reads a gzip tar stream. */
export function untarGzip(
  source: ReadableStream<Uint8Array>,
  options: UntarOptions,
): Promise<Untarred> {
  const tar = source.pipeThrough(
    new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>,
  )
  return untar(tar as unknown as AsyncIterable<Uint8Array>, options)
}
