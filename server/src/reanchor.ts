// The anchor check: when the sha256 of a page changes, the server looks for the `exact` text of
// each thread in its section. Not found: an open thread is `outdated`. Found again: an outdated
// thread is `open`. A resolved thread stays resolved, and the server keeps the result for a reopen.
import { isLost } from './anchor.ts'
import type { Anchor, PageText } from './anchor.ts'
import { threadDocument } from './documents.ts'
import type { Feed } from './feed.ts'
import type { IndexSource } from './index-source.ts'
import { pageText } from './page-text.ts'
import type { Repos } from './repos.ts'
import type { Thread, ThreadState } from './types.ts'

export class Reanchor {
  readonly #repos: Repos
  readonly #index: IndexSource
  readonly #feed: Feed
  readonly #onError: (error: unknown) => void

  constructor(options: {
    repos: Repos
    index: IndexSource
    feed: Feed
    onError?: (error: unknown) => void
  }) {
    this.#repos = options.repos
    this.#index = options.index
    this.#feed = options.feed
    this.#onError = options.onError ?? (() => {})
  }

  /** The text of a page now, or null when the server cannot read the page. */
  async pageText(pageId: string): Promise<PageText | null> {
    try {
      return pageText((await this.#index.html(pageId)).html)
    } catch (error) {
      this.#onError(error)
      return null
    }
  }

  /** True when the anchor is lost on the page now, null when the page cannot be read. */
  async lost(pageId: string, anchor: Anchor): Promise<boolean | null> {
    const text = await this.pageText(pageId)
    return text ? isLost(text, anchor) : null
  }

  /**
   * Checks each thread whose page has a sha256 that the thread was not checked against, and
   * sends the threads whose state or `anchorLost` changed to `page:<id>` and `kb`. Gives the ids
   * of those threads.
   */
  async run(): Promise<string[]> {
    const changed: string[] = []
    for (const [pageId, ids] of await this.#toCheck()) {
      const sha256 = this.#index.page(pageId)?.sha256 ?? ''
      const text = await this.pageText(pageId)
      if (!text) continue // Try again at the next run.
      for (const id of ids) if (await this.#check(id, text, sha256)) changed.push(id)
    }
    return changed
  }

  /** The ids of the threads to check, by page. */
  async #toCheck(): Promise<Map<string, string[]>> {
    const byPage = new Map<string, string[]>()
    for (const thread of await this.#repos.threads()) {
      const page = this.#index.page(thread.page)
      if (!page?.sha256 || page.sha256 === thread.checkedHash) continue
      byPage.set(thread.page, [...(byPage.get(thread.page) ?? []), thread.id])
    }
    return byPage
  }

  /** Checks one thread on the text of its page. True when its state or `anchorLost` changed. */
  async #check(id: string, text: PageText, sha256: string): Promise<boolean> {
    // The read of the page takes time: a user can resolve the thread in it.
    const thread = await this.#repos.thread(id)
    if (!thread) return false
    const lost = isLost(text, thread.anchor)
    const state: ThreadState = thread.state === 'resolved' ? 'resolved' : lost ? 'outdated' : 'open'
    const next: Thread = { ...thread, anchorLost: lost, checkedHash: sha256, state }
    await this.#repos.updateThread(next)
    if (state === thread.state && lost === thread.anchorLost) return false
    const document = await threadDocument(this.#repos, next)
    this.#feed.publish(`page:${thread.page}`, document)
    this.#feed.publish('kb', document)
    return true
  }
}
