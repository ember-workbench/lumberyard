// One note: its fields (`document`, loaded with `GET /api/documents/<id>`, live in the room
// `doc:<id>`), its text (the Yjs document `body` of the room, in the Dovetail `<Editor>`), the
// people in it (avatars, typing, pointers) and the comment threads of its text.
import Component from '@glimmer/component'
import type { TOC } from '@ember/component/template-only'
import type Owner from '@ember/owner'
import { tracked } from '@glimmer/tracking'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { LinkTo } from '@ember/routing'
import { Empty } from '@ember-joinery/ember'
import { AvatarStack, LiveCursors, Typing } from '@dovetail-ts/ember'
import type { DovetailService, LiveDoc, LivePresence } from '@dovetail-ts/ember'
import { Editor } from '@dovetail-ts/ember/editor'
import { yjsEngine } from '@dovetail-ts/crdt-yjs'
import { docRoom, nameOf, noteFields } from 'kb/lib/records'
import type { Document, NoteFields, StoreService, User } from 'kb/lib/records'
import type NotesService from 'kb/services/notes'
import type { CommentEventKind } from 'kb/services/notes'
import type SessionService from 'kb/services/session'
import NoteHead from './note-head.gts'
import NoteForm from './note-form.gts'
import NoteThreads from './note-threads.gts'
import PublishPanel from './publish-panel.gts'

/** What the view shows for an id that the server does not have. */
const NoteMissing: TOC<object> = <template>
  <Empty data-test-note-missing as |e|>
    <e.Header>
      <e.Title>No such note</e.Title>
      <e.Description>The server has no note with this id.</e.Description>
    </e.Header>
    <e.Content>
      <LinkTo @route='org.notes.index'>All the notes</LinkTo>
    </e.Content>
  </Empty>
</template>

export interface NoteViewSignature {
  Args: {
    /** The id of the note. */
    id: string
  }
}

export default class NoteView extends Component<NoteViewSignature> {
  @service declare dovetail: DovetailService
  @service declare notes: NotesService
  @service declare session: SessionService
  @service declare store: StoreService

  @tracked loading = true
  @tracked missing = false
  @tracked error: string | null = null
  @tracked editingDetails = false
  @tracked saveError: string | null = null

  readonly room: string
  readonly doc: LiveDoc
  readonly presence: LivePresence

  constructor(owner: Owner, args: NoteViewSignature['Args']) {
    super(owner, args)
    this.room = docRoom(args.id)
    this.dovetail.subscribe(this, this.room)
    // The document first: then the presence of the room is on the awareness of the document,
    // and the `<Editor>` of the same room shares both.
    this.doc = this.dovetail.doc(this, this.room, yjsEngine())
    this.presence = this.dovetail.presence(this, this.room)
    void this.load()
  }

  async load(): Promise<void> {
    this.loading = true
    this.error = null
    try {
      this.missing = !(await this.notes.loadOne(this.args.id))
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error)
    } finally {
      this.loading = false
    }
  }

  get note(): Document | null {
    return this.notes.note(this.args.id)
  }

  /** The server does not have it, and the store does not either (a note in the queue is there). */
  get notFound(): boolean {
    return !this.loading && this.missing && !this.note
  }

  get fields(): NoteFields | undefined {
    return this.note ? noteFields(this.note) : undefined
  }

  /** True when the user cannot change the note: a member of the team. */
  get readOnly(): boolean {
    return !this.session.canEdit
  }

  /** The name of a user id: the user, a user of the store, a person in the room, or "Someone". */
  nameOf = (userId: string): string => {
    const me = this.session.user
    if (me && me.id === userId) return me.name || me.login
    const user = this.store.peekRecord<User>({ type: 'user', id: userId })
    if (user?.name || user?.login) return nameOf(user)
    const peer = this.presence.state.peers.find(p => p.user.id === userId)
    return peer?.user.name ?? 'Someone'
  }

  typing = (): void => {
    this.presence.typing()
  }

  /** True while the form of the details is closed. */
  get canEditDetails(): boolean {
    return !this.editingDetails
  }

  editDetails = (): void => {
    this.saveError = null
    this.editingDetails = true
  }

  closeDetails = (): void => {
    this.editingDetails = false
  }

  saveDetails = async (fields: NoteFields): Promise<void> => {
    const note = this.note
    if (!note) return
    this.saveError = null
    try {
      await this.notes.save(note, fields)
      this.editingDetails = false
    } catch (error) {
      this.saveError = error instanceof Error ? error.message : String(error)
    }
  }

  commentEvent = (threadId: string, commentId: string, kind: CommentEventKind): Promise<void> =>
    this.notes.commentEvent(this.args.id, threadId, commentId, kind)

  <template>
    <article class='kb-note' data-test-note={{@id}}>
      {{#if this.note}}
        <div class='kb-note-top'>
          <NoteHead
            @note={{this.note}}
            @canEdit={{this.canEditDetails}}
            @readOnly={{this.readOnly}}
            @onEdit={{this.editDetails}}
          />
          <PublishPanel @note={{this.note}} />
        </div>

        {{#if this.editingDetails}}
          <section
            class='kb-note-details'
            aria-label='The details of the note'
            data-test-note-details
          >
            <NoteForm
              @name='note-details'
              @fields={{this.fields}}
              @withStatus={{true}}
              @submitLabel='Save the details'
              @onSubmit={{this.saveDetails}}
              @onCancel={{this.closeDetails}}
            />
            {{#if this.saveError}}
              <p class='kb-error' role='alert' data-test-note-save-error>{{this.saveError}}</p>
            {{/if}}
          </section>
        {{/if}}

        <div class='kb-note-people'>
          <AvatarStack @presence={{this.presence}} @max={{6}} />
          <Typing @presence={{this.presence}} class='kb-margin-typing' />
        </div>

        {{! A member reads the note: the server refuses each change, so the text takes no input. }}
        <LiveCursors
          @presence={{this.presence}}
          class='kb-note-cursors'
          inert={{this.readOnly}}
          data-test-note-body
        >
          <Editor
            @room={{this.room}}
            @label='The text of the note'
            class='kb-note-editor'
            {{on 'keydown' this.typing}}
            as |e|
          >
            <NoteThreads
              @features={{e.features}}
              @ready={{this.doc.started}}
              @nameOf={{this.nameOf}}
              @onEvent={{this.commentEvent}}
              @onTyping={{this.typing}}
            />
          </Editor>
        </LiveCursors>
      {{else if this.error}}
        <p class='kb-error' role='alert' data-test-note-error>The note did not load:
          {{this.error}}</p>
      {{else if this.notFound}}
        <NoteMissing />
      {{else}}
        <p class='kb-muted' data-test-note-loading>Loading the note…</p>
      {{/if}}
    </article>
  </template>
}
