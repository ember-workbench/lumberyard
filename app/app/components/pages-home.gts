// The home page of the workspace: the index of the pages with one filter, and at the side the
// recent changes and the open comments. A phone has no side: a line at the end has the last change.
import Component from '@glimmer/component'
import type { TOC } from '@ember/component/template-only'
import { cached, tracked } from '@glimmer/tracking'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { fn } from '@ember/helper'
import { LinkTo } from '@ember/routing'
import { currentOrg } from 'kb/lib/org'
import { filterOf, filtersOf, lastChange, sectionsOf, summaryOf } from 'kb/lib/page-list'
import type { PageFilter, PageRow, PageSection } from 'kb/lib/page-list'
import { changedLabel } from 'kb/lib/time'
import type FlagsService from 'kb/services/flags'
import type KbService from 'kb/services/kb'
import type SessionService from 'kb/services/session'
import EmptyMessage from './empty-message.gts'
import HomeComments from './home-comments.gts'
import PagesList from './pages-list.gts'
import RecentChanges from './recent-changes.gts'

const isOn = (id: string, active: string): boolean => id === active

const Filters: TOC<{
  Args: {
    filters: { filter: PageFilter; count: number }[]
    active: string
    onSelect: (id: string) => void
  }
}> = <template>
  <div class='kb-chips' role='group' aria-label='Filter the pages'>
    {{#each @filters key='filter.id' as |entry|}}
      <button
        type='button'
        class='kb-chip'
        aria-pressed={{if (isOn entry.filter.id @active) 'true' 'false'}}
        data-by-kind={{if entry.filter.byKind 'true' 'false'}}
        data-test-page-filter
        {{on 'click' (fn @onSelect entry.filter.id)}}
      >
        {{entry.filter.label}}
        {{entry.count}}
      </button>
    {{/each}}
  </div>
</template>

export default class PagesHome extends Component {
  @service declare flags: FlagsService
  @service declare kb: KbService
  @service declare session: SessionService

  @tracked filterId = 'all'

  get filters(): { filter: PageFilter; count: number }[] {
    return filtersOf(this.kb.pages)
  }

  @cached
  get sections(): PageSection[] {
    return sectionsOf(this.kb.tree, filterOf(this.filterId))
  }

  get summary(): string {
    return summaryOf(this.kb.pages)
  }

  get last(): { date: string; pages: string } | null {
    return lastChange(this.kb.pages)
  }

  get canWrite(): boolean {
    return this.flags.editing && this.session.canEdit
  }

  get canReadComments(): boolean {
    return this.flags.comments && this.session.canRead
  }

  select = (id: string): void => {
    this.filterId = id
  }

  /** The place of a page in the index: its board end stays the same with each filter. */
  indexOf = (row: PageRow): number => this.kb.pages.indexOf(row.page)

  <template>
    <div class='kb-home-cols'>
      <div class='kb-home-main' data-test-pages-index>
        <header class='kb-home-head'>
          <div>
            <h1 data-test-home-title>Pages</h1>
            <p data-test-home-summary>{{this.summary}}</p>
          </div>
          {{#if this.canWrite}}
            <LinkTo
              @route='org.notes.new'
              @model={{(currentOrg)}}
              class='kb-button-link'
              data-test-home-new-note
            >New note</LinkTo>
          {{/if}}
        </header>
        {{#if this.kb.pages.length}}
          <Filters @filters={{this.filters}} @active={{this.filterId}} @onSelect={{this.select}} />
          <PagesList @sections={{this.sections}} @indexOf={{this.indexOf}} />
        {{else}}
          <EmptyMessage
            @title='No pages yet'
            @text='The PRDs and the ADRs of the repos of the team show here.'
          />
        {{/if}}
        {{#if this.last}}
          <p class='kb-home-last' data-test-last-change>
            {{this.last.pages}}
            {{changedLabel this.last.date}}
          </p>
        {{/if}}
      </div>
      <div class='kb-home-side' data-test-home-side>
        <RecentChanges />
        {{#if this.canReadComments}}
          <HomeComments />
        {{/if}}
      </div>
    </div>
  </template>
}
