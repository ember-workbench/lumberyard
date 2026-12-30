// The Details tab of the inspector: the owner, the status, the dates and the related pages.
import Component from '@glimmer/component'
import type { TOC } from '@ember/component/template-only'
import { service } from '@ember/service'
import { LinkTo } from '@ember/routing'
import { dateLabel } from 'kb/lib/time'
import type { IndexPage } from 'kb/lib/kb-index'
import type KbService from 'kb/services/kb'

/** The links to the parent and the children of a page. With none, it shows nothing. */
const RelatedPages: TOC<{ Args: { pages: IndexPage[] } }> = <template>
  {{#if @pages.length}}
    <div data-test-detail>
      <dt data-test-detail-term>Related</dt>
      <dd>
        <ul class='kb-details-related'>
          {{#each @pages key='id' as |other|}}
            <li><LinkTo @route='org.page' @model={{other.id}}>{{other.title}}</LinkTo></li>
          {{/each}}
        </ul>
      </dd>
    </div>
  {{/if}}
</template>

export default class PageDetails extends Component<{ Args: { page: IndexPage } }> {
  @service declare kb: KbService

  /** The last date of a change of the page, or its date. */
  get updated(): string {
    return this.args.page.changes.reduce(
      (last, c) => (c.date > last ? c.date : last),
      this.args.page.date,
    )
  }

  /** The parent of the page and its children. */
  get related(): IndexPage[] {
    const { page } = this.args
    const parent = page.parent ? this.kb.page(page.parent) : undefined
    return [...(parent ? [parent] : []), ...this.kb.pages.filter(p => p.parent === page.id)]
  }

  <template>
    <h2 class='kb-inspector-title'>Details</h2>
    <dl class='kb-details'>
      {{#if @page.owner}}
        <div data-test-detail><dt data-test-detail-term>Owner</dt><dd>{{@page.owner}}</dd></div>
      {{/if}}
      {{#if @page.status}}
        <div data-test-detail><dt data-test-detail-term>Status</dt><dd>{{@page.status}}</dd></div>
      {{/if}}
      {{#if @page.date}}
        <div data-test-detail><dt data-test-detail-term>Created</dt><dd>{{dateLabel
              @page.date
            }}</dd></div>
        <div data-test-detail><dt data-test-detail-term>Updated</dt><dd>{{dateLabel
              this.updated
            }}</dd></div>
      {{/if}}
      <RelatedPages @pages={{this.related}} />
    </dl>
  </template>
}
