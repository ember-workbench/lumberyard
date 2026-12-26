// Times as people read them. One format for the Workbench apps (`dateLabel`): relative up to a week,
// as `5 min ago`, `3 h ago` or `2 d ago`, then the date, as `Nov 20`.

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** The last day that is relative. */
const WEEK = 7

/** A day with no time, as the index has it: `2026-11-20`. */
const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/

/** The start of the day of `time` in UTC, from its parts in the time zone of the reader. */
function dayOf(time: number): number {
  const date = new Date(time)
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
}

/** `Nov 20`, and `Nov 20, 2025` for a day of another year. */
function calendarDay(day: number, today: number): string {
  const sameYear = new Date(day).getUTCFullYear() === new Date(today).getUTCFullYear()
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(day)
}

/** A day with no time: `today`, `yesterday`, `3 d ago`, then the date. */
function dayLabel(day: number, today: number): string {
  const ago = Math.round((today - day) / DAY)
  if (ago === 0) return 'today'
  if (ago === 1) return 'yesterday'
  return ago > 1 && ago <= WEEK ? `${ago} d ago` : calendarDay(day, today)
}

/** The relative form of a time that is less than a day ago. */
function hoursLabel(ago: number): string {
  if (ago < MINUTE) return 'just now'
  if (ago < HOUR) return `${Math.floor(ago / MINUTE)} min ago`
  return `${Math.floor(ago / HOUR)} h ago`
}

/**
 * When an ISO time or an ISO day was, from `now`. An empty or bad time gives `just now`: a record
 * that the server does not have yet has no time.
 */
export function dateLabel(iso: string | null | undefined, now = Date.now()): string {
  const time = iso ? Date.parse(iso) : NaN
  if (Number.isNaN(time)) return 'just now'
  if (iso && DAY_ONLY.test(iso)) return dayLabel(time, dayOf(now))
  const ago = Math.max(0, now - time)
  if (ago < DAY) return hoursLabel(ago)
  const days = Math.floor(ago / DAY)
  return days <= WEEK ? `${days} d ago` : calendarDay(dayOf(time), dayOf(now))
}

/** The day of a change in a sentence: `changed today`, `changed on Nov 20`. */
export function changedLabel(iso: string, now = Date.now()): string {
  const label = dateLabel(iso, now)
  return /^[A-Z]/.test(label) ? `changed on ${label}` : `changed ${label}`
}

/** How long ago an ISO time was, in the old layout (the flag `kb.viewer-v2` off). */
export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  const time = iso ? Date.parse(iso) : NaN
  if (Number.isNaN(time)) return 'just now'
  const ago = Math.max(0, now - time)
  if (ago < DAY) return hoursLabel(ago)
  if (ago < 30 * DAY) return `${Math.floor(ago / DAY)} d ago`
  return new Date(time).toISOString().slice(0, 10)
}

/** The age of an ISO time in ms, for a sort: the oldest is the biggest. No time is 0. */
export function ageOf(iso: string | null | undefined, now = Date.now()): number {
  const time = iso ? Date.parse(iso) : NaN
  return Number.isNaN(time) ? 0 : Math.max(0, now - time)
}
