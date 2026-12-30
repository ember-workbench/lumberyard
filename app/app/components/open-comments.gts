// The comment threads of all the pages, in a Lattice grid: page, section, quote, author, age and
// state. The filters (state and text) are over the grid; a header sorts its column. The list is
// live: it loads `GET /api/threads`, and the `kb` room sends each change of a thread.
import Component from '@glimmer/component'
import type Owner from '@ember/owner'
import { tracked } from '@glimmer/tracking'
import { service } from '@ember/service'
import { LinkTo } from '@ember/routing'
import { array, hash } from '@ember/helper'
import { on } from '@ember/modifier'
import type RouterService from '@ember/routing/router-service'
import { Badge, Button, Input, Label, NativeSelect } from '@ember-joinery/ember'
import { LatticeGrid } from '@ember-lattice/ember'
import type { GridRow } from '@ember-lattice/ember'
import type { DovetailService } from '@dovetail-ts/ember'
import type { JsonApiDocument } from '@dovetail-ts/protocol'
import { ThreadState } from 'kb/lib/enums'
import { COMMENTS } from 'kb/lib/icons'
import { orgApi } from 'kb/lib/org'
import { kbRoom, nameOf } from 'kb/lib/records'
import type { StoreService } from 'kb/lib/records'
import { cut } from 'kb/lib/text'
import { dateLabel } from 'kb/lib/time'
import type ApiService from 'kb/services/api'
import type CommentsService from 'kb/services/comments'
import type KbService from 'kb/services/kb'
import type LayoutService from 'kb/services/layout'
import EmptyMessage from './empty-message.gts'

/** One row of the grid: one thread. */
export interface CommentRow {
  id: string
  pageId: string
  page: string
  section: string
  quote: string
  author: string
  /** ISO 8601. It sorts as the time. */
  createdAt: string
  state: ThreadState
}

/** The state filter. `active` is each thread that is not resolved: open and outdated. */
export const STATE_FILTERS = [
  { value: 'active', label: 'Not resolved' },
  { value: 'open', label: 'Open' },
  { value: 'outdated', label: 'Outdated' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'all', label: 'All' },
] as const

type StateFilter = (typeof STATE_FILTERS)[number]['value']

function matchesState(state: ThreadState, filter: StateFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'active') return !state.isResolved
  return state.value === filter
}

const QUOTE = 120

export default class OpenComments extends Component {
  @service declare api: ApiService
  @service declare comments: CommentsService
  @service declare dovetail: DovetailService
  @service declare kb: KbService
  @service declare layout: LayoutService
  @service declare router: RouterService
  @service declare store: StoreService

  @tracked stateFilter: StateFilter = 'active'
  @tracked query = ''
  @tracked loading = true
  @tracked error: string | null = null

  constructor(owner: Owner, args: object) {
    super(owner, args)
    this.dovetail.subscribe(this, kbRoom())
    void this.load()
  }

  /** Each thread, with its comments and users, through the ledger of Dovetail. */
  async load(): Promise<void> {
    this.loading = true
    this.error = null
    try {
      this.comments.receive(await this.api.json<JsonApiDocument>(orgApi('/threads')))
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error)
    } finally {
      this.loading = false
    }
  }

  /** Each thread of the store (a thread of a page, not a stub), as a row. */
  get allRows(): CommentRow[] {
    const rows = this.comments.allThreads.flatMap(thread => {
      if (!thread.page) return []
      return [
        {
          id: thread.id,
          pageId: thread.page,
          page: this.kb.pageTitle(thread.page),
          section: this.kb.sectionTitle(thread.page, thread.anchor?.section),
          quote: cut(thread.anchor?.exact ?? '', QUOTE),
          author: nameOf(thread.author),
          createdAt: thread.createdAt ?? '',
          state: thread.state ?? ThreadState.Open,
        },
      ]
    })
    // A phone has no column for the age, so the rows come in the order of the time.
    return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  /** The rows of the filters. */
  get rows(): CommentRow[] {
    const words = this.query.trim().toLowerCase()
    return this.allRows.filter(row => {
      if (!matchesState(row.state, this.stateFilter)) return false
      if (!words) return true
      return [row.page, row.section, row.quote, row.author].some(text =>
        text.toLowerCase().includes(words),
      )
    })
  }

  get count(): string {
    const n = this.rows.length
    return n === 1 ? '1 thread' : `${n} threads`
  }

  setState = (value: string): void => {
    const filter = STATE_FILTERS.find(f => f.value === value)
    if (filter) this.stateFilter = filter.value
  }

  setQuery = (value: string): void => {
    this.query = value
  }

  /** Shows each thread. */
  clear = (): void => {
    this.stateFilter = 'all'
    this.query = ''
  }

  /** True when the team has no thread at all. A filter has nothing to do then. */
  get isNew(): boolean {
    return !this.loading && !this.error && !this.allRows.length
  }

  /** What the filters do not find. */
  get noMatch(): string {
    const query = this.query.trim()
    const filter = STATE_FILTERS.find(f => f.value === this.stateFilter)
    const text = query ? `No threads match “${query}”` : 'No threads'
    return filter && filter.value !== 'all' ? `${text} with the state ${filter.label}` : text
  }

  rowId = (row: CommentRow): string => row.id

  /** Enter or a double click on a row opens the thread in its page. */
  open = ({ row }: { row: GridRow }): void => {
    const data = this.rows.find(r => r.id === row.id)
    if (!data) return
    void this.router.transitionTo('org.page', data.pageId, {
      queryParams: { thread: data.id, section: null },
    })
  }

  <template>
    <section class='kb-open-comments' data-test-open-comments>
      {{#unless this.isNew}}
        <div class='kb-filters' role='search'>
          <div class='kb-filter'>
            <Label for='kb-comments-state'>State</Label>
            <NativeSelect
              id='kb-comments-state'
              @size='sm'
              @name='state'
              @value={{this.stateFilter}}
              @onValueChange={{this.setState}}
              data-test-comments-state
              as |s|
            >
              {{#each STATE_FILTERS as |filter|}}
                <s.Option @value={{filter.value}}>{{filter.label}}</s.Option>
              {{/each}}
            </NativeSelect>
          </div>
          <div class='kb-filter kb-filter--grow'>
            <Label for='kb-comments-query'>Filter</Label>
            <Input
              id='kb-comments-query'
              type='search'
              placeholder='Page, section, quote or author'
              @value={{this.query}}
              @onValueChange={{this.setQuery}}
              data-test-comments-query
            />
          </div>
          <p class='kb-muted kb-filter-count' data-test-comments-count>{{this.count}}</p>
        </div>
      {{/unless}}

      {{#if this.error}}
        <p class='kb-error' role='alert' data-test-comments-error>The comments did not load:
          {{this.error}}</p>
      {{else if this.rows.length}}
        <div class='kb-grid-box'>
          <LatticeGrid
            @data={{this.rows}}
            @label='Comments'
            @getRowId={{this.rowId}}
            @rowHeight={{if this.layout.narrow 44}}
            @initialState={{hash sorting=(array (hash id='createdAt' desc=true))}}
            @onCellActivate={{this.open}}
            as |g|
          >
            <g.Column @id='page' @label='Page' @sortable={{true}} @flex={{2}}>
              <:cell as |c|>
                <LinkTo
                  @route='org.page'
                  @model={{c.data.pageId}}
                  @query={{hash thread=c.data.id section=null}}
                  data-test-comments-open={{c.data.id}}
                >{{c.data.page}}</LinkTo>
              </:cell>
            </g.Column>
            {{#unless this.layout.narrow}}
              <g.Column @id='section' @label='Section' @sortable={{true}} @flex={{1}} />
              <g.Column @id='quote' @label='Quote' @flex={{2}} />
              <g.Column @id='author' @label='Author' @sortable={{true}} @flex={{1}} />
              <g.Column @id='createdAt' @label='Age' @sortable={{true}} @size={{110}}>
                <:cell as |c|>{{dateLabel c.data.createdAt}}</:cell>
              </g.Column>
            {{/unless}}
            <g.Column @id='state' @label='State' @size={{120}}>
              <:cell as |c|>
                <Badge
                  @variant={{c.data.state.badge}}
                  class={{c.data.state.className}}
                >{{c.data.state.label}}</Badge>
              </:cell>
            </g.Column>
          </LatticeGrid>
        </div>
      {{else if this.loading}}
        <p class='kb-muted' data-test-comments-loading>Loading the comments…</p>
      {{else if this.isNew}}
        <EmptyMessage
          @icon={{COMMENTS}}
          @title='No comments yet'
          @text='Select text in any page to start one.'
          data-test-comments-empty='none'
        />
      {{else}}
        <EmptyMessage @title={{this.noMatch}} data-test-comments-empty='no-match'>
          <Button @variant='outline' data-test-comments-clear {{on 'click' this.clear}}>
            Clear the filter
          </Button>
        </EmptyMessage>
      {{/if}}
    </section>
  </template>
}
