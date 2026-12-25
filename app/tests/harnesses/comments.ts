// The comments of a page: the margin, its threads, and the comments of a thread.
import { ComponentHarness, label, testId } from '@harnessed-ts/core'
import { AvatarStackHarness, TypingHarness } from '@dovetail-ts/test-support'
import { harnessOf, host } from './host.ts'

const clean = (text: string) => text.replace(/\s+/g, ' ').trim()

/** One comment of a thread (`components/thread-card.gts`). */
export class CommentHarness extends ComponentHarness {
  async body(): Promise<string> {
    return clean(await this.elementBy(testId('comment-body')).text())
  }

  async author(): Promise<string> {
    return clean(await this.elementBy(testId('comment-author')).text())
  }

  async isEdited(): Promise<boolean> {
    return (await this.elementBy(testId('comment-edited')).count()) > 0
  }

  /** True when the comment has the Edit and Delete buttons (the user wrote it). */
  async canChange(): Promise<boolean> {
    return (await this.elementBy(testId('comment-edit')).count()) > 0
  }

  async edit(text: string): Promise<void> {
    await this.elementBy(testId('comment-edit')).click()
    await this.elementBy(label('Edit the comment')).fill(text)
    await this.elementBy(testId('fw-submit')).click()
  }

  /** Deletes the comment, and answers yes to the question. */
  async delete(): Promise<void> {
    await this.elementBy(testId('comment-delete')).click()
    await this.elementBy(testId('delete-yes')).click()
  }

  /** Asks to delete the comment, then keeps it. */
  async keep(): Promise<void> {
    await this.elementBy(testId('comment-delete')).click()
    await this.elementBy(testId('delete-no')).click()
  }
}
host(CommentHarness, testId('comment'))

/** One thread of the margin. */
export class ThreadHarness extends ComponentHarness {
  /** `open`, `resolved` or `outdated`. */
  async state(): Promise<string | null> {
    return this.self.attribute('data-state')
  }

  /** The label of the state: `Open`, `Resolved`, `Outdated`. */
  async stateLabel(): Promise<string> {
    return clean(await this.elementBy(testId('thread-state')).text())
  }

  /** The quoted text of the page. */
  async quote(): Promise<string> {
    return clean(await this.elementBy(testId('thread-quote')).text()).replace(
      /^Show in the page: /,
      '',
    )
  }

  async isFocused(): Promise<boolean> {
    return (await this.self.attribute('data-focused')) === 'true'
  }

  async isOutdated(): Promise<boolean> {
    return (await this.elementBy(testId('thread-outdated')).count()) > 0
  }

  /** The bodies of the comments, the oldest first. */
  async comments(): Promise<string[]> {
    return (await this.elementBy(testId('comment-body')).texts()).map(clean)
  }

  async authors(): Promise<string[]> {
    return (await this.elementBy(testId('comment-author')).texts()).map(clean)
  }

  /** The comment at `index`, the oldest first. */
  comment(index: number): CommentHarness {
    return this.childHarness(CommentHarness).nth(index)
  }

  /** Focuses the thread: its text in the page shows, and the URL has it. */
  async focus(): Promise<void> {
    await this.elementBy(testId('thread-quote')).click()
  }

  async reply(text: string): Promise<void> {
    await this.elementBy(testId('thread-reply')).click()
    await this.elementBy(label('Reply')).fill(text)
    await this.elementBy(testId('fw-submit')).click()
  }

  /** Sends an empty reply, and gives the error of the field. */
  async replyEmpty(): Promise<string> {
    await this.elementBy(testId('thread-reply')).click()
    await this.elementBy(testId('fw-submit')).click()
    return clean(await this.elementBy(testId('fw-error')).text())
  }

  /** The error of the last change of the thread, or ''. */
  async error(): Promise<string> {
    const error = this.elementBy(testId('thread-error'))
    return (await error.count()) ? clean(await error.text()) : ''
  }

  /** Closes the open form with no send. */
  async cancel(): Promise<void> {
    await this.elementBy(testId('composer-cancel')).click()
  }

  async canReply(): Promise<boolean> {
    return (await this.elementBy(testId('thread-reply')).count()) > 0
  }

  async resolve(): Promise<void> {
    await this.elementBy(testId('thread-resolve')).click()
  }

  async reopen(): Promise<void> {
    await this.elementBy(testId('thread-reopen')).click()
  }
}
host(ThreadHarness, testId('thread'))

/** The comment margin of a page (`components/comment-margin.gts`). */
export class MarginHarness extends ComponentHarness {
  /** The titles of the sections with threads, in order. */
  async sections(): Promise<string[]> {
    return (await this.elementBy(testId('margin-section')).texts()).map(clean)
  }

  /** `3 open`. */
  async openCount(): Promise<string> {
    return clean(await this.elementBy(testId('margin-count')).text())
  }

  /** The notice of the margin (signed out, an error), or ''. */
  async notice(): Promise<string> {
    const notice = this.elementBy(testId('margin-notice'))
    return (await notice.count()) ? clean(await notice.text()) : ''
  }

  /** The number of threads that the margin shows. */
  async threadCount(): Promise<number> {
    return this.childHarness(ThreadHarness).count()
  }

  /** The quote of each thread, in the order of the margin. */
  async quotes(): Promise<string[]> {
    return this.childHarness(ThreadHarness).map(thread => thread.quote())
  }

  /** The thread at `index`, in the order of the margin. */
  thread(index: number): ThreadHarness {
    return this.childHarness(ThreadHarness).nth(index)
  }

  /** The quote of the thread in focus, or ''. */
  async focused(): Promise<string> {
    const focused = await this.childHarness(ThreadHarness).filter(thread => thread.isFocused())
    return focused[0] ? focused[0].quote() : ''
  }

  /** Writes the first comment of a new thread (after "Add comment"). */
  async comment(text: string): Promise<void> {
    await this.elementBy(label('Comment')).fill(text)
    await this.elementBy(testId('fw-submit')).click()
  }

  /** Types in the form of a new thread, with no send. */
  async type(text: string): Promise<void> {
    await this.elementBy(label('Comment')).fill(text)
  }

  /** The text in the form of a new thread. */
  async draft(): Promise<string> {
    return this.elementBy(label('Comment')).inputValue()
  }

  /** The text of a margin with no thread, or ''. */
  async empty(): Promise<string> {
    const empty = this.elementBy(testId('margin-empty'))
    return (await empty.count()) ? clean(await empty.text()) : ''
  }

  async hasDraft(): Promise<boolean> {
    return (await this.elementBy(testId('new-thread')).count()) > 0
  }

  async showResolved(): Promise<void> {
    await this.elementBy(testId('show-resolved')).click()
  }

  /** The names of the readers of the page. */
  async people(): Promise<string[]> {
    return this.childHarness(harnessOf(AvatarStackHarness)).names()
  }

  /** Who types: `Ben is typing`, or ''. */
  async typing(): Promise<string> {
    return this.childHarness(harnessOf(TypingHarness)).text()
  }
}
host(MarginHarness, testId('margin'))
