// The comment threads of a note, beside its text. A thread of a note is a Dovetail thread in the
// Yjs document (`features.threads` of the `<Editor>`): it starts on the selection of the editor,
// and its comments, its replies and its resolve go to the peers with the text. The server cannot
// read the Yjs document, so each comment, reply and resolve also writes a `comment-event`
// (`@onEvent`), and the server sends the notifications from it.
import Component from '@glimmer/component'
import { tracked } from '@glimmer/tracking'
import { isDestroying } from '@ember/destroyable'
import { on } from '@ember/modifier'
import { fn } from '@ember/helper'
import { modifier } from 'ember-modifier'
import { Badge, Button } from '@ember-joinery/ember'
import type { Dovetail, Thread, ThreadComment } from '@dovetail-ts/tiptap'
import { machine } from '@switchyard-ts/ember'
import { ThreadChart, ThreadMode } from 'kb/lib/charts'
import { ThreadState } from 'kb/lib/enums'
import { dateLabel } from 'kb/lib/time'
import type { CommentEventKind } from 'kb/services/notes'
import CommentComposer from './comment-composer.gts'

/** What the panel says when the editor has no selection for a new thread. */
export const SELECT_FIRST = 'Select text in the note first.'

/** The state of a thread of a note: resolved, open, or outdated when its text is gone. */
export function noteThreadState(thread: Thread): ThreadState {
  if (thread.resolved) return ThreadState.Resolved
  if (thread.from === null || thread.to === null || thread.from >= thread.to)
    return ThreadState.Outdated
  return ThreadState.Open
}

interface Shared {
  /** The name of a user id, for the screen. */
  nameOf: (userId: string) => string
  onEvent: (threadId: string, commentId: string, kind: CommentEventKind) => Promise<void>
  onTyping?: () => void
}

interface NoteThreadCardSignature {
  Element: HTMLElement
  Args: {
    thread: Thread
    nameOf: (userId: string) => string
    onReply: (threadId: string, body: string) => Promise<void>
    onResolve: (thread: Thread) => Promise<void>
    onReopen: (thread: Thread) => void
    onTyping?: () => void
  }
}

/** One thread of a note. The thread chart keeps the reply form open or closed. */
export class NoteThreadCard extends Component<NoteThreadCardSignature> {
  chart = machine(this, new ThreadChart())

  get state(): ThreadState {
    return noteThreadState(this.args.thread)
  }

  get isReplying(): boolean {
    return this.chart.matches(ThreadMode.Replying)
  }

  author = (comment: ThreadComment): string => this.args.nameOf(comment.by)

  startReply = (): void => {
    this.chart.reply()
  }

  close = (): void => {
    this.chart.close()
  }

  sendReply = async (body: string): Promise<void> => {
    await this.args.onReply(this.args.thread.id, body)
    this.chart.close()
  }

  <template>
    <article
      class='kb-thread {{this.state.className}}'
      aria-label='Thread by {{@nameOf @thread.by}}'
      data-test-note-thread={{@thread.id}}
      data-state={{this.state.value}}
      ...attributes
    >
      <p class='kb-thread-meta'>
        <Badge
          @variant={{this.state.badge}}
          class={{this.state.className}}
          data-test-note-thread-state
        >
          {{this.state.label}}
        </Badge>
        {{#if this.state.isOutdated}}
          <span class='kb-muted'>The text of this thread is gone.</span>
        {{/if}}
      </p>
      <ol class='kb-comments'>
        {{#each @thread.comments key='id' as |comment|}}
          <li class='kb-comment' data-test-note-comment={{comment.id}}>
            <p class='kb-comment-head'>
              <strong data-test-note-comment-author>{{this.author comment}}</strong>
              <span class='kb-muted'>{{dateLabel comment.createdAt}}</span>
            </p>
            <p class='kb-comment-body' data-test-note-comment-body>{{comment.body}}</p>
          </li>
        {{/each}}
      </ol>
      {{#if this.isReplying}}
        <CommentComposer
          @name='note-reply-{{@thread.id}}'
          @label='Reply'
          @submitLabel='Reply'
          @onSubmit={{this.sendReply}}
          @onCancel={{this.close}}
          @onTyping={{@onTyping}}
          data-test-note-reply-form
        />
      {{else}}
        <div class='kb-thread-actions'>
          {{#if @thread.resolved}}
            <Button
              @variant='ghost'
              @size='sm'
              data-test-note-thread-reopen
              {{on 'click' (fn @onReopen @thread)}}
            >
              Reopen
            </Button>
          {{else}}
            <Button
              @variant='outline'
              @size='sm'
              data-test-note-thread-reply
              {{on 'click' this.startReply}}
            >
              Reply
            </Button>
            <Button
              @variant='ghost'
              @size='sm'
              data-test-note-thread-resolve
              {{on 'click' (fn @onResolve @thread)}}
            >
              Resolve
            </Button>
          {{/if}}
        </div>
      {{/if}}
    </article>
  </template>
}

export interface NoteThreadsSignature {
  Element: HTMLElement
  Args: Shared & {
    features: Dovetail
    /** True once the document of the editor started: then the editor can list the threads. */
    ready: boolean
  }
}

export default class NoteThreads extends Component<NoteThreadsSignature> {
  @tracked threads: Thread[] = []
  @tracked error: string | null = null

  /** Reads the threads again. Before the editor mounts, the list is not there yet. */
  refresh = (): void => {
    if (isDestroying(this)) return
    try {
      this.threads = this.args.features.threads.list()
    } catch {
      // The editor is not mounted yet: the next change or `ready` reads them.
    }
  }

  /** Each change of a thread or a comment, here or by a peer. */
  listen = modifier((_element: HTMLElement, [ready]: [boolean]) => {
    const stop = this.args.features.threads.subscribe(this.refresh)
    if (ready) queueMicrotask(this.refresh)
    return stop
  })

  get open(): Thread[] {
    return this.threads.filter(thread => !thread.resolved)
  }

  get resolved(): Thread[] {
    return this.threads.filter(thread => thread.resolved)
  }

  get count(): string {
    const n = this.open.length
    return n === 1 ? '1 open thread' : `${n} open threads`
  }

  /** Starts a thread on the selection of the editor. `false` keeps the form: no selection. */
  start = async (body: string): Promise<boolean> => {
    this.error = null
    let thread: Thread
    try {
      thread = this.args.features.threads.create(body)
    } catch {
      this.error = SELECT_FIRST
      return false
    }
    this.refresh()
    const first = thread.comments[0]
    if (first) await this.#event(thread.id, first.id, 'commented')
    return true
  }

  async #event(threadId: string, commentId: string, kind: CommentEventKind): Promise<void> {
    try {
      await this.args.onEvent(threadId, commentId, kind)
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error)
    }
  }

  reply = async (threadId: string, body: string): Promise<void> => {
    const comment = this.args.features.threads.reply(threadId, body)
    this.refresh()
    await this.#event(threadId, comment.id, 'replied')
  }

  resolve = async (thread: Thread): Promise<void> => {
    this.args.features.threads.resolve(thread.id)
    this.refresh()
    const last = thread.comments.at(-1)
    await this.#event(thread.id, last?.id ?? '', 'resolved')
  }

  reopen = (thread: Thread): void => {
    this.args.features.threads.reopen(thread.id)
    this.refresh()
  }

  <template>
    <section
      class='kb-note-threads'
      aria-labelledby='kb-note-threads-title'
      data-test-note-threads
      {{this.listen @ready}}
    >
      <h2 id='kb-note-threads-title' class='kb-margin-title'>
        Comments
        <span class='kb-muted' data-test-note-threads-count>{{this.count}}</span>
      </h2>
      <CommentComposer
        @name='note-comment'
        @label='Comment on the selected text'
        @submitLabel='Comment'
        @placeholder='Select text in the note, then write here.'
        @onSubmit={{this.start}}
        @onTyping={{@onTyping}}
        data-test-note-comment-form
      />
      {{#if this.error}}
        <p class='kb-error' role='alert' data-test-note-threads-error>{{this.error}}</p>
      {{/if}}

      {{#each this.open key='id' as |thread|}}
        <NoteThreadCard
          @thread={{thread}}
          @nameOf={{@nameOf}}
          @onReply={{this.reply}}
          @onResolve={{this.resolve}}
          @onReopen={{this.reopen}}
          @onTyping={{@onTyping}}
        />
      {{/each}}
      {{#if this.resolved.length}}
        <h3 class='kb-margin-section'>Resolved</h3>
        {{#each this.resolved key='id' as |thread|}}
          <NoteThreadCard
            @thread={{thread}}
            @nameOf={{@nameOf}}
            @onReply={{this.reply}}
            @onResolve={{this.resolve}}
            @onReopen={{this.reopen}}
            @onTyping={{@onTyping}}
          />
        {{/each}}
      {{/if}}
    </section>
  </template>
}
