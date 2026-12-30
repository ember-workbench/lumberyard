// The notes on a board by status. A card that moves to another lane gives the note that status.
import type { TOC } from '@ember/component/template-only'
import { LinkTo } from '@ember/routing'
import { LatticeBoard } from '@ember-lattice/ember'
import { DocumentStatus } from 'kb/lib/enums'
import { STATUSES } from './note-form.gts'
import type { NoteRow } from './notes-list.gts'

const LANES: readonly string[] = STATUSES.map(status => status.value)
const rowId = (row: NoteRow): string => row.id
const laneOf = (row: NoteRow): string => row.status.value
const laneLabel = (lane: string): string => DocumentStatus.valueFor(lane)?.label ?? lane

export interface NotesBoardSignature {
  Args: {
    rows: NoteRow[]
    onMove: (row: NoteRow, toLane: string) => Promise<void>
    /** The error of the last move, or null. */
    error: string | null
  }
}

const NotesBoard: TOC<NotesBoardSignature> = <template>
  {{#if @error}}
    <p class='kb-error' role='alert' data-test-notes-move-error>The move did not save:
      {{@error}}</p>
  {{/if}}
  <div class='kb-board-box'>
    <LatticeBoard
      @items={{@rows}}
      @label='Notes by status'
      @getItemId={{rowId}}
      @lanes={{LANES}}
      @laneOf={{laneOf}}
      @laneLabel={{laneLabel}}
      @onMove={{@onMove}}
      as |row|
    >
      <div class='kb-note-card'>
        <LinkTo
          @route='org.notes.note'
          @model={{row.id}}
          data-test-notes-open={{row.id}}
        >{{row.title}}</LinkTo>
        <span class='kb-muted'>{{row.project}} · {{row.owner}}</span>
      </div>
    </LatticeBoard>
  </div>
</template>

export default NotesBoard
