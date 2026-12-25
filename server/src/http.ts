// The helpers of the routes: the JSON:API answers, the check of a bearer secret, and the read of
// a body with a limit.
import { createHash, timingSafeEqual } from 'node:crypto'
import type { Context } from 'hono'
import { JSON_API, apiError } from './jsonapi.ts'

type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 415 | 422 | 500 | 502 | 503

/** The JSON:API answer of an error. */
export const fail = (c: Context, status: ErrorStatus, title: string, detail?: string) =>
  c.json({ errors: [apiError(status, title, detail)] }, status, { 'content-type': JSON_API })

/** A JSON:API answer. */
export const answer = (c: Context, body: object, status: 200 | 202 | 422 = 200) =>
  c.json(body, status, { 'content-type': JSON_API })

/** True when two secrets are the same, in a time that does not tell where they differ. */
function sameSecret(given: string, wanted: string): boolean {
  const digest = (text: string) => createHash('sha256').update(text).digest()
  return timingSafeEqual(digest(given), digest(wanted))
}

/** True when the request has the bearer token `secret`. */
export const hasSecret = (c: Context, secret: string): boolean =>
  sameSecret(c.req.header('authorization') ?? '', `Bearer ${secret}`)

/**
 * The body of a request, or null when it has more than `max` bytes. It stops at the limit while
 * it reads, so a body with no `content-length` cannot fill the memory.
 */
export async function readLimited(request: Request, max: number): Promise<Uint8Array | null> {
  if (Number(request.headers.get('content-length') ?? 0) > max) return null
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of request.body ?? []) {
    size += chunk.length
    if (size > max) return null
    chunks.push(chunk)
  }
  return new Uint8Array(Buffer.concat(chunks))
}
