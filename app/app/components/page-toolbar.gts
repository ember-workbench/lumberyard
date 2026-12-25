// The toolbar of a page in the workspace (FR-5): where the page is, its kind and its status, the
// link to the published page, and the button of the inspector.
import Component from '@glimmer/component'
import type { TOC } from '@ember/component/template-only'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { Badge, Breadcrumb, Button, Icon } from '@ember-joinery/ember'
import { kindLabel } from 'kb/lib/enums'
import { PANEL_RIGHT } from 'kb/lib/icons'
import type { IndexPage } from 'kb/lib/kb-index'
import type LayoutService from 'kb/services/layout'
import { SHORTCUT } from 'kb/services/layout'

interface PageArgs {
  Args: {
    page: IndexPage
    /** The name of the project of the page. */
    project: string
  }
}

const Crumbs: TOC<PageArgs> = <template>
  <Breadcrumb class='kb-toolbar-crumbs' as |b|>
    <b.List>
      <b.Item data-test-crumb>{{@project}}</b.Item>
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
</template>

class InspectorButton extends Component {
  @service declare layout: LayoutService

  title = `Side panel (${SHORTCUT.inspector})`

  <template>
    <Button
      @variant='ghost'
      @size='icon'
      aria-controls='kb-inspector'
      aria-expanded={{if this.layout.inspectorShown 'true' 'false'}}
      aria-label='Side panel'
      aria-keyshortcuts='Control+. Meta+.'
      title={{this.title}}
      data-test-inspector-toggle
      {{on 'click' this.layout.toggleInspector}}
    >
      <Icon @icon={{PANEL_RIGHT}} @size={{16}} />
    </Button>
  </template>
}

const PageToolbar: TOC<PageArgs> = <template>
  <header class='kb-toolbar' data-test-page-toolbar>
    <Crumbs @page={{@page}} @project={{@project}} />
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
      <InspectorButton />
    </div>
  </header>
</template>

export default PageToolbar
