// The filters of the notes (status and text), the count of the notes that match, and the switch
// between the table and the board.
import type { TOC } from '@ember/component/template-only'
import { on } from '@ember/modifier'
import { fn } from '@ember/helper'
import { Button, Input, Label, NativeSelect } from '@ember-joinery/ember'
import { STATUSES } from './note-form.gts'
import type { NotesView } from './notes-list.gts'

const STATUS_FILTERS = [
  { value: 'all', label: 'All' },
  ...STATUSES.map(status => ({ value: status.value, label: status.label })),
]

const isView = (view: NotesView, name: NotesView): boolean => view === name

const ViewSwitch: TOC<{ Args: { view: NotesView; onView: (view: NotesView) => void } }> = <template>
  <div class='kb-view-switch' role='group' aria-label='View'>
    <Button
      @variant={{if (isView @view 'table') 'secondary' 'ghost'}}
      @size='sm'
      aria-pressed={{if (isView @view 'table') 'true' 'false'}}
      data-test-notes-view='table'
      {{on 'click' (fn @onView 'table')}}
    >Table</Button>
    <Button
      @variant={{if (isView @view 'board') 'secondary' 'ghost'}}
      @size='sm'
      aria-pressed={{if (isView @view 'board') 'true' 'false'}}
      data-test-notes-view='board'
      {{on 'click' (fn @onView 'board')}}
    >Board</Button>
  </div>
</template>

export interface NotesFiltersSignature {
  Args: {
    /** The value of the status filter: a status, or `all`. */
    status: string
    onStatus: (status: string) => void
    query: string
    onQuery: (query: string) => void
    /** The count of the notes, as `2 notes`. */
    count: string
    view: NotesView
    onView: (view: NotesView) => void
  }
}

const NotesFilters: TOC<NotesFiltersSignature> = <template>
  <div class='kb-filters' role='search'>
    <div class='kb-filter'>
      <Label for='kb-notes-status'>Status</Label>
      <NativeSelect
        id='kb-notes-status'
        @size='sm'
        @name='status'
        @value={{@status}}
        @onValueChange={{@onStatus}}
        data-test-notes-status
        as |s|
      >
        {{#each STATUS_FILTERS as |filter|}}
          <s.Option @value={{filter.value}}>{{filter.label}}</s.Option>
        {{/each}}
      </NativeSelect>
    </div>
    <div class='kb-filter kb-filter--grow'>
      <Label for='kb-notes-query'>Filter</Label>
      <Input
        id='kb-notes-query'
        type='search'
        placeholder='Title, project or owner'
        @value={{@query}}
        @onValueChange={{@onQuery}}
        data-test-notes-query
      />
    </div>
    <p class='kb-muted kb-filter-count' data-test-notes-count>{{@count}}</p>
    <ViewSwitch @view={{@view}} @onView={{@onView}} />
  </div>
</template>

export default NotesFilters
