// The links of the sidebar: the pages with their count, the comments with the count of the open
// threads, the notes, the files, and the inbox.
import Component from '@glimmer/component'
import type { TOC } from '@ember/component/template-only'
import { service } from '@ember/service'
import { LinkTo } from '@ember/routing'
import { Flag } from '@benchdog-ts/ember'
import { Icon } from '@ember-joinery/ember'
import type { IconNode } from '@ember-joinery/ember/components/icon'
import type SessionService from 'kb/services/session'
import { COMMENTS, FILES, INBOX, NOTES, PAGES } from 'kb/lib/icons'
import InboxMenu from './inbox-menu.gts'

/** One link. Its block is the count after the label. */
const NavItem: TOC<{
  Args: { route: string; org: string; name: string; icon: IconNode; label: string }
  Blocks: { default: [] }
}> = <template>
  <li>
    <LinkTo @route={{@route}} @model={{@org}} class='kb-side-item' data-test-nav={{@name}}>
      <Icon @icon={{@icon}} @size={{16}} />
      <span class='kb-side-label'>{{@label}}</span>
      {{yield}}
    </LinkTo>
  </li>
</template>

export interface SidebarNavSignature {
  Args: {
    /** The current team: the links go to its routes. */
    org: string
    /** The count of the pages. */
    pages: number
    /** The count of the open threads; 0 shows no count. */
    openThreads: number
  }
}

export default class SidebarNav extends Component<SidebarNavSignature> {
  @service declare session: SessionService

  <template>
    <ul class='kb-side-nav'>
      <NavItem @route='org.index' @org={{@org}} @name='pages' @icon={{PAGES}} @label='Pages'>
        <span class='kb-side-count' data-test-pages-count>{{@pages}}</span>
      </NavItem>
      <Flag @key='kb.comments'>
        <NavItem
          @route='org.comments'
          @org={{@org}}
          @name='comments'
          @icon={{COMMENTS}}
          @label='Comments'
        >
          {{#if @openThreads}}
            <span class='kb-side-count' data-test-comments-count>{{@openThreads}}<span
                class='kb-visually-hidden'
              > open</span></span>
          {{/if}}
        </NavItem>
      </Flag>
      <Flag @key='kb.editing'>
        <NavItem @route='org.notes' @org={{@org}} @name='notes' @icon={{NOTES}} @label='Notes' />
      </Flag>
      <Flag @key='lumberyard.files'>
        <NavItem @route='org.files' @org={{@org}} @name='files' @icon={{FILES}} @label='Files' />
      </Flag>
      {{#if this.session.inbox}}
        <li class='kb-side-inbox'>
          {{! The button of Dovetail has no place for an icon, so the icon is over its start. }}
          <Icon @icon={{INBOX}} @size={{16}} />
          <InboxMenu @inbox={{this.session.inbox}} />
        </li>
      {{/if}}
    </ul>
  </template>
}
