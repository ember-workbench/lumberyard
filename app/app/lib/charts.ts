// The statecharts of the app (Switchyard): the mode of a thread card. Each state is a value of a
// State enum, and each event is a decorated method.
import { tracked } from '@glimmer/tracking'
import { Machine, State, transition } from '@switchyard-ts/core'

/** What a thread card shows: the comments, a reply form, an edit form, or a delete question. */
export class ThreadMode extends State {
  declare private readonly brand: never
  static Viewing = ThreadMode.of('viewing')
  static Replying = ThreadMode.of('replying')
  static Editing = ThreadMode.of('editing')
  static ConfirmingDelete = ThreadMode.of('confirming-delete')
}

const { Viewing, Replying, Editing, ConfirmingDelete } = ThreadMode

/**
 * The card of one thread. One form at a time: a reply, or the edit of one comment, or the
 * question before the delete of one comment. `commentId` is the comment of an edit or a delete.
 */
export class ThreadChart extends Machine<ThreadMode> {
  static states = ThreadMode

  @tracked commentId: string | null = null

  @transition({ from: [Viewing, Editing, ConfirmingDelete], to: Replying })
  reply(): void {
    this.commentId = null
  }

  @transition({ from: [Viewing, Replying, ConfirmingDelete, Editing], to: Editing })
  edit(commentId: string): void {
    this.commentId = commentId
  }

  @transition({ from: [Viewing, Replying, Editing], to: ConfirmingDelete })
  askDelete(commentId: string): void {
    this.commentId = commentId
  }

  /** Back to the comments: after a send, a cancel, or a delete. */
  @transition({ from: [Replying, Editing, ConfirmingDelete], to: Viewing })
  close(): void {
    this.commentId = null
  }

  /** True when the card edits the comment `id`. */
  isEditing(id: string): boolean {
    return this.matches(Editing) && this.commentId === id
  }

  /** True when the card asks about the delete of the comment `id`. */
  isConfirming(id: string): boolean {
    return this.matches(ConfirmingDelete) && this.commentId === id
  }
}

/**
 * The publish of a note (CONTRACT.md, "Publish a note"). The values are those of `PublishState`.
 * The server is the authority: the chart follows the `publish` of the record, and the user can
 * only start a publish, or retry one that failed.
 */
export class PublishFlow extends State {
  declare private readonly brand: never
  static None = PublishFlow.of('none')
  static Pending = PublishFlow.of('pending')
  static Open = PublishFlow.of('open')
  static Merged = PublishFlow.of('merged')
  static Failed = PublishFlow.of('failed')
}

const { None, Pending, Open, Merged, Failed } = PublishFlow

/** The `publish` of a note record, as the chart reads it. */
export interface PublishFacts {
  state: string
  prUrl?: string | null | undefined
  error?: string | null | undefined
}

/**
 * none → pending → open → merged, or failed from pending or open. A publish while the pull
 * request is open updates that pull request (open → pending → open). A failed publish retries.
 */
export class PublishChart extends Machine<PublishFlow> {
  static states = PublishFlow

  @tracked prUrl: string | null = null
  @tracked error: string | null = null

  /** The user publishes: the first time, again while the pull request is open, or after a merge. */
  @transition({ from: [None, Open, Merged], to: Pending })
  publish(): void {
    this.error = null
  }

  /** The user publishes again after a failure. */
  @transition({ from: Failed, to: Pending })
  retry(): void {
    this.error = null
  }

  /** The server opened (or updated) the pull request. */
  @transition({ from: Pending, to: Open })
  opened(prUrl: string | null): void {
    this.prUrl = prUrl
  }

  /** The pull request merged: the note is in git. */
  @transition({ from: [Pending, Open], to: Merged })
  merged(prUrl: string | null): void {
    if (prUrl) this.prUrl = prUrl
  }

  /** The publish stopped: the server said why, or the request did not go through. */
  @transition({ from: [Pending, Open], to: Failed })
  failed(error: string): void {
    this.error = error
  }

  /**
   * Follows the record. A step of the flow is its transition; anything else (the first read, or
   * a change that this tab did not see) puts the chart in the state of the record.
   */
  follow(facts: PublishFacts): void {
    const target = PublishFlow.valueFor(facts.state) ?? None
    const prUrl = facts.prUrl ?? null
    const error = target === Failed ? (facts.error ?? 'The publish stopped.') : null
    if (!this.matches(target)) {
      const step = this.#stepTo(target, prUrl, error ?? '')
      if (step) step()
      else this.restore({ configuration: [target.value] })
    }
    if (prUrl) this.prUrl = prUrl
    this.error = error
  }

  /** The transition from the state of the chart to `target`, or null when no step goes there. */
  #stepTo(target: PublishFlow, prUrl: string | null, error: string): (() => void) | null {
    if (target === Pending) {
      if (this.can['publish']) return () => this.publish()
      return this.can['retry'] ? () => this.retry() : null
    }
    if (target === Open && this.can['opened']) return () => this.opened(prUrl)
    if (target === Merged && this.can['merged']) return () => this.merged(prUrl)
    if (target === Failed && this.can['failed']) return () => this.failed(error)
    return null
  }
}
