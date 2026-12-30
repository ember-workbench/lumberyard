// The notes in a grid, the last changed first. Enter or a double click on a row opens the note. A
// phone has room for the title and the status only.
import Component from '@glimmer/component'
import { service } from '@ember/service'
import { LinkTo } from '@ember/routing'
import { array, hash } from '@ember/helper'
import type RouterService from '@ember/routing/router-service'
import { Badge } from '@ember-joinery/ember'
import { LatticeGrid } from '@ember-lattice/ember'
import type { GridRow } from '@ember-lattice/ember'
import { dateLabel } from 'kb/lib/time'
import type LayoutService from 'kb/services/layout'
import type { NoteRow } from './notes-list.gts'

const rowId = (row: NoteRow): string => row.id

export default class NotesGrid extends Component<{ Args: { rows: NoteRow[] } }> {
  @service declare layout: LayoutService
  @service declare router: RouterService

  open = ({ row }: { row: GridRow }): void => {
    void this.router.transitionTo('org.notes.note', row.id)
  }

  <template>
    <div class='kb-grid-box'>
      <LatticeGrid
        @data={{@rows}}
        @label='Notes'
        @getRowId={{rowId}}
        @rowHeight={{if this.layout.narrow 44}}
        @initialState={{hash sorting=(array (hash id='updatedAt' desc=true))}}
        @onCellActivate={{this.open}}
        as |g|
      >
        <g.Column @id='title' @label='Title' @sortable={{true}} @flex={{3}}>
          <:cell as |c|>
            <LinkTo
              @route='org.notes.note'
              @model={{c.data.id}}
              data-test-notes-open={{c.data.id}}
            >{{c.data.title}}</LinkTo>
          </:cell>
        </g.Column>
        {{#unless this.layout.narrow}}
          <g.Column @id='project' @label='Project' @sortable={{true}} @flex={{1}} />
        {{/unless}}
        <g.Column @id='status' @label='Status' @size={{130}}>
          <:cell as |c|>
            <Badge
              @variant={{c.data.status.badge}}
              class={{c.data.status.className}}
            >{{c.data.status.label}}</Badge>
          </:cell>
        </g.Column>
        {{#unless this.layout.narrow}}
          <g.Column @id='owner' @label='Owner' @sortable={{true}} @flex={{1}} />
          <g.Column @id='updatedAt' @label='Changed' @sortable={{true}} @size={{120}}>
            <:cell as |c|>{{dateLabel c.data.updatedAt}}</:cell>
          </g.Column>
          <g.Column @id='publish' @label='Publish' @size={{170}}>
            <:cell as |c|>
              <Badge
                @variant={{c.data.publish.badge}}
                class={{c.data.publish.className}}
              >{{c.data.publish.label}}</Badge>
            </:cell>
          </g.Column>
        {{/unless}}
      </LatticeGrid>
    </div>
  </template>
}
