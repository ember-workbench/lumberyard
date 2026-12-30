// The open comments at the side of the home page: the newest open threads of the team, each with a
// link to its place in the page. The sidebar loads them, and the `kb` room keeps them live.
import Component from '@glimmer/component'
import { service } from '@ember/service'
import { LinkTo } from '@ember/routing'
import { hash } from '@ember/helper'
import { currentOrg } from 'kb/lib/org'
import { nameOf } from 'kb/lib/records'
import type { CommentThread } from 'kb/lib/records'
import { cut } from 'kb/lib/text'
import type CommentsService from 'kb/services/comments'
import type KbService from 'kb/services/kb'

const SHOWN = 3
const QUOTE = 80

const quote = (thread: CommentThread): string => cut(thread.anchor?.exact ?? '', QUOTE)
const author = (thread: CommentThread): string => nameOf(thread.author)

export default class HomeComments extends Component {
  @service declare comments: CommentsService
  @service declare kb: KbService

  get newest(): CommentThread[] {
    return [...this.comments.openThreads]
      .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))
      .slice(0, SHOWN)
  }

  get more(): number {
    return this.comments.openCount - this.newest.length
  }

  title = (thread: CommentThread): string => this.kb.pageTitle(thread.page)

  <template>
    <section class='kb-recent' aria-labelledby='kb-home-comments' data-test-home-comments>
      <h2 id='kb-home-comments' class='kb-recent-title'>Open comments</h2>
      <ul class='kb-recent-list'>
        {{#each this.newest key='id' as |thread|}}
          <li class='kb-recent-item' data-test-home-open-comments>
            <LinkTo
              @route='org.page'
              @model={{thread.page}}
              @query={{hash thread=thread.id section=null}}
              data-test-home-thread
            >
              <span>“{{quote thread}}”</span>
              <span class='kb-recent-by'>{{this.title thread}}, {{author thread}}</span>
            </LinkTo>
          </li>
        {{else}}
          <li class='kb-recent-none' data-test-home-open-comments>
            None. Select text in any page to start one.
          </li>
        {{/each}}
      </ul>
      {{#if this.more}}
        <LinkTo @route='org.comments' @model={{(currentOrg)}} class='kb-recent-more'>
          {{this.more}}
          more
        </LinkTo>
      {{/if}}
    </section>
  </template>
}
