import Component from '@glimmer/component'
import { tracked } from '@glimmer/tracking'
import { service } from '@ember/service'
import type RouterService from '@ember/routing/router-service'
import NoteForm from 'kb/components/note-form'
import type { NoteFields } from 'kb/lib/records'
import type NotesService from 'kb/services/notes'

/** `/notes/new`: the fields of a new note. The note opens once it is made (a draft). */
export default class NewNoteTemplate extends Component {
  @service declare notes: NotesService
  @service declare router: RouterService

  @tracked error: string | null = null

  create = async (fields: NoteFields): Promise<void> => {
    this.error = null
    try {
      const id = await this.notes.create({ ...fields, status: 'draft' })
      await this.router.transitionTo('org.notes.note', id)
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error)
    }
  }

  cancel = (): void => {
    void this.router.transitionTo('org.notes.index')
  }

  <template>
    <div class='kb-page' data-test-route='notes/new' data-test-new-note>
      <header class='kb-page-head'>
        <h1>New note</h1>
        <p class='kb-muted'>Give the note a title and a place in the tree. You write its text next,
          with the others.</p>
      </header>
      <NoteForm
        @name='new-note'
        @submitLabel='Make the note'
        @onSubmit={{this.create}}
        @onCancel={{this.cancel}}
      />
      {{#if this.error}}
        <p class='kb-error' role='alert' data-test-new-note-error>The note was not made:
          {{this.error}}</p>
      {{/if}}
    </div>
  </template>
}
