// What the list of the notes shows for a team with no note yet: what a note is for, and New note for
// a person who can write one.
import Component from '@glimmer/component'
import { service } from '@ember/service'
import { LinkTo } from '@ember/routing'
import type SessionService from 'kb/services/session'
import EmptyMessage from './empty-message.gts'

export default class NotesNone extends Component {
  @service declare session: SessionService

  <template>
    <EmptyMessage
      @title='No notes yet'
      @text='Write one with the others, then publish it to git as a page.'
      class='kb-notes-none'
      data-test-notes-empty='none'
    >
      {{#if this.session.canEdit}}
        <LinkTo @route='org.notes.new' class='kb-button-link' data-test-notes-first>New note</LinkTo>
      {{/if}}
    </EmptyMessage>
  </template>
}
