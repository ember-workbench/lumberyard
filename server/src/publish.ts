// The publish of a note (CONTRACT.md, "Publish a note"): the note becomes a Skillsaw `note` page
// on a new branch of the repo of its project, with a pull request. The state goes from `none` to
// `pending`, then `open`, then `merged` or `failed`. The server never writes over a change in git:
// when the file on the base branch is not the file of the last merged publish, it stops.
import { createHash } from 'node:crypto'
import type { DocPersistence } from '@dovetail-ts/server'
import { normalizeText } from './anchor.ts'
import { noteDocument } from './documents.ts'
import type { Feed } from './feed.ts'
import { GitHub } from './github.ts'
import type { PullState } from './github.ts'
import type { IndexSource } from './index-source.ts'
import { bodyOf, hasText, noteKey, readNotePage, renderNotePage } from './note-page.ts'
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
    const repo = this.#repo(note.project)
    const body = bodyOf(await this.#o.docs.load(`doc:${note.id}`, 'body'))
    if (!hasText(body)) throw new Error('The note has no text.')
    const key = note.publish.key ?? noteKey(note.title, note.createdAt.slice(0, 10))
    const prefix =
      note.project === WORKBENCH && this.#o.workbenchDir
        ? `${this.#o.workbenchDir.replace(/\/+$/, '')}/`
        : ''
    const file = `${prefix}docs/${key}/index.html`
    const base = await github.defaultBranch(repo)
    let baseHash = note.prRepo === repo ? note.baseHash : null

    // The pull request of the last publish: a merge since the last check, or still open.
    let open: { pr: PullState; branch: string; old: Uint8Array | null } | null = null
    if (note.prRepo === repo && note.prNumber !== null && note.prBranch !== null) {
      const pr = await github.pull(repo, note.prNumber)
      if (pr.merged) baseHash = note.publish.hash
      else if (pr.state === 'open') {
        const old = await github.file(repo, file, note.prBranch)
        if (sha256(old) !== note.publish.hash)
          throw new Error(
            `${file} on the branch ${note.prBranch} changed after the last publish. Merge or close the pull request ${pr.url} first.`,
          )
        open = { pr, branch: note.prBranch, old }
      }
    }

    // The guard: the base branch has the file of the last merged publish, or no file.
    const onBase = await github.file(repo, file, base)
    const baseNow = sha256(onBase)
    if (baseNow !== baseHash) {
      throw new Error(
        baseHash === null
          ? `${file} is on ${base} already, and Lumberyard did not write it. The publish stops, so it does not write over a change in git.`
          : baseNow === null
            ? `${file} is not on ${base} any more. The publish stops, so it does not write over a change in git.`
            : `${file} on ${base} changed after the last publish. The publish stops, so it does not write over a change in git. Copy the change into the note, or remove it in git, then publish again.`,
      )
    }

    const current = open ? open.old : onBase
    const owner = await this.#o.repos.user(note.ownerId)
    const before = current
      ? readNotePage(new TextDecoder().decode(current))
      : { changelog: [], updated: '' }
    const page = {
      id: note.id,
      title: note.title,
      status: note.status,
      owner: owner?.name || owner?.login || 'Unknown',
      date: note.createdAt.slice(0, 10),
      body,
    }
    const fields = (
      publish: PublishState,
      pr: { number: number; branch: string } | null,
    ): PublishFields => ({
      publish,
      prRepo: repo,
      prNumber: pr?.number ?? note.prNumber,
      prBranch: pr?.branch ?? note.prBranch,
      baseHash,
    })

    // Nothing changed since the last publish: no new commit and no new row in the changelog.
    if (
      current &&
      renderNotePage({ ...page, updated: before.updated, changelog: before.changelog }) ===
        new TextDecoder().decode(current)
    ) {
      const state = open ? 'open' : 'merged'
      return fields(
        {
          state,
          prUrl: open?.pr.url ?? note.publish.prUrl,
          key,
          hash: sha256(current),
          error: null,
        },
        null,
      )
    }

    const today = this.#now().toISOString().slice(0, 10)
    const row = {
      date: today,
      author: actor.name || actor.login,
      change: before.changelog.length === 0 ? 'First version.' : 'Changed in Lumberyard.',
    }
    const text = renderNotePage({ ...page, updated: today, changelog: [...before.changelog, row] })
    const bytes = new TextEncoder().encode(text)
    const hash = sha256(bytes)
    const message = `${current ? 'Change' : 'Add'} the note "${note.title}"`

    if (open) {
      await github.putFile(repo, {
        path: file,
        branch: open.branch,
        message,
        content: bytes,
        old: open.old,
      })
      return fields({ state: 'open', prUrl: open.pr.url, key, hash, error: null }, null)
    }

    const branch = `kb/${key.replace(/\//g, '-')}-${this.#now().getTime().toString(36)}`
    await github.createBranch(repo, branch, await github.branchSha(repo, base))
    await github.putFile(repo, { path: file, branch, message, content: bytes, old: onBase })
    const pr = await github.createPull(repo, {
      title: `Note: ${note.title}`,
      head: branch,
      base,
      body: [
        `Lumberyard made this pull request from the note ${code(note.title)} (${code(`kb:doc:${note.id}`)}).`,
        '',
        `- File: ${code(file)}`,
        `- Published by: ${code(actor.name || actor.login)}`,
        '',
        SKILLSAW_NOTE,
        '',
        `Git is the source of truth for this page. The app does not write over a change in git: when the file on ${code(base)} changes after a publish, the next publish stops.`,
      ].join('\n'),
    })
    return fields(
      { state: 'open', prUrl: pr.url, key, hash, error: null },
      { number: pr.number, branch },
    )
  }

  /** Updates the state of the open pull requests: `merged`, or `failed` when closed with no merge. */
  async checkPulls(ids?: string[]): Promise<void> {
    const github = this.#o.github
    if (!github) return
    const notes = (await this.#o.repos.documents({ publishState: 'open' })).filter(
      n => !ids || ids.includes(n.id),
    )
    for (const note of notes) {
      if (!note.prRepo || note.prNumber === null) continue
      try {
        const pr = await github.pull(note.prRepo, note.prNumber)
        if (pr.state === 'open') continue
        const publish: PublishState = pr.merged
          ? { ...note.publish, state: 'merged', error: null }
          : {
              ...note.publish,
              state: 'failed',
              error: `The pull request ${pr.url} was closed with no merge.`,
            }
        const baseHash = pr.merged ? note.publish.hash : note.baseHash
        if (await this.#o.repos.settlePull(note.id, publish, baseHash))
          await this.#announce(note.id)
      } catch (error) {
        this.#o.onError?.(error)
      }
    }
  }
}
