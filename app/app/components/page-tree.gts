// The tree of the index: each project, its groups, and the pages of each group nested by
// `parent`. With `@sidebar` (the workspace), each project has a disclosure button, the project
// and group headers are sticky, and the page of `@activeId` has `aria-current="page"`.
import Component from '@glimmer/component'
import type { TOC } from '@ember/component/template-only'
import { tracked } from '@glimmer/tracking'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { array, fn } from '@ember/helper'
import { LinkTo } from '@ember/routing'
import { modifier } from 'ember-modifier'
import { Badge, Icon } from '@ember-joinery/ember'
import { CHEVRON } from 'kb/lib/icons'
import type KbService from 'kb/services/kb'
import { currentOrg } from 'kb/lib/org'
import type { TreeGroup, TreePage, TreeProject } from 'kb/lib/kb-index'
import { kindLabel } from 'kb/lib/enums'

const deeper = (depth: number | undefined) => (depth ?? 0) + 1
const pageCount = (n: number) => (n === 1 ? '1 page' : `${n} pages`)
/** The one group of a project needs no title in the sidebar. */
const isOnly = (groups: TreeGroup[]) => groups.length === 1
const isActive = (id: string, activeId: string | null | undefined) => id === activeId
const current = (id: string, activeId: string | null | undefined) =>
  isActive(id, activeId) ? 'page' : undefined

/** Scrolls the active row into the view of the tree, once. */
const inView = modifier((element: HTMLElement, [active]: [boolean]) => {
  if (active) element.scrollIntoView({ block: 'nearest' })
})

const TreeNode: TOC<{
  Args: { node: TreePage; depth?: number; activeId?: string | null }
}> = <template>
  <li class='kb-tree-page' data-test-tree-page={{@node.page.id}}>
    <LinkTo
      @route='page'
      @models={{array (currentOrg) @node.page.id}}
      class='kb-tree-link'
      aria-current={{current @node.page.id @activeId}}
      data-test-tree-link
      {{inView (isActive @node.page.id @activeId)}}
    >
      <span
        class='kb-tree-title'
        data-test-tree-page-title
        data-depth='{{if @depth @depth 0}}'
      >{{@node.page.title}}</span>
      <Badge @variant='outline' class='kb-kind'>{{kindLabel @node.page.kind}}</Badge>
      {{#if @node.page.status}}<span
          class='kb-muted kb-tree-status'
        >{{@node.page.status}}</span>{{/if}}
    </LinkTo>
    {{#if @node.children.length}}
      <ul class='kb-tree-children'>
        {{#each @node.children key='page.id' as |child|}}
          <TreeNode @node={{child}} @depth={{deeper @depth}} @activeId={{@activeId}} />
        {{/each}}
      </ul>
    {{/if}}
  </li>
</template>

/** One group of a project: its title and its pages. */
const TreeGroupList: TOC<{
  Args: { group: TreeGroup; noTitle?: boolean; activeId?: string | null }
}> = <template>
  <div class='kb-tree-group' data-test-tree-group={{@group.id}}>
    {{#unless @noTitle}}
      <h3 class='kb-tree-group-title' data-test-tree-group-title>{{@group.title}}</h3>
    {{/unless}}
    <ul class='kb-tree-pages'>
      {{#each @group.pages key='page.id' as |node|}}
        <TreeNode @node={{node}} @activeId={{@activeId}} />
      {{/each}}
    </ul>
  </div>
</template>

/** One project of the sidebar: a disclosure button, then its groups, with a title for two or more. */
const SideProject: TOC<{
  Args: {
    entry: TreeProject
    open: boolean
    onToggle: (slug: string) => void
    activeId?: string | null
  }
}> = <template>
  <section
    class='kb-tree-project'
    aria-labelledby='side-project-{{@entry.project.slug}}'
    data-test-tree-project={{@entry.project.slug}}
  >
    <h2
      id='side-project-{{@entry.project.slug}}'
      class='kb-tree-project-name'
      data-test-tree-project-name
    >
      <button
        type='button'
        class='kb-tree-toggle'
        aria-expanded={{if @open 'true' 'false'}}
        aria-controls='side-pages-{{@entry.project.slug}}'
        data-test-tree-toggle={{@entry.project.slug}}
        {{on 'click' (fn @onToggle @entry.project.slug)}}
      >
        {{@entry.project.name}}
        <Icon @icon={{CHEVRON}} @size={{16}} class='kb-tree-chev' />
      </button>
    </h2>
    <div id='side-pages-{{@entry.project.slug}}' hidden={{if @open false true}}>
      {{#each @entry.groups key='id' as |group|}}
        <TreeGroupList @group={{group}} @noTitle={{isOnly @entry.groups}} @activeId={{@activeId}} />
      {{/each}}
    </div>
  </section>
</template>

/** One project of the home page: its name, its problem and its groups. */
const ProjectTree: TOC<{ Args: { entry: TreeProject } }> = <template>
  <section
    class='kb-tree-project'
    aria-labelledby='project-{{@entry.project.slug}}'
    data-test-tree-project={{@entry.project.slug}}
  >
    <h2
      id='project-{{@entry.project.slug}}'
      class='kb-tree-project-name'
      data-test-tree-project-name
    >
      {{@entry.project.name}}
      <span class='kb-muted'>{{pageCount @entry.count}}</span>
    </h2>
    {{#if @entry.project.problem}}
      <p class='kb-muted'>{{@entry.project.problem}}</p>
    {{/if}}
    {{#each @entry.groups key='id' as |group|}}
      <TreeGroupList @group={{group}} />
    {{/each}}
  </section>
</template>

export interface PageTreeSignature {
  Args: {
    /** The tree of the sidebar: disclosures, sticky headers and the active page. */
    sidebar?: boolean
    /** The id of the page in view. */
    activeId?: string | null
  }
}

export default class PageTree extends Component<PageTreeSignature> {
  @service declare kb: KbService

  /** The slugs of the closed projects of the sidebar. */
  @tracked closed: ReadonlySet<string> = new Set()

  isOpen = (slug: string): boolean => !this.closed.has(slug)

  toggle = (slug: string): void => {
    const closed = new Set(this.closed)
    if (!closed.delete(slug)) closed.add(slug)
    this.closed = closed
  }

  <template>
    {{#if @sidebar}}
      <div class='kb-tree kb-tree--side' data-test-tree>
        {{#each this.kb.tree key='project.slug' as |entry|}}
          <SideProject
            @entry={{entry}}
            @open={{this.isOpen entry.project.slug}}
            @onToggle={{this.toggle}}
            @activeId={{@activeId}}
          />
        {{/each}}
      </div>
    {{else}}
      <div class='kb-tree' data-test-tree>
        {{#each this.kb.tree key='project.slug' as |entry|}}
          <ProjectTree @entry={{entry}} />
        {{/each}}
      </div>
    {{/if}}
  </template>
}
