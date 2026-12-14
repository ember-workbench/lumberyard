// The inspector of a page in the workspace: the tabs Comments, Outline
// and Details (Joinery `Tabs`, the WAI-ARIA tabs pattern, with the arrow keys). The page renders
// it in the AppShell Aside region. The Comments tab holds the block (the comment margin), and
// stays rendered while another tab shows, so a comment that is not sent stays.
import Component from '@glimmer/component'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { fn } from '@ember/helper'
import { LinkTo } from '@ember/routing'
import { modifier } from 'ember-modifier'
import { Tabs } from '@ember-joinery/ember'
import type { IndexPage } from 'kb/lib/kb-index'
import type KbService from 'kb/services/kb'
import type LayoutService from 'kb/services/layout'
import { INSPECTOR_TABS } from 'kb/services/layout'
import type { InspectorTab } from 'kb/services/layout'

export interface InspectorSignature {
  Args: {
    page: IndexPage
    /** The section in view, for the Outline tab. */
    section: string | null
    onSection: (section: string | null) => void
    /** The number of open threads, or null with no Comments tab (the comments are off). */
    commentCount: number | null
  }
  Blocks: { default: [] }
}

const isCurrent = (id: string, section: string | null) => (id === section ? 'location' : undefined)

export default class Inspector extends Component<InspectorSignature> {
  @service declare kb: KbService
  @service declare layout: LayoutService

  get hasComments(): boolean {
    return this.args.commentCount !== null
  }

  /** The selected tab. With no Comments tab, the Outline tab takes its place. */
  get tab(): InspectorTab {
    const tab = this.layout.inspectorTab
    return tab === 'comments' && !this.hasComments ? 'outline' : tab
  }

  /** The open drawer is a modal dialog: LayoutService makes the rest of the app inert. */
  get isDrawer(): boolean {
    return this.layout.drawer === 'inspector'
  }

  /** Tells the layout that an inspector is on the screen, so the shortcut can toggle it. */
  mounted = modifier(() => this.layout.mountInspector())

  /** The selected tab takes the focus when the inspector opens as a drawer. */
  focusOn = (value: string): string | undefined => (value === this.tab ? 'inspector' : undefined)

  select = (value: string): void => {
    const tab = INSPECTOR_TABS.find(t => t === value)
    if (tab) this.layout.selectTab(tab)
  }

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
    <div
      class='kb-inspector'
      data-state={{if this.layout.inspectorShown 'open' 'closed'}}
      role={{if this.isDrawer 'dialog'}}
      aria-modal={{if this.isDrawer 'true'}}
      aria-label={{if this.isDrawer 'Side panel'}}
      data-test-inspector
      {{this.mounted}}
    >
      <Tabs @value={{this.tab}} @onValueChange={{this.select}} as |t|>
        <t.List @variant='line' class='kb-inspector-tabs' aria-label='Tabs of the side panel'>
          {{#if this.hasComments}}
            <t.Trigger
              @value='comments'
              data-drawer-focus={{this.focusOn 'comments'}}
              data-test-tab='comments'
            >
              Comments
              {{#if @commentCount}}<span class='kb-inspector-count'>{{@commentCount}}</span>{{/if}}
            </t.Trigger>
          {{/if}}
          <t.Trigger
            @value='outline'
            data-drawer-focus={{this.focusOn 'outline'}}
            data-test-tab='outline'
          >Outline</t.Trigger>
          <t.Trigger
            @value='details'
            data-drawer-focus={{this.focusOn 'details'}}
            data-test-tab='details'
          >Details</t.Trigger>
        </t.List>
        {{#if this.hasComments}}
          <t.Content @value='comments' @forceMount={{true}} class='kb-inspector-panel'>
            {{yield}}
          </t.Content>
        {{/if}}
        <t.Content @value='outline' class='kb-inspector-panel'>
          <h2 class='kb-inspector-title'>On this page</h2>
          <ul class='kb-outline'>
            {{#each @page.sections key='id' as |section|}}
              <li>
                <button
                  type='button'
                  aria-current={{isCurrent section.id @section}}
                  data-test-outline-item
                  {{on 'click' (fn @onSection section.id)}}
                >{{section.title}}</button>
              </li>
            {{/each}}
          </ul>
        </t.Content>
        <t.Content @value='details' class='kb-inspector-panel'>
          <h2 class='kb-inspector-title'>Details</h2>
          <dl class='kb-details'>
            {{#if @page.owner}}
              <div data-test-detail><dt data-test-detail-term>Owner</dt><dd
                >{{@page.owner}}</dd></div>
            {{/if}}
            {{#if @page.status}}
              <div data-test-detail><dt data-test-detail-term>Status</dt><dd
                >{{@page.status}}</dd></div>
            {{/if}}
            {{#if @page.date}}
              <div data-test-detail><dt data-test-detail-term>Created</dt><dd
                >{{@page.date}}</dd></div>
              <div data-test-detail><dt data-test-detail-term>Updated</dt><dd
                >{{this.updated}}</dd></div>
            {{/if}}
            {{#if this.related.length}}
              <div data-test-detail>
                <dt data-test-detail-term>Related</dt>
                <dd>
                  <ul class='kb-details-related'>
                    {{#each this.related key='id' as |other|}}
                      <li><LinkTo @route='page' @model={{other.id}}>{{other.title}}</LinkTo></li>
                    {{/each}}
                  </ul>
                </dd>
              </div>
            {{/if}}
          </dl>
        </t.Content>
      </Tabs>
    </div>
  </template>
}
