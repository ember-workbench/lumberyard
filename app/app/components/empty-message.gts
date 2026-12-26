// An empty list: what is not there, what to do, and the action (the block), at the left edge of the
// list.
import type { TOC } from '@ember/component/template-only'

export interface EmptyMessageSignature {
  Element: HTMLDivElement
  Args: { title: string; text?: string }
  Blocks: { default: [] }
}

const EmptyMessage: TOC<EmptyMessageSignature> = <template>
  <div class='kb-empty' ...attributes>
    <p class='kb-empty-title' data-test-empty-title>{{@title}}</p>
    {{#if @text}}<p class='kb-empty-text' data-test-empty-text>{{@text}}</p>{{/if}}
    {{yield}}
  </div>
</template>

export default EmptyMessage
