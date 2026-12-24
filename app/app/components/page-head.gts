// The head of a page with no workspace: where the page is, its title, and its kind, status, owner
// and date.
import type { TOC } from '@ember/component/template-only'
import { LinkTo } from '@ember/routing'
import { Badge } from '@ember-joinery/ember'
import { kindLabel } from 'kb/lib/enums'
import type { IndexPage } from 'kb/lib/kb-index'

export interface PageHeadSignature {
  Args: {
    page: IndexPage
    /** The name of the project of the page. */
    project: string
  }
}

const PageHead: TOC<PageHeadSignature> = <template>
  <header class='kb-reader-head'>
    <p class='kb-crumbs kb-muted'>
      <LinkTo @route='org.index'>Pages</LinkTo>
      <span aria-hidden='true'>/</span>
      {{@project}}
      {{#if @page.group}}
        <span aria-hidden='true'>/</span>
        {{@page.group}}
      {{/if}}
    </p>
    <h1 data-test-page-title>{{@page.title}}</h1>
    <p class='kb-reader-meta'>
      <Badge @variant='outline' class='kb-kind'>{{kindLabel @page.kind}}</Badge>
      {{#if @page.status}}
        <Badge @variant='secondary' data-test-page-status>{{@page.status}}</Badge>
      {{/if}}
      {{#if @page.owner}}<span>{{@page.owner}}</span>{{/if}}
      {{#if @page.date}}<span class='kb-muted'>{{@page.date}}</span>{{/if}}
      {{#if @page.url}}
        <a href={{@page.url}} target='_blank' rel='noopener noreferrer' class='kb-muted'>
          Published page
        </a>
      {{/if}}
    </p>
  </header>
</template>

export default PageHead
