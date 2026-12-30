import type { TOC } from '@ember/component/template-only'
import NoteView from 'kb/components/note-view'
import type { NoteModel } from 'kb/routes/org/notes/note'

/** The model in a list: `#each` with a key makes a new view (and room) for another note. */
const one = (model: NoteModel): NoteModel[] => [model]

const NoteTemplate: TOC<{ Args: { model: NoteModel } }> = <template>
  <div class='kb-page kb-page--wide' data-test-route='notes/note'>
    {{#each (one @model) key='id' as |model|}}
      <NoteView @id={{model.id}} />
    {{/each}}
  </div>
</template>

export default NoteTemplate
