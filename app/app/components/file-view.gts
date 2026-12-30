// One file of the drive: its name, the people in it, and the editor of its kind on the live
// document (the Yjs document `body` of the room `file:<id>`).
import Component from '@glimmer/component'
import type Owner from '@ember/owner'
import { isDestroying, registerDestructor } from '@ember/destroyable'
import { tracked } from '@glimmer/tracking'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { LinkTo } from '@ember/routing'
import { Empty } from '@ember-joinery/ember'
import { AvatarStack, LiveCursors, Typing } from '@dovetail-ts/ember'
import type { DovetailService, LiveDoc, LivePresence } from '@dovetail-ts/ember'
import { Editor } from '@dovetail-ts/ember/editor'
import { yjsEngine } from '@dovetail-ts/crdt-yjs'
import { Extension } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import { META } from '@inlay-ts/core'
import type { Kind } from '@inlay-ts/core'
import type { DocumentEntry } from '@inlay-ts/storage'
import { fileRoom } from 'kb/lib/records'
import type FilesService from 'kb/services/files'
import type SessionService from 'kb/services/session'
import FileOutline from './file-outline.gts'

/** The kinds that Lumberyard can open. Each one has an editor in `FileDocument`. */
export const FILE_KINDS: Kind[] = ['text', 'outline']

/** The text takes no input. It is not `inert`, so a screen reader and a selection still read it. */
const READ_ONLY = [
  Extension.create({
    name: 'readOnly',
    addProseMirrorPlugins: () => [
      new Plugin({ props: { editable: () => false, attributes: { 'aria-readonly': 'true' } } }),
    ],
  }),
]

interface FileDocumentSignature {
  Args: { file: DocumentEntry; readOnly: boolean }
}

/** The live document of a file. It joins the room, and leaves it when it goes. */
class FileDocument extends Component<FileDocumentSignature> {
  @service declare dovetail: DovetailService

  readonly room: string
  readonly doc: LiveDoc
  readonly presence: LivePresence

  constructor(owner: Owner, args: FileDocumentSignature['Args']) {
    super(owner, args)
    this.room = fileRoom(args.file.id)
    // The document first: then the presence of the room is on the awareness of the document.
    this.doc = this.dovetail.doc(this, this.room, yjsEngine())
    this.presence = this.dovetail.presence(this, this.room)
    // Dovetail drops a refused change with no word to the person. The error names no room. The
    // client of a member sends its state too, and the server refuses that: it loses nothing.
    const stop = this.dovetail.connection?.onMessage('error', ({ code }) => {
      if (code !== 'forbidden' || this.refused || (this.args.readOnly && this.kind)) return
      // shortcut: end the edit first, until `<Outline>` can get `@readOnly` during an edit
      if (document.activeElement?.closest('[data-test-file-body]'))
        (document.activeElement as HTMLElement).blur()
      this.refused = true
    })
    if (stop) registerDestructor(this, stop)
    const meta = this.doc.handle.map(META)
    registerDestructor(
      this,
      meta.onChange(() => (this.kind = meta.get('kind'))),
    )
  }

  /** The kind in the live document. Null until its state comes from the server or the device. */
  @tracked kind: unknown = null

  /** True after the server refused the room, or a change of a person who could write. */
  @tracked refused = false

  get isText(): boolean {
    return this.kind === 'text'
  }

  get isOutline(): boolean {
    return this.kind === 'outline'
  }

  get isLoading(): boolean {
    return !this.kind && !this.refused
  }

  get isUnknown(): boolean {
    return !FILE_KINDS.includes(this.args.file.type)
  }

  get readOnly(): boolean {
    return this.args.readOnly || this.refused
  }

  get extensions() {
    return this.readOnly ? READ_ONLY : undefined
  }

  get refusal(): string {
    return this.kind
      ? 'The server refused your last change, so it is not saved. Copy what you need, then load the page again.'
      : 'The server did not open this file. Load the page again.'
  }

  typing = (): void => this.presence.typing()

  <template>
    <div class='kb-note-people'>
      <AvatarStack @presence={{this.presence}} @max={{6}} />
      <Typing @presence={{this.presence}} class='kb-margin-typing' />
    </div>
    {{#if this.refused}}
      <p class='kb-error' role='alert' data-test-file-refused>{{this.refusal}}</p>
    {{/if}}
    {{#if this.isUnknown}}
      <p class='kb-muted' data-test-file-unknown>Lumberyard cannot open this kind of file yet.</p>
    {{else if this.isOutline}}
      <div class='kb-file-body' data-test-file-body='outline'>
        <FileOutline @handle={{this.doc.handle}} @name={{@file.name}} @readOnly={{this.readOnly}} />
      </div>
    {{else if this.isText}}
      <LiveCursors @presence={{this.presence}} class='kb-file-body' data-test-file-body='text'>
        <Editor
          @room={{this.room}}
          @label={{@file.name}}
          @extensions={{this.extensions}}
          class='kb-file-editor'
          {{on 'keydown' this.typing}}
        />
      </LiveCursors>
    {{else if this.isLoading}}
      <p class='kb-muted' role='status'>Loading the file…</p>
    {{/if}}
  </template>
}

export interface FileViewSignature {
  Args: {
    /** The id of the file. */
    id: string
  }
}

export default class FileView extends Component<FileViewSignature> {
  @service declare files: FilesService
  @service declare session: SessionService

  @tracked file: DocumentEntry | null = null
  @tracked status: 'loading' | 'ready' | 'missing' | 'failed' = 'loading'

  constructor(owner: Owner, args: FileViewSignature['Args']) {
    super(owner, args)
    void this.load()
  }

  async load(): Promise<void> {
    try {
      const file = await this.files.find(this.args.id)
      if (isDestroying(this)) return
      this.file = file
      this.status = file ? 'ready' : 'missing'
    } catch {
      if (!isDestroying(this)) this.status = 'failed'
    }
  }

  get readOnly(): boolean {
    return !this.session.canEdit
  }

  get isMissing(): boolean {
    return this.status === 'missing'
  }

  get isFailed(): boolean {
    return this.status === 'failed'
  }

  <template>
    <article data-test-file={{@id}}>
      {{#if this.file}}
        <header class='kb-page-head'>
          <LinkTo @route='org.files.index' class='kb-file-back'>All the files</LinkTo>
          <h1 data-test-file-name>{{this.file.name}}</h1>
          {{#if this.readOnly}}
            <p class='kb-muted' data-test-file-read-only>You can read this file. An owner or an
              editor of the team can change it.</p>
          {{/if}}
        </header>
        <FileDocument @file={{this.file}} @readOnly={{this.readOnly}} />
      {{else if this.isMissing}}
        <Empty data-test-file-missing as |e|>
          <e.Header>
            <e.Title>No such file</e.Title>
            <e.Description>The file is in the trash, or it is not there.</e.Description>
          </e.Header>
          <e.Content>
            <LinkTo @route='org.files.index' class='kb-file-back'>All the files</LinkTo>
          </e.Content>
        </Empty>
      {{else if this.isFailed}}
        <p class='kb-error' role='alert' data-test-file-error>The file did not load. Load the page
          again.</p>
      {{else}}
        <p class='kb-muted' role='status'>Loading the file…</p>
      {{/if}}
    </article>
  </template>
}
