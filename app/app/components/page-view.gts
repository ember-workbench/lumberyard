// A page of the index: its head (title, kind, status, owner), then the page in a frame with its
// comments (`PageReader`). In the workspace, a toolbar takes the place
// of the head: the page shows its own title and meta, so the app does not repeat them (FR-5).
import Component from '@glimmer/component'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { LinkTo } from '@ember/routing'
import { Badge, Breadcrumb, Button, Empty, Icon } from '@ember-joinery/ember'
import { DocumentKind } from 'kb/lib/enums'
import { PANEL_RIGHT } from 'kb/lib/icons'
import type { IndexPage } from 'kb/lib/kb-index'
import type FlagsService from 'kb/services/flags'
import type KbService from 'kb/services/kb'
import type LayoutService from 'kb/services/layout'
import { SHORTCUT } from 'kb/services/layout'
import PageReader from './page-reader.gts'

const kindLabel = (kind: string) => DocumentKind.valueFor(kind)?.label ?? kind

/** One frame for each page: a new page makes a new frame, with a new state. */
const keyed = (page: IndexPage) => [page]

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
  @service declare layout: LayoutService

  inspectorTitle = `Side panel (${SHORTCUT.inspector})`

  get projectName(): string {
    const page = this.args.page
    return page ? (this.kb.project(page.project)?.name ?? page.project) : ''
  }

  <template>
    {{#if @page}}
      <article class='kb-reader' data-test-page-view={{@page.id}}>

        <header class='kb-toolbar' data-test-page-toolbar>
          <Breadcrumb class='kb-toolbar-crumbs' as |b|>
            <b.List>
              <b.Item data-test-crumb>{{this.projectName}}</b.Item>
              {{#if @page.group}}
                <b.Separator>/</b.Separator>
                <b.Item data-test-crumb>{{@page.group}}</b.Item>
              {{/if}}
              <b.Separator>/</b.Separator>
              <b.Item data-test-crumb>
                <b.Page data-test-page-title>{{@page.title}}</b.Page>
              </b.Item>
            </b.List>
          </Breadcrumb>
          <Badge @variant='outline' class='kb-kind' data-test-page-badge>
            {{kindLabel @page.kind}}
          </Badge>
          {{#if @page.status}}
            <Badge @variant='secondary' data-test-page-badge data-test-page-status>
              {{@page.status}}
            </Badge>
          {{/if}}
          <div class='kb-toolbar-tools'>
            {{#if @page.url}}
              <a
                href={{@page.url}}
                target='_blank'
                rel='noopener noreferrer'
                class='kb-toolbar-link'
                data-test-page-published
              >Open the published page</a>
            {{/if}}
            <Button
              @variant='ghost'
              @size='icon'
              aria-controls='kb-inspector'
              aria-expanded={{if this.layout.inspectorShown 'true' 'false'}}
              aria-label='Side panel'
              aria-keyshortcuts='Control+. Meta+.'
              title={{this.inspectorTitle}}
              data-test-inspector-toggle
              {{on 'click' this.layout.toggleInspector}}
            >
              <Icon @icon={{PANEL_RIGHT}} @size={{16}} />
            </Button>
          </div>
        </header>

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
    {{/if}}
  </template>
}
