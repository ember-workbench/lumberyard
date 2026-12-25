// The HTTP answers of the fake server (fake/backend.ts), and the checks of the bodies that it gets.

export function json(body: unknown, status = 200): Response {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/vnd.api+json' },
  })
}

export function error(status: number, detail: string): Response {
  return json({ errors: [{ status: String(status), title: detail, detail }] }, status)
}

/** The JSON object of a request. A body that is not JSON is an empty object. */
export function bodyOf(init: RequestInit): Record<string, unknown> {
  try {
    return JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
  } catch {
    return {}
  }
}

const isPostgresUrl = (url: unknown): boolean =>
  typeof url === 'string' && /^postgres(ql)?:\/\//.test(url)

/** The refusal of a new team database: a provider that is not there, or a bad URL. */
export function databaseRefusal(
  provider: unknown,
  url: unknown,
  databases: boolean | undefined,
): Response | null {
  if (provider === 'neon' || provider === 'supabase')
    return error(422, 'The Neon and Supabase logins come later. Give a URL.')
  if (provider !== 'url' && provider !== 'hosted') return error(422, 'provider is url or hosted.')
  if (databases === false) return error(503, 'Set KB_DATABASE_KEY to link a team database.')
  if (provider === 'url' && !isPostgresUrl(url)) return error(422, 'The URL is not a Postgres URL.')
  return null
}

const PNG = [0x89, 0x50, 0x4e, 0x47]

/** The refusal of a logo: a PNG or an SVG of 256 KB or less, with no script (FR-14, NFR-5). */
export function logoRefusal(bytes: Uint8Array, type: string): Response | null {
  if (bytes.length > 256 * 1024) return error(413, 'Use a file of 256 KB or less.')
  const svg = new TextDecoder().decode(bytes)
  const isPng = type === 'image/png' && PNG.every((byte, i) => bytes[i] === byte)
  const isSvg = type === 'image/svg+xml' && svg.includes('<svg')
  if (!isPng && !isSvg) return error(415, 'Use a PNG or an SVG file.')
  if (isSvg && /<script/i.test(svg))
    return error(422, 'The SVG has a script element. Remove it and upload again.')
  return null
}
