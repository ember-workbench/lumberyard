// The livery of a team (PRD Re-skin and Team Livery, FR-10 to FR-15). The effective livery is
// the team livery, else the livery of the first repo of the team by name that has one, else the
// Lumberyard default (FR-11).
import { tenantDb } from './db.ts'
import type { Db } from './db.ts'
import type { JsonApiError, Resource } from '@dovetail-ts/protocol'
import { apiError, isObject } from './jsonapi.ts'
import { NAME_MAX, NAME_REFUSED } from './repo-index.ts'
import type { RepoLivery } from './repo-index.ts'
import type { Tenant } from './tenants.ts'

/** The colours of the Lumberyard livery. */
export const DEFAULT_LIVERY = {
  name: 'Lumberyard',
  accent: '#8a5a2b',
  accentDark: '#d9a46c',
  paper: '#f4f3f0',
} as const

/** The livery that an owner saved for the team: a row of `tenant_livery`. */
export interface TeamLivery {
  name: string
  mark: string
  accent: string
  accentDark: string
  paper: string
  /** The SHA-256 of the logo, in hex, or null for no logo. */
  logoHash: string | null
}

/** The livery that the app shows, and where it comes from. */
export interface Livery extends TeamLivery {
  source: 'team' | 'repo' | 'default'
  /** The repo of a `repo` livery, as `owner/name`. */
  sourceRepo: string | null
}

/** Reads the team livery. Before the table exists (WI-8), the resolver has none. */
export interface LiveryReader {
  get(tenantId: string): Promise<TeamLivery | null>
}

/** One to three capital letters or digits from a name: the first letters of its words. */
export function markOf(name: string): string {
  const words = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
  const [first, second] = words
  if (!first) return 'LY'
  return (second ? `${first[0]}${second[0]}` : first.slice(0, 2)).toUpperCase()
}

export class LiveryResolver {
  readonly #db: Db
  readonly #store: LiveryReader | undefined

  /** `db` is the shared database as the system: the repos of a tenant are in it. */
  constructor(db: Db, store?: LiveryReader) {
    this.#db = db
    this.#store = store
  }

  async effective(tenant: Tenant): Promise<Livery> {
    const team = await this.#store?.get(tenant.id)
    if (team) return { ...team, source: 'team', sourceRepo: null }
    const { rows } = await tenantDb(this.#db, tenant.id).query<{
      repo: string
      livery: RepoLivery | null
    }>(
      `select repo, built->'livery' as livery from tenant_repos
       where jsonb_typeof(built->'livery') = 'object' order by repo`,
    )
    const first = rows[0]
    if (!first?.livery)
      return {
        ...DEFAULT_LIVERY,
        mark: markOf(tenant.account),
        logoHash: null,
        source: 'default',
        sourceRepo: null,
      }
    return repoLivery(first.livery, first.repo, tenant)
  }
}

/** The livery of a repo, with the default for each value that it does not have. */
function repoLivery(livery: RepoLivery, repo: string, tenant: Tenant): Livery {
  const { accent, accentDark, logoHash = null } = livery
  const name = livery.name ?? tenant.account
  return {
    name,
    mark: markOf(name),
    // A repo colour with too little contrast (FR-13) gives the default colour.
    accent: passes(accent, '#ffffff') ? accent : DEFAULT_LIVERY.accent,
    accentDark: passes(accentDark, DARK_SURFACE) ? accentDark : DEFAULT_LIVERY.accentDark,
    paper: DEFAULT_LIVERY.paper,
    // The index checked the logo file and keeps it in `tenant_repos.livery_logo`.
    logoHash,
    source: 'repo',
    sourceRepo: repo,
  }
}

/** True when a colour is set and has the contrast of FR-13 on `surface`. */
const passes = (colour: string | undefined, surface: string): colour is string =>
  colour !== undefined && contrast(colour, surface) >= MIN_CONTRAST

/**
 * The values of a new team row from the effective livery, through the checks of a save. When a
 * value fails, the row takes the default livery with the mark of the team.
 */
export function checkedRowOf(livery: Livery, tenant: Tenant): LiveryInput {
  const { name, mark, accent, accentDark, paper } = livery
  const checked = checkLivery({ name, mark, accent, accentDark, paper })
  return Array.isArray(checked) ? { ...DEFAULT_LIVERY, mark: markOf(tenant.account) } : checked
}

/** The JSON:API resource of a livery. `base` is `/api/orgs/<org>` or `/api`. */
export function liveryResource(slug: string, livery: Livery, base: string): Resource {
  const { logoHash, ...rest } = livery
  return {
    type: 'livery',
    id: slug,
    attributes: { ...rest, logoUrl: logoHash ? `${base}/livery/logo/${logoHash}` : null },
  }
}

/** The values of a team livery that an owner sends, with no logo. */
export type LiveryInput = Omit<TeamLivery, 'logoHash'>

/** The table `tenant_livery`. Each query runs as the tenant, so row-level security applies. */
export class LiveryStore implements LiveryReader {
  readonly #db: Db

  /** `db` is the shared database as the system. */
  constructor(db: Db) {
    this.#db = db
  }

  async get(tenantId: string): Promise<TeamLivery | null> {
    const { rows } = await tenantDb(this.#db, tenantId).query<{
      name: string
      mark: string
      accent: string
      accent_dark: string
      paper: string
      logo_hash: string | null
    }>('select name, mark, accent, accent_dark, paper, logo_hash from tenant_livery')
    const row = rows[0]
    if (!row) return null
    return {
      name: row.name,
      mark: row.mark,
      accent: row.accent,
      accentDark: row.accent_dark,
      paper: row.paper,
      logoHash: row.logo_hash,
    }
  }

  /** Writes the values of the team livery. A logo that the team has stays. */
  async save(tenantId: string, livery: LiveryInput, userId: string): Promise<void> {
    await tenantDb(this.#db, tenantId).query(
      `insert into tenant_livery (name, mark, accent, accent_dark, paper, updated_by)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (tenant_id) do update
         set name = excluded.name, mark = excluded.mark, accent = excluded.accent,
             accent_dark = excluded.accent_dark, paper = excluded.paper,
             updated_by = excluded.updated_by, updated_at = now()`,
      [livery.name, livery.mark, livery.accent, livery.accentDark, livery.paper, userId],
    )
  }

  /**
   * Writes the logo of the team. A team with no team livery gets one with the values of
   * `livery` (the effective livery), so the logo has a row.
   */
  async saveLogo(
    tenantId: string,
    logo: { bytes: Uint8Array; type: string; hash: string },
    livery: LiveryInput,
    userId: string,
  ): Promise<void> {
    await tenantDb(this.#db, tenantId).query(
      `insert into tenant_livery
         (name, mark, accent, accent_dark, paper, logo, logo_type, logo_hash, updated_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (tenant_id) do update
         set logo = excluded.logo, logo_type = excluded.logo_type, logo_hash = excluded.logo_hash,
             updated_by = excluded.updated_by, updated_at = now()`,
      [
        livery.name,
        livery.mark,
        livery.accent,
        livery.accentDark,
        livery.paper,
        logo.bytes,
        logo.type,
        logo.hash,
        userId,
      ],
    )
  }

  /**
   * The logo with this hash: the logo of the team livery, or the logo of a repo livery that the
   * index checked (FR-11). Null when the team has neither.
   */
  async logo(tenantId: string, hash: string): Promise<{ bytes: Uint8Array; type: string } | null> {
    const db = tenantDb(this.#db, tenantId)
    const team = await db.query<{ logo: Uint8Array; logo_type: string }>(
      'select logo, logo_type from tenant_livery where logo_hash = $1',
      [hash],
    )
    const repo = team.rows[0]
      ? []
      : (
          await db.query<{ logo: Uint8Array; logo_type: string }>(
            `select livery_logo as logo, built->'livery'->>'logoType' as logo_type
             from tenant_repos
             where livery_logo is not null and built->'livery'->>'logoHash' = $1
             order by repo limit 1`,
            [hash],
          )
        ).rows
    const row = team.rows[0] ?? repo[0]
    // pg gives a Buffer and PGlite a Uint8Array: the answer is a Uint8Array for both.
    return row ? { bytes: new Uint8Array(row.logo), type: row.logo_type } : null
  }

  /** Deletes the logo. The team livery stays. */
  async deleteLogo(tenantId: string): Promise<void> {
    await tenantDb(this.#db, tenantId).query(
      'update tenant_livery set logo = null, logo_type = null, logo_hash = null, updated_at = now()',
    )
  }

  /** Deletes the team livery and its logo. */
  async delete(tenantId: string): Promise<void> {
    await tenantDb(this.#db, tenantId).query('delete from tenant_livery')
  }
}

// ---- the checks of a save (FR-10, FR-13) ----

const COLOUR = /^#[0-9a-f]{6}$/i
const MARK = /^[A-Za-z0-9]{1,3}$/
/** The least contrast of an accent (WCAG 2.2 AA, normal text). */
export const MIN_CONTRAST = 4.5
/** The dark surface of the app, under the dark accent. */
export const DARK_SURFACE = '#1f1f23'
/** The lightest text on the paper (`--ly-muted`). The text and the ink are darker. */
export const MUTED_TEXT = '#5b5b5b'

/** The relative luminance of a `#rrggbb` colour (WCAG 2.2). */
function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map(i => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** The contrast ratio of two `#rrggbb` colours, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05)
}

/** The fields of a colour, each with the surface or the text that it must contrast with (FR-13). */
const COLOUR_RULES = [
  { field: 'accent', other: '#ffffff', has: 'The accent has', against: 'on white' },
  {
    field: 'accentDark',
    other: DARK_SURFACE,
    has: 'The dark accent has',
    against: `on ${DARK_SURFACE}`,
  },
  {
    field: 'paper',
    other: MUTED_TEXT,
    has: 'The paper has',
    against: `with the muted text ${MUTED_TEXT}`,
  },
] as const

const bad = (field: string, detail: string) =>
  apiError(422, 'Not valid', detail, `/data/attributes${field ? `/${field}` : ''}`)

const textOf = (value: unknown) => (typeof value === 'string' ? value : '')

/** The error of the name of a livery, or none. `raw` is the name as it came. */
function nameErrors(raw: string): JsonApiError[] {
  // trim() removes U+FEFF, so the check of the characters reads the name as it came.
  if (NAME_REFUSED.test(raw))
    return [bad('name', 'Remove the control, zero-width and direction characters from the name.')]
  const length = [...raw.trim()].length
  const ok = length >= 1 && length <= NAME_MAX
  return ok ? [] : [bad('name', `The name has 1 to ${NAME_MAX} characters.`)]
}

const colourOf = (value: unknown) =>
  typeof value === 'string' && COLOUR.test(value) ? value.toLowerCase() : undefined

/**
 * The livery of the attributes of a PUT, or the JSON:API errors (422), one for each bad field.
 * The ratio in a message is cut to one decimal, so a ratio under 4.5 never shows as 4.5.
 */
export function checkLivery(attributes: unknown): LiveryInput | JsonApiError[] {
  if (!isObject(attributes)) return [bad('', 'The attributes are an object.')]
  const name = textOf(attributes['name'])
  const mark = textOf(attributes['mark'])
  const errors = nameErrors(name)
  if (!MARK.test(mark)) errors.push(bad('mark', 'The mark has 1 to 3 letters or digits.'))
  const accent = colourOf(attributes['accent'])
  const accentDark = colourOf(attributes['accentDark'])
  const paper = colourOf(attributes['paper'])
  errors.push(...colourErrors({ accent, accentDark, paper }))
  if (errors.length > 0 || !accent || !accentDark || !paper) return errors
  return { name: name.trim(), mark, accent, accentDark, paper }
}

/** The errors of the colours: first each one that is no colour, then each low contrast. */
function colourErrors(
  colours: Record<(typeof COLOUR_RULES)[number]['field'], string | undefined>,
): JsonApiError[] {
  const missing = COLOUR_RULES.filter(({ field }) => colours[field] === undefined)
  const low = COLOUR_RULES.flatMap(({ field, other, has, against }) => {
    const ratio = contrast(colours[field] ?? other, other)
    if (colours[field] === undefined || ratio >= MIN_CONTRAST) return []
    const shown = `${Math.floor(ratio * 10) / 10}:1`
    return [bad(field, `${has} ${shown} ${against}. Use ${MIN_CONTRAST}:1 or more.`)]
  })
  return [...missing.map(({ field }) => bad(field, `The ${field} is a colour as #rrggbb.`)), ...low]
}
