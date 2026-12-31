// The signed links of the files of a page. A page runs in an origin of its own, so a request for
// one of its images or scripts has no cookie. The base of the page has a link in its path, and the
// link opens the files of one project of one team for a time.
import type { Signer } from './auth.ts'

const PURPOSE = 'files'
/** A link is the same for this time, so the browser can keep the page and its files. */
const STEP_MS = 12 * 60 * 60 * 1000

/** The first part of the path of a file that has a link. No project starts with it. */
export const isLink = (part: string): boolean => part.startsWith('~')

export class FileLinks {
  readonly #signer: Signer
  readonly #now: () => number

  constructor(signer: Signer, now: () => number = Date.now) {
    this.#signer = signer
    this.#now = now
  }

  /** The part of the path that opens the files of a project, for 12 to 24 hours. */
  part(tenant: string, project: string): string {
    const e = (Math.floor(this.#now() / STEP_MS) + 2) * STEP_MS
    return `~${this.#signer.sign(PURPOSE, { t: tenant, p: project, e })}`
  }

  opens(part: string, tenant: string, project: string): boolean {
    const link = this.#signer.verify(PURPOSE, part.slice(1), this.#now())
    return link?.['t'] === tenant && link['p'] === project
  }
}
