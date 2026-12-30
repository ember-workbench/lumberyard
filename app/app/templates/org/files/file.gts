import type { TOC } from '@ember/component/template-only'
import FileView from 'kb/components/file-view'
import type { FileModel } from 'kb/routes/org/files/file'

/** The model in a list: `#each` with a key makes a new view (and room) for another file. */
const one = (model: FileModel): FileModel[] => [model]

const FileTemplate: TOC<{ Args: { model: FileModel } }> = <template>
  <div class='kb-page kb-page--wide' data-test-route='files/file'>
    {{#each (one @model) key='id' as |model|}}
      <FileView @id={{model.id}} />
    {{/each}}
  </div>
</template>

export default FileTemplate
