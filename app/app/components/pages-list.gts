// The list of the home page: a section for each project, and a row for each page with its board
// end, its title and what it is about, its kind, its status and its owner.
import type { TOC } from '@ember/component/template-only'
import { LinkTo } from '@ember/routing'
import { kindLabel } from 'kb/lib/enums'
import type { PageRow, PageRowGroup, PageSection } from 'kb/lib/page-list'
import BoardEnd from './board-end.gts'

type IndexOf = (row: PageRow) => number

const Row: TOC<{ Args: { row: PageRow; index: number } }> = <template>
  <li class='kb-row' data-test-page-row={{@row.page.id}}>
    <BoardEnd @finished={{@row.finished}} @index={{@index}} />
    <div class='kb-row-text'>
      <LinkTo
        @route='org.page'
        @model={{@row.page.id}}
        class='kb-row-link'
        data-test-page-row-title
      >
        {{@row.page.title}}
      </LinkTo>
      {{#if @row.about}}
        <p class='kb-row-about' data-test-page-row-about>{{@row.about}}</p>
      {{/if}}
    </div>
    <span class='kb-row-kind'><span class='kb-tag'>{{kindLabel @row.page.kind}}</span></span>
    <span
      class='kb-row-status'
      data-finished={{if @row.finished 'true' 'false'}}
    >{{@row.page.status}}</span>
    <span class='kb-row-owner'>{{@row.page.owner}}</span>
  </li>
</template>

const Group: TOC<{ Args: { group: PageRowGroup; indexOf: IndexOf } }> = <template>
  {{#if @group.title}}<h3 class='kb-rows-title'>{{@group.title}}</h3>{{/if}}
  <ul class='kb-rows'>
    {{#each @group.rows key='page.id' as |row|}}
      <Row @row={{row}} @index={{@indexOf row}} />
    {{/each}}
  </ul>
</template>

/* The name of a section is its whole head: the sidebar has a section with the name of the project. */
const PagesList: TOC<{ Args: { sections: PageSection[]; indexOf: IndexOf } }> = <template>
  {{#each @sections key='slug' as |entry|}}
    <section class='kb-section' aria-labelledby='pages-{{entry.slug}}'>
      <div class='kb-section-head' id='pages-{{entry.slug}}' data-test-page-section-head>
        <h2>{{entry.name}}</h2>
        <span class='kb-section-about'>{{entry.about}}</span>
      </div>
      {{#each entry.groups key='id' as |group|}}
        <Group @group={{group}} @indexOf={{@indexOf}} />
      {{/each}}
    </section>
  {{/each}}
</template>

export default PagesList
