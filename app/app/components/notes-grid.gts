// The notes in a grid, the last changed first. Enter or a double click on a row opens the note.
import Component from '@glimmer/component'
import { service } from '@ember/service'
import { LinkTo } from '@ember/routing'
import { array, hash } from '@ember/helper'
import type RouterService from '@ember/routing/router-service'
import { Badge } from '@ember-joinery/ember'
import { LatticeGrid } from '@ember-lattice/ember'
import type { GridRow } from '@ember-lattice/ember'
import { timeAgo } from 'kb/lib/time'
import type { NoteRow } from './notes-list.gts'

const rowId = (row: NoteRow): string => row.id
const ago = (iso: unknown): string => timeAgo(typeof iso === 'string' ? iso : undefined)

export default class NotesGrid extends Component<{ Args: { rows: NoteRow[] } }> {
  @service declare router: RouterService

  open = ({ row }: { row: GridRow }): void => {
    void this.router.transitionTo('notes.note', row.id)
  }

  <template>
    <div class='kb-grid-box'>
      <LatticeGrid
        @data={{@rows}}
        @label='Notes'
        @getRowId={{rowId}}
        @initialState={{hash sorting=(array (hash id='updatedAt' desc=true))}}
        @onCellActivate={{this.open}}
        as |g|
      >
        <g.Column @id='title' @label='Title' @sortable={{true}} @flex={{3}}>
          <:cell as |c|>
            <LinkTo
              @route='notes.note'
              @model={{c.data.id}}
              data-test-notes-open={{c.data.id}}
            >{{c.data.title}}</LinkTo>
          </:cell>
        </g.Column>
        <g.Column @id='project' @label='Project' @sortable={{true}} @flex={{1}} />
        <g.Column @id='status' @label='Status' @size={{130}}>
          <:cell as |c|>
            <Badge
              @variant={{c.data.status.badge}}
              class={{c.data.status.className}}
            >{{c.data.status.label}}</Badge>
          </:cell>
        </g.Column>
        <g.Column @id='owner' @label='Owner' @sortable={{true}} @flex={{1}} />
        <g.Column @id='updatedAt' @label='Changed' @sortable={{true}} @size={{120}}>
          <:cell as |c|>{{ago c.value}}</:cell>
        </g.Column>
        <g.Column @id='publish' @label='Publish' @size={{170}}>
          <:cell as |c|>
            <Badge
              @variant={{c.data.publish.badge}}
              class={{c.data.publish.className}}
            >{{c.data.publish.label}}</Badge>
          </:cell>
        </g.Column>
      </LatticeGrid>
    </div>
  </template>
}
