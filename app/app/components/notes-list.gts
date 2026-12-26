// The notes, in a Lattice grid (title, project, status, owner, age, publish) or on a Lattice board
// by status, where a card moves to another status. The filters (status and text) are over both.
// The list is live: it loads `GET /api/documents`, and the `kb` room sends each change of a note.
import Component from '@glimmer/component'
import type Owner from '@ember/owner'
import { tracked } from '@glimmer/tracking'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { Button, Empty } from '@ember-joinery/ember'
import type { DovetailService } from '@dovetail-ts/ember'
import { DocumentStatus, PublishState } from 'kb/lib/enums'
import { kbRoom, nameOf, noteFields } from 'kb/lib/records'
import type FlagsService from 'kb/services/flags'
import type KbService from 'kb/services/kb'
import type NotesService from 'kb/services/notes'
import EmptyMessage from './empty-message.gts'
import NotesBoard from './notes-board.gts'
import NotesFilters from './notes-filters.gts'
import NotesGrid from './notes-grid.gts'
import NotesNone from './notes-none.gts'

/** One row of the grid, and one card of the board: one note. */
export interface NoteRow {
  id: string
  title: string
  project: string
  status: DocumentStatus
  owner: string
  /** ISO 8601. It sorts as the time. */
  updatedAt: string
  publish: PublishState
}

export type NotesView = 'table' | 'board'

export default class NotesList extends Component {
  @service declare dovetail: DovetailService
  @service declare flags: FlagsService
  @service declare kb: KbService
  @service declare notes: NotesService

  @tracked view: NotesView = 'table'
  @tracked statusFilter = 'all'
  @tracked query = ''
  @tracked loading = true
  @tracked error: string | null = null
  /** The error of the last move on the board. */
  @tracked moveError: string | null = null

  constructor(owner: Owner, args: object) {
    super(owner, args)
    this.dovetail.subscribe(this, kbRoom())
    void this.load()
  }

  async load(): Promise<void> {
    this.loading = true
    this.error = null
    try {
      await this.notes.load()
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error)
    } finally {
      this.loading = false
    }
  }

  get allRows(): NoteRow[] {
    return this.notes.all.map(note => ({
      id: note.id,
      title: note.title,
      project: this.kb.project(note.project)?.name ?? note.project,
      status: note.status ?? DocumentStatus.Draft,
      owner: nameOf(note.owner),
      updatedAt: note.updatedAt ?? '',
      publish: note.publish?.state ?? PublishState.None,
    }))
  }

  get rows(): NoteRow[] {
    const words = this.query.trim().toLowerCase()
    return this.allRows.filter(row => {
      if (this.statusFilter !== 'all' && row.status.value !== this.statusFilter) return false
      if (!words) return true
      return [row.title, row.project, row.owner].some(text => text.toLowerCase().includes(words))
    })
  }

  get count(): string {
    const n = this.rows.length
    return n === 1 ? '1 note' : `${n} notes`
  }

  get isBoard(): boolean {
    return this.view === 'board'
  }

  show = (view: NotesView): void => {
    this.view = view
  }

  setStatus = (value: string): void => {
    this.statusFilter = value
  }

  setQuery = (value: string): void => {
    this.query = value
  }

  clear = (): void => {
    this.statusFilter = 'all'
    this.query = ''
  }

  /** True when the team has no note at all, in the workspace. A filter has nothing to do then. */
  get isNew(): boolean {
    return this.flags.viewerV2 && !this.loading && !this.error && !this.allRows.length
  }

  /** What the filters do not find, in the workspace, or null when they find a note. */
  get noMatch(): string | null {
    if (!this.flags.viewerV2 || this.loading || this.rows.length) return null
    const query = this.query.trim()
    const status = DocumentStatus.valueFor(this.statusFilter)?.label
    const text = query ? `No notes match “${query}”` : 'No notes'
    return status ? `${text} with the status ${status}` : text
  }

  /** A card that moves to another lane: the note gets that status. */
  move = async (row: NoteRow, toLane: string): Promise<void> => {
    this.moveError = null
    const note = this.notes.note(row.id)
    if (!note || note.status?.value === toLane) return
    try {
      await this.notes.save(note, { ...noteFields(note), status: toLane })
    } catch (error) {
      this.moveError = error instanceof Error ? error.message : String(error)
      throw error
    }
  }

  <template>
    <section class='kb-notes' data-test-notes-list>
      {{#unless this.isNew}}
        <NotesFilters
          @status={{this.statusFilter}}
          @onStatus={{this.setStatus}}
          @query={{this.query}}
          @onQuery={{this.setQuery}}
          @count={{this.count}}
          @view={{this.view}}
          @onView={{this.show}}
        />
      {{/unless}}

      {{#if this.error}}
        <p class='kb-error' role='alert' data-test-notes-error>The notes did not load:
          {{this.error}}</p>
      {{else if this.isNew}}
        <NotesNone />
      {{else if this.noMatch}}
        <EmptyMessage @title={{this.noMatch}} data-test-notes-empty='no-match'>
          <Button @variant='outline' data-test-notes-clear {{on 'click' this.clear}}>
            Clear the filter
          </Button>
        </EmptyMessage>
      {{else if this.isBoard}}
        <NotesBoard @rows={{this.rows}} @onMove={{this.move}} @error={{this.moveError}} />
      {{else if this.rows.length}}
        <NotesGrid @rows={{this.rows}} />
      {{else if this.loading}}
        <p class='kb-muted' data-test-notes-loading>Loading the notes…</p>
      {{else}}
        <Empty data-test-notes-empty as |e|>
          <e.Header>
            <e.Title>No note</e.Title>
            <e.Description>No note matches the filters. Write a new one.</e.Description>
          </e.Header>
        </Empty>
      {{/if}}
    </section>
  </template>
}
