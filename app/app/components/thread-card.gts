// One comment thread in the margin: the quote, the comments, and the actions. The thread chart
// (Switchyard, `ThreadChart`) keeps one form open at a time: a reply, an edit, or the question
// before a delete. Only the author of a comment can edit or delete it.
import Component from '@glimmer/component'
import { tracked } from '@glimmer/tracking'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { fn } from '@ember/helper'
import { modifier } from 'ember-modifier'
import { Badge, Button } from '@ember-joinery/ember'
import { machine } from '@switchyard-ts/ember'
import { ThreadChart, ThreadMode } from 'kb/lib/charts'
import { ThreadState } from 'kb/lib/enums'
import { nameOf } from 'kb/lib/records'
import type { Comment, CommentThread } from 'kb/lib/records'
import { timeAgo } from 'kb/lib/time'
import type CommentsService from 'kb/services/comments'
import type SessionService from 'kb/services/session'
import CommentComposer from './comment-composer.gts'

const QUOTE = 240

/** A long quote, cut. A record whose anchor did not hydrate has no quote. */
const short = (text: string | undefined) => {
  const quote = text ?? ''
  return quote.length > QUOTE ? `${quote.slice(0, QUOTE)}…` : quote
}

export interface ThreadCardSignature {
  Element: HTMLElement
  Args: {
    thread: CommentThread
    /** True when the anchor text is not in the page now. */
    outdated?: boolean
    /** True when the thread is the one of `?thread=`. */
    focused?: boolean
    onFocus?: (threadId: string) => void
    /** Each change in a form of the card: the user types. */
    onTyping?: () => void
  }
}

export default class ThreadCard extends Component<ThreadCardSignature> {
  @service declare comments: CommentsService
  @service declare session: SessionService

  chart = machine(this, new ThreadChart())
  @tracked error: string | null = null

  get id(): string {
    return this.args.thread.id
  }

  get list(): Comment[] {
    return this.comments.commentsOf(this.id)
  }

  /** The state to show: a thread whose text is gone is outdated, whatever the server says. */
  get state(): ThreadState {
    if (this.args.outdated && !this.args.thread.state?.isResolved) return ThreadState.Outdated
    return this.args.thread.state ?? ThreadState.Open
  }

  get isResolved(): boolean {
    return this.args.thread.state?.isResolved ?? false
  }

  /** Each role of the team can write a comment, and resolve or reopen a thread. */
  get canWrite(): boolean {
    return this.session.canComment
  }

  get isViewing(): boolean {
    return this.chart.matches(ThreadMode.Viewing)
  }

  get isReplying(): boolean {
    return this.chart.matches(ThreadMode.Replying)
  }

  isMine = (comment: Comment): boolean => this.comments.isMine(comment)
  isEditing = (comment: Comment): boolean => this.chart.isEditing(comment.id)
  isConfirming = (comment: Comment): boolean => this.chart.isConfirming(comment.id)
  author = (comment: Comment): string => nameOf(comment.author)
  ago = (iso: string | undefined): string => timeAgo(iso)

  /** Does the work and closes the form. Gives false when it fails: then the form keeps its text. */
  async #run(work: () => Promise<unknown>): Promise<boolean> {
    this.error = null
    try {
      await work()
      this.chart.close()
      return true
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error)
      return false
    }
  }

  focus = (): void => {
    this.args.onFocus?.(this.id)
  }

  startReply = (): void => {
    this.chart.reply()
  }

  edit = (comment: Comment): void => {
    this.chart.edit(comment.id)
  }

  askDelete = (comment: Comment): void => {
    this.chart.askDelete(comment.id)
  }

  close = (): void => {
    this.chart.close()
  }

  sendReply = (body: string): Promise<boolean> =>
    this.#run(() => this.comments.reply(this.id, body))

  saveEdit = (body: string): Promise<boolean> => {
    const id = this.chart.commentId
    return this.#run(async () => {
      if (id) await this.comments.edit(id, body)
    })
  }

  confirmDelete = (): Promise<boolean> => {
    const id = this.chart.commentId
    return this.#run(async () => {
      if (id) await this.comments.remove(id)
    })
  }

  resolve = (): Promise<boolean> => this.#run(() => this.comments.resolveThread(this.id))

  reopen = (): Promise<boolean> => this.#run(() => this.comments.reopenThread(this.id))

  /** The card of the thread in focus comes into view. */
  reveal = modifier((element: HTMLElement, [focused]: [boolean | undefined]) => {
    if (focused) element.scrollIntoView({ block: 'nearest' })
  })

  <template>
    <article
      class='kb-thread {{if @focused "kb-thread--focused"}} {{this.state.className}}'
      aria-label='Thread on: {{short @thread.anchor.exact}}'
      data-test-thread={{@thread.id}}
      data-focused={{if @focused 'true' 'false'}}
      data-state={{this.state.value}}
      {{this.reveal @focused}}
      ...attributes
    >
      <button
        type='button'
        class='kb-thread-quote'
        data-test-thread-quote
        {{on 'click' this.focus}}
      >
        <span class='kb-visually-hidden'>Show in the page:</span>
        <q>{{short @thread.anchor.exact}}</q>
      </button>
      <p class='kb-thread-meta'>
        <Badge @variant={{this.state.badge}} class={{this.state.className}} data-test-thread-state>
          {{this.state.label}}
        </Badge>
        {{#if @outdated}}
          <span class='kb-muted' data-test-thread-outdated>This text is not in the page any more.</span>
        {{/if}}
      </p>

      <ol class='kb-comments'>
        {{#each this.list key='id' as |comment|}}
          <li class='kb-comment' data-test-comment={{comment.id}}>
            <p class='kb-comment-head'>
              <strong data-test-comment-author>{{this.author comment}}</strong>
              <span class='kb-muted'>{{this.ago comment.createdAt}}</span>
              {{#if comment.editedAt}}<span
                  class='kb-muted'
                  data-test-comment-edited
                >(edited)</span>{{/if}}
            </p>
            {{#if comment.deleted}}
              <p class='kb-comment-body kb-muted' data-test-comment-body>Comment deleted.</p>
            {{else if (this.isEditing comment)}}
              <CommentComposer
                @name='edit-{{comment.id}}'
                @label='Edit the comment'
                @submitLabel='Save'
                @body={{comment.body}}
                @onSubmit={{this.saveEdit}}
                @onCancel={{this.close}}
                @onTyping={{@onTyping}}
                data-test-edit-form
              />
            {{else}}
              <p class='kb-comment-body' data-test-comment-body>{{comment.body}}</p>
              {{#if (this.isConfirming comment)}}
                <div
                  class='kb-confirm'
                  role='group'
                  aria-label='Delete the comment?'
                  data-test-confirm-delete
                >
                  <span>Delete this comment?</span>
                  <Button
                    @variant='destructive'
                    @size='sm'
                    data-test-delete-yes
                    {{on 'click' this.confirmDelete}}
                  >
                    Delete
                  </Button>
                  <Button
                    @variant='ghost'
                    @size='sm'
                    data-test-delete-no
                    {{on 'click' this.close}}
                  >Keep</Button>
                </div>
              {{else if (this.isMine comment)}}
                <div class='kb-comment-actions'>
                  <Button
                    @variant='ghost'
                    @size='sm'
                    data-test-comment-edit
                    {{on 'click' (fn this.edit comment)}}
                  >
                    Edit
                  </Button>
                  <Button
                    @variant='ghost'
                    @size='sm'
                    data-test-comment-delete
                    {{on 'click' (fn this.askDelete comment)}}
                  >
                    Delete
                  </Button>
                </div>
              {{/if}}
            {{/if}}
          </li>
        {{/each}}
      </ol>

      {{#if this.error}}
        <p class='kb-error' role='alert' data-test-thread-error>{{this.error}}</p>
      {{/if}}

      {{#if this.canWrite}}
        {{#if this.isReplying}}
          <CommentComposer
            @name='reply-{{@thread.id}}'
            @label='Reply'
            @submitLabel='Reply'
            @placeholder='Write a reply'
            @onSubmit={{this.sendReply}}
            @onCancel={{this.close}}
            @onTyping={{@onTyping}}
            data-test-reply-form
          />
        {{else}}
          <div class='kb-thread-actions'>
            {{#unless this.isResolved}}
              <Button
                @variant='outline'
                @size='sm'
                data-test-thread-reply
                {{on 'click' this.startReply}}
              >
                Reply
              </Button>
              <Button
                @variant='ghost'
                @size='sm'
                data-test-thread-resolve
                {{on 'click' this.resolve}}
              >
                Resolve
              </Button>
            {{else}}
              <Button
                @variant='ghost'
                @size='sm'
                data-test-thread-reopen
                {{on 'click' this.reopen}}
              >
                Reopen
              </Button>
            {{/unless}}
          </div>
        {{/if}}
      {{/if}}
    </article>
  </template>
}
