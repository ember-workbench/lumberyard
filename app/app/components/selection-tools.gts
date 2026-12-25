// What shows under a selection in the page: the "Add comment" button, or the reason why the text
// cannot have a comment.
import type { TOC } from '@ember/component/template-only'
import { on } from '@ember/modifier'
import type { SafeString } from '@ember/template'
import { Button } from '@ember-joinery/ember'

export interface SelectionToolsSignature {
  Args: {
    /** The place over the frame. */
    style: SafeString
    /** True when the selection has an anchor. */
    canAdd: boolean
    problem?: string | null
    onAdd: () => void
  }
}

const SelectionTools: TOC<SelectionToolsSignature> = <template>
  {{#if @canAdd}}
    <Button
      @size='sm'
      class='kb-add-comment'
      style={{@style}}
      data-test-add-comment
      {{on 'click' @onAdd}}
    >Add comment</Button>
  {{else if @problem}}
    <p class='kb-selection-note' style={{@style}} role='status' data-test-selection-note>
      {{@problem}}
    </p>
  {{/if}}
</template>

export default SelectionTools
