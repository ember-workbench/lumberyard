import { service } from '@ember/service'
import Component from '@glimmer/component'
import { Alert } from '@ember-joinery/ember'
import PageSearch from 'kb/components/page-search'
import FeatureOff from 'kb/components/feature-off'
import { currentOrg } from 'kb/lib/org'
import type KbService from 'kb/services/kb'
import type SessionService from 'kb/services/session'
import type FlagsService from 'kb/services/flags'
import { LinkTo } from '@ember/routing'

/** A change of a page, for the recent changes of the workspace home page. */
interface RecentChange {
  id: string
  title: string
  change: string
  author: string
  date: string
}

const RECENT = 10

/** `/<org>`: the pages of the team. */
export default class OrgIndexTemplate extends Component {
  @service declare kb: KbService
  @service declare session: SessionService
  @service declare flags: FlagsService

  /** The last changes of the pages, the newest first (FR-8). */
  get recent(): RecentChange[] {
    return this.kb.pages
      .flatMap(page => page.changes.map(c => ({ id: page.id, title: page.title, ...c })))
      .sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title))
      .slice(0, RECENT)
  }

  get org(): string {
    return currentOrg()
  }

  <template>
    <div class='kb-page kb-home' data-test-home>
      {{#if this.kb.missing}}
        <FeatureOff
          @title='No such team'
          @text={{if
            this.session.signedIn
            'Lumberyard has no team with this name, or you are not in it.'
            'Lumberyard has no public team with this name. Sign in to see the teams that you are in.'
          }}
          data-test-team-missing={{this.org}}
        />
      {{else}}
        <header class='kb-page-head'>
          <h1>{{this.kb.name}}</h1>
          <p class='kb-muted'>
            The PRDs, the ADRs and the other pages of each Workbench project.
            {{#if this.kb.index.changed}}Changed {{this.kb.index.changed}}.{{/if}}
          </p>
        </header>
        {{#if this.kb.error}}
          <Alert @variant='destructive' data-test-index-error as |a|>
            <a.Title>The index did not load</a.Title>
            <a.Description>{{this.kb.error}}</a.Description>
          </Alert>
        {{else}}
          <PageSearch />

          {{! The tree is in the sidebar of the workspace (FR-8). }}
          <section class='kb-recent' aria-labelledby='kb-recent-title' data-test-recent-changes>
            <h2 id='kb-recent-title' class='kb-recent-title'>Recent changes</h2>
            <ul class='kb-recent-list'>
              {{#each this.recent as |item|}}
                <li class='kb-recent-item' data-test-recent-change>
                  <LinkTo @route='page' @model={{item.id}}>{{item.title}}</LinkTo>
                  <span>{{item.change}}</span>
                  <span class='kb-muted'>{{item.author}}, {{item.date}}</span>
                </li>
              {{else}}
                <li class='kb-muted'>No change yet.</li>
              {{/each}}
            </ul>
          </section>

        {{/if}}
      {{/if}}
    </div>
  </template>
}
