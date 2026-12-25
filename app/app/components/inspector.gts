// The inspector of a page in the workspace (the flag `kb.viewer-v2`): the tabs Comments, Outline
// and Details (Joinery `Tabs`, the WAI-ARIA tabs pattern, with the arrow keys). The page renders
// it in the AppShell Aside region. The Comments tab holds the block (the comment margin), and
// stays rendered while another tab shows, so a comment that is not sent stays.
import Component from '@glimmer/component'
import { service } from '@ember/service'
import { modifier } from 'ember-modifier'
import { Tabs } from '@ember-joinery/ember'
import type { IndexPage } from 'kb/lib/kb-index'
import type LayoutService from 'kb/services/layout'
import { INSPECTOR_TABS } from 'kb/services/layout'
import type { InspectorTab } from 'kb/services/layout'
import PageDetails from './page-details.gts'
import PageOutline from './page-outline.gts'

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

export default class Inspector extends Component<InspectorSignature> {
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

  /** The role and the name of the dialog, while the inspector is the open drawer. */
  get dialog(): { role: 'dialog'; modal: 'true'; label: string } | undefined {
    return this.isDrawer ? { role: 'dialog', modal: 'true', label: 'Side panel' } : undefined
  }

  /** Tells the layout that an inspector is on the screen, so the shortcut can toggle it. */
  mounted = modifier(() => this.layout.mountInspector())

  /** The selected tab takes the focus when the inspector opens as a drawer. */
  focusOn = (value: string): string | undefined => (value === this.tab ? 'inspector' : undefined)

  select = (value: string): void => {
    const tab = INSPECTOR_TABS.find(t => t === value)
    if (tab) this.layout.selectTab(tab)
  }

  <template>
    <div
      class='kb-inspector'
      data-state={{if this.layout.inspectorShown 'open' 'closed'}}
      role={{this.dialog.role}}
      aria-modal={{this.dialog.modal}}
      aria-label={{this.dialog.label}}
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
          <PageOutline @page={{@page}} @section={{@section}} @onSection={{@onSection}} />
        </t.Content>
        <t.Content @value='details' class='kb-inspector-panel'>
          <PageDetails @page={{@page}} />
        </t.Content>
      </Tabs>
    </div>
  </template>
}
