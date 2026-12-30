import Component from '@glimmer/component'
import { service } from '@ember/service'
import { LinkTo } from '@ember/routing'
import { oneLine } from 'kb/lib/page-list'
import { dateLabel } from 'kb/lib/time'
import type KbService from 'kb/services/kb'

/** A change of a page, for the recent changes of the workspace home page. */
interface RecentChange {
  id: string
  title: string
  change: string
  author: string
  date: string
}

const RECENT = 10

/** The last changes of the pages of the team, the newest first (FR-8), at the side of the home page. */
export default class RecentChanges extends Component {
  @service declare kb: KbService

  get recent(): RecentChange[] {
    return this.kb.pages
      .flatMap(page => page.changes.map(c => ({ id: page.id, title: page.title, ...c })))
      .sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title))
      .slice(0, RECENT)
  }

  <template>
    <section class='kb-recent' aria-labelledby='kb-recent-title' data-test-recent-changes>
      <h2 id='kb-recent-title' class='kb-recent-title'>Recent changes</h2>
      <ul class='kb-recent-list'>
        {{#each this.recent as |item|}}
          <li class='kb-recent-item' data-test-recent-change>
            <LinkTo @route='org.page' @model={{item.id}}>
              <span>{{item.title}}</span>
              <span class='kb-recent-by'>{{oneLine item.change}},
                {{item.author}},
                {{dateLabel item.date}}</span>
            </LinkTo>
          </li>
        {{else}}
          <li class='kb-recent-none'>No change yet.</li>
        {{/each}}
      </ul>
    </section>
  </template>
}
