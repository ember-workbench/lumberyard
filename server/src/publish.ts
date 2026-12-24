// The publish of a note (CONTRACT.md, "Publish a note"): the note becomes a Skillsaw `note` page
// on a new branch of the repo of its project, with a pull request. The state goes from `none` to
// `pending`, then `open`, then `merged` or `failed`. The server never writes over a change in git:
// when the file on the base branch is not the file of the last merged publish, it stops.
import { createHash } from 'node:crypto'
import type { JSONContent } from '@tiptap/core'
import type { DocPersistence } from '@dovetail-ts/server'
import { normalizeText } from './anchor.ts'
import { noteDocument } from './documents.ts'
import type { Feed } from './feed.ts'
import { GitHub } from './github.ts'
import type { IndexSource } from './index-source.ts'
import { bodyOf, hasText, noteKey, readNotePage, renderNotePage } from './note-page.ts'
import type { ChangeRow } from './note-page.ts'
import type { Repos } from './repos.ts'
import { WORKBENCH } from './types.ts'
import type { KbDocument, KbUser, PublishState } from './types.ts'

/** A publish that cannot start: 404 (no note), 409 (one is in progress), 503 (no GitHub token). */
export class PublishError extends Error {
  readonly status: 404 | 409 | 503
  constructor(status: 404 | 409 | 503, message: string) {
    super(message)
    this.status = status
  }
}

type PublishFields = Pick<KbDocument, 'publish' | 'prRepo' | 'prNumber' | 'prBranch' | 'baseHash'>

const sha256 = (bytes: Uint8Array | null) =>
  bytes ? createHash('sha256').update(bytes).digest('hex') : null

/**
 * Text for the body of a pull request: in a code span, so a name with @ does not ping anyone. A
 * blank line ends a code span, so the text goes on one line.
 */
const code = (text: string) => `\`${normalizeText(text).replace(/`/g, "'")}\``

/** The name of a person, or the login of a person with no name. */
const nameOf = (user: KbUser) => user.name || user.login

/** One publish: the note, its text, and the file of its page in the repo of its project. */
interface Job {
  github: GitHub
  note: KbDocument
  actor: KbUser
  body: JSONContent
  repo: string
  key: string
  file: string
  /** The default branch of the repo. */
  base: string
}

/** The open pull request of the last publish, and the file on its branch. */
interface OpenPull {
  url: string
  branch: string
  old: Uint8Array | null
}

/** What git has now for the note. */
interface InGit {
  open: OpenPull | null
  /** The hash of the last merged publish. */
  baseHash: string | null
  onBase: Uint8Array | null
}

/** Stops when the base branch has not the file of the last merged publish (or no file). */
function checkBase({ file, base }: Job, now: string | null, last: string | null): void {
  if (now === last) return
  if (last === null)
    throw new Error(
      `${file} is on ${base} already, and Lumberyard did not write it. The publish stops, so it does not write over a change in git.`,
    )
  if (now === null)
    throw new Error(
      `${file} is not on ${base} any more. The publish stops, so it does not write over a change in git.`,
    )
  throw new Error(
    `${file} on ${base} changed after the last publish. The publish stops, so it does not write over a change in git. Copy the change into the note, or remove it in git, then publish again.`,
  )
}

/** The message of the commit that writes the page. `old` is the file that git has. */
const commitOf = (note: KbDocument, old: Uint8Array | null) =>
  `${old ? 'Change' : 'Add'} the note "${note.title}"`

/** The changelog row of this publish. The author is as `readNotePage` gives it again. */
const rowOf = (actor: KbUser, date: string, earlier: ChangeRow[]): ChangeRow => ({
  date,
  author: normalizeText(nameOf(actor)),
  change: earlier.length === 0 ? 'First version.' : 'Changed in Lumberyard.',
})

/** The body of the pull request of a new publish. */
const pullBody = ({ note, actor, file, base }: Job) =>
  [
    `Lumberyard made this pull request from the note ${code(note.title)} (${code(`kb:doc:${note.id}`)}).`,
    '',
    `- File: ${code(file)}`,
    `- Published by: ${code(nameOf(actor))}`,
    '',
    SKILLSAW_NOTE,
    '',
    `Git is the source of truth for this page. The app does not write over a change in git: when the file on ${code(base)} changes after a publish, the next publish stops.`,
  ].join('\n')

export const SKILLSAW_NOTE =
  'Until Skillsaw has the `note` kind on npm, `skillsaw tree` does not find `docs/notes/`, so the tree of the project does not show this page yet.'

export interface PublisherOptions {
  repos: Repos
  docs: DocPersistence
  index: IndexSource
  feed: Feed
  /** Null when `GITHUB_TOKEN` is not set: a publish then answers 503. */
  github: GitHub | null
  /** The repo of the project `workbench` (`KB_WORKBENCH_REPO`). */
  workbenchRepo: string
  /** A folder before `docs/` in the Workbench repo (`KB_WORKBENCH_DIR`), or ''. */
  workbenchDir?: string
  now?: () => Date
  onError?: (error: unknown) => void
}

export class Publisher {
  readonly #o: PublisherOptions
  readonly #now: () => Date
  readonly #running = new Set<Promise<void>>()

  constructor(options: PublisherOptions) {
    this.#o = options
    this.#now = options.now ?? (() => new Date())
  }

  get enabled(): boolean {
    return this.#o.github !== null
  }

  /** Starts the publish of a note, and gives the note in the state `pending`. */
  async start(id: string, actor: KbUser): Promise<KbDocument> {
    const github = this.#o.github
    if (!github) throw new PublishError(503, 'Publishing needs GITHUB_TOKEN.')
    const note = await this.#o.repos.document(id)
    if (!note) throw new PublishError(404, `No document ${id}.`)
    const pending: PublishState = { ...note.publish, state: 'pending', error: null }
    if (!(await this.#o.repos.claimPublish(id, pending)))
      throw new PublishError(409, 'A publish of this note is in progress.')
    const started = { ...note, publish: pending }
    await this.#announce(id)
    const run: Promise<void> = this.#run(github, started, actor).finally(() =>
      this.#running.delete(run),
    )
    this.#running.add(run)
    return started
  }

  /** Resolves when no publish is in progress. */
  async settled(): Promise<void> {
    while (this.#running.size > 0) await Promise.all([...this.#running])
  }

  async #run(github: GitHub, note: KbDocument, actor: KbUser): Promise<void> {
    let fields: PublishFields
    try {
      fields = await this.#publish(github, note, actor)
    } catch (error) {
      this.#o.onError?.(error)
      const message = error instanceof Error ? error.message : String(error)
      fields = { ...note, publish: { ...note.publish, state: 'failed', error: message } }
    }
    try {
      await this.#o.repos.updatePublish(note.id, fields)
      await this.#announce(note.id)
    } catch (error) {
      this.#o.onError?.(error)
    }
  }

  /** Sends the note to its rooms. */
  async #announce(id: string): Promise<void> {
    const note = await this.#o.repos.document(id)
    if (!note) return
    const document = await noteDocument(this.#o.repos, note)
    this.#o.feed.publish(`doc:${id}`, document)
    this.#o.feed.publish('kb', document)
  }

  #repo(project: string): string {
    if (project === WORKBENCH) return this.#o.workbenchRepo
    const repo = this.#o.index.project(project)?.repo
    if (!repo) throw new Error(`The index has no repo for the project ${project}.`)
    return repo
  }

  async #publish(github: GitHub, note: KbDocument, actor: KbUser): Promise<PublishFields> {
    const job = await this.#job(github, note, actor)
    const git = await this.#inGit(job)
    checkBase(job, sha256(git.onBase), git.baseHash)
    const { content, changed } = await this.#render(job, git.open ? git.open.old : git.onBase)
    const publish = { key: job.key, hash: sha256(content), error: null }
    const last = { prRepo: job.repo, baseHash: git.baseHash }
    if (changed && !git.open) {
      const { url, number, branch } = await this.#newPull(job, git, content)
      const state = 'open'
      return {
        ...last,
        publish: { ...publish, state, prUrl: url },
        prNumber: number,
        prBranch: branch,
      }
    }
    if (changed && git.open) await this.#changePull(job, git.open, content)
    const state = git.open ? 'open' : 'merged'
    const prUrl = git.open?.url ?? note.publish.prUrl
    const { prNumber, prBranch } = note
    return { ...last, publish: { ...publish, state, prUrl }, prNumber, prBranch }
  }

  async #job(github: GitHub, note: KbDocument, actor: KbUser): Promise<Job> {
    const repo = this.#repo(note.project)
    const body = bodyOf(await this.#o.docs.load(`doc:${note.id}`, 'body'))
    if (!hasText(body)) throw new Error('The note has no text.')
    const key = note.publish.key ?? noteKey(note.title, note.createdAt.slice(0, 10))
    const file = `${this.#folder(note.project)}docs/${key}/index.html`
    return { github, note, actor, body, repo, key, file, base: await github.defaultBranch(repo) }
  }

  /** The folder before `docs/` in the repo of the project: '' or a path that ends with a slash. */
  #folder(project: string): string {
    const dir = this.#o.workbenchDir
    return project === WORKBENCH && dir ? `${dir.replace(/\/+$/, '')}/` : ''
  }

  async #inGit(job: Job): Promise<InGit> {
    const { github, note, repo, file, base } = job
    let baseHash = note.prRepo === repo ? note.baseHash : null
    let open: OpenPull | null = null
    // The pull request of the last publish: a merge since the last check, or still open.
    if (note.prRepo === repo && note.prNumber !== null && note.prBranch !== null) {
      const pr = await github.pull(repo, note.prNumber)
      if (pr.merged) baseHash = note.publish.hash
      else if (pr.state === 'open') open = await this.#openPull(job, note.prBranch, pr.url)
    }
    return { open, baseHash, onBase: await github.file(repo, file, base) }
  }

  async #openPull({ github, note, repo, file }: Job, branch: string, url: string) {
    const old = await github.file(repo, file, branch)
    if (sha256(old) !== note.publish.hash)
      throw new Error(
        `${file} on the branch ${branch} changed after the last publish. Merge or close the pull request ${url} first.`,
      )
    return { url, branch, old }
  }

  /**
   * The page of the note. When nothing changed since the last publish, it is the page that git
   * has (`current`): no new commit and no new row in the changelog.
   */
  async #render(
    { note, actor, body }: Job,
    current: Uint8Array | null,
  ): Promise<{ content: Uint8Array; changed: boolean }> {
    const owner = await this.#o.repos.user(note.ownerId)
    const page = {
      id: note.id,
      title: note.title,
      status: note.status,
      owner: (owner && nameOf(owner)) || 'Unknown',
      date: note.createdAt.slice(0, 10),
      body,
    }
    const inGit = current ? new TextDecoder().decode(current) : null
    const before = inGit === null ? { changelog: [], updated: '' } : readNotePage(inGit)
    if (current && renderNotePage({ ...page, ...before }) === inGit)
      return { content: current, changed: false }
    const today = this.#now().toISOString().slice(0, 10)
    const changelog = [...before.changelog, rowOf(actor, today, before.changelog)]
    const text = renderNotePage({ ...page, updated: today, changelog })
    return { content: new TextEncoder().encode(text), changed: true }
  }

  /** Writes the page to the branch of the open pull request. */
  async #changePull(job: Job, { branch, old }: OpenPull, content: Uint8Array): Promise<void> {
    const message = commitOf(job.note, old)
    await job.github.putFile(job.repo, { path: job.file, branch, message, content, old })
  }

  /** Writes the page to a new branch, and opens a pull request. */
  async #newPull(
    job: Job,
    { onBase }: InGit,
    content: Uint8Array,
  ): Promise<{ url: string; number: number; branch: string }> {
    const { github, note, repo, key, file, base } = job
    const branch = `kb/${key.replace(/\//g, '-')}-${this.#now().getTime().toString(36)}`
    await github.createBranch(repo, branch, await github.branchSha(repo, base))
    const message = commitOf(note, onBase)
    await github.putFile(repo, { path: file, branch, message, content, old: onBase })
    const title = `Note: ${note.title}`
    const pr = await github.createPull(repo, { title, head: branch, base, body: pullBody(job) })
    return { url: pr.url, number: pr.number, branch }
  }

  /** Updates the state of the open pull requests: `merged`, or `failed` when closed with no merge. */
  async checkPulls(ids?: string[]): Promise<void> {
    const github = this.#o.github
    if (!github) return
    const notes = (await this.#o.repos.documents({ publishState: 'open' })).filter(
      n => !ids || ids.includes(n.id),
    )
    for (const note of notes) {
      try {
        await this.#checkPull(github, note)
      } catch (error) {
        this.#o.onError?.(error)
      }
    }
  }

  async #checkPull(github: GitHub, note: KbDocument): Promise<void> {
    if (!note.prRepo || note.prNumber === null) return
    const pr = await github.pull(note.prRepo, note.prNumber)
    if (pr.state === 'open') return
    const publish: PublishState = pr.merged
      ? { ...note.publish, state: 'merged', error: null }
      : {
          ...note.publish,
          state: 'failed',
          error: `The pull request ${pr.url} was closed with no merge.`,
        }
    const baseHash = pr.merged ? note.publish.hash : note.baseHash
    if (await this.#o.repos.settlePull(note.id, publish, baseHash)) await this.#announce(note.id)
  }
}
