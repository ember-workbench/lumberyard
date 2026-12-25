// A page of the index: its head (title, kind, status, owner), then the page in a frame with its
// comments (`PageReader`). In the workspace (the flag `kb.viewer-v2`), a toolbar takes the place
// of the head: the page shows its own title and meta, so the app does not repeat them (FR-5).
import Component from '@glimmer/component'
import type { TOC } from '@ember/component/template-only'
import { service } from '@ember/service'
import { LinkTo } from '@ember/routing'
import { Empty } from '@ember-joinery/ember'
import type { IndexPage } from 'kb/lib/kb-index'
import type FlagsService from 'kb/services/flags'
import type KbService from 'kb/services/kb'
import PageHead from './page-head.gts'
import PageToolbar from './page-toolbar.gts'
import PageReader from './page-reader.gts'

/** One frame for each page: a new page makes a new frame, with a new state. */
const keyed = (page: IndexPage) => [page]

/** What the view shows for an id that the index does not have. */
const PageMissing: TOC<{ Args: { id: string } }> = <template>
  <div class='kb-page'>
    <Empty data-test-page-missing as |e|>
      <e.Header>
        <e.Title>No page has this id</e.Title>
        <e.Description>
          The index has no page
          <code>{{@id}}</code>. It may have moved or gone.
        </e.Description>
      </e.Header>
      <e.Content>
        <LinkTo @route='org.index'>See all pages</LinkTo>
      </e.Content>
    </Empty>
  </div>
</template>

export interface PageViewSignature {
  Args: {
    id: string
    page: IndexPage | undefined
    section: string | null
    thread: string | null
    onSection: (section: string | null) => void
    onThread: (thread: string | null) => void
  }
}

export default class PageView extends Component<PageViewSignature> {
  @service declare flags: FlagsService
  @service declare kb: KbService

  get projectName(): string {
    const page = this.args.page
    return page ? (this.kb.project(page.project)?.name ?? page.project) : ''
  }

  <template>
    {{#if @page}}
      <article class='kb-reader' data-test-page-view={{@page.id}}>
        {{#if this.flags.viewerV2}}
          <PageToolbar @page={{@page}} @project={{this.projectName}} />
        {{else}}
          <PageHead @page={{@page}} @project={{this.projectName}} />
        {{/if}}
        {{#each (keyed @page) key='id' as |page|}}
          <PageReader
            @page={{page}}
            @section={{@section}}
            @thread={{@thread}}
            @onSection={{@onSection}}
            @onThread={{@onThread}}
          />
        {{/each}}
      </article>
    {{else}}
      <PageMissing @id={{@id}} />
    {{/if}}
  </template>
}
