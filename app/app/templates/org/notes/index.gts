import Component from '@glimmer/component'
import { service } from '@ember/service'
import { LinkTo } from '@ember/routing'
import NotesList from 'kb/components/notes-list'
import type SessionService from 'kb/services/session'

/** `/<org>/notes`: the list. An owner or an editor of the team can make a note. */
export default class NotesIndexTemplate extends Component {
  @service declare session: SessionService

  <template>
    <div class='kb-page kb-page--wide' data-test-route='notes/index'>
      <header class='kb-page-head kb-page-head--actions'>
        <div>
          <h1>Notes</h1>
          <p class='kb-muted'>The notes that people write here, live. A note goes to git as a page
            when it is published.</p>
        </div>
        {{#if this.session.canEdit}}
          <LinkTo @route='org.notes.new' class='kb-button-link' data-test-notes-new>New note</LinkTo>
        {{/if}}
      </header>
      <NotesList />
    </div>
  </template>
}
