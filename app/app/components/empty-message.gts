// An empty list: what is not there, what to do, and the action (the block), at the left edge of the
// list. An icon goes at the left of the title and the text, and spans the two lines.
import type { TOC } from '@ember/component/template-only'
import { Icon } from '@ember-joinery/ember'
import type { IconNode } from '@ember-joinery/ember/components/icon'

export interface EmptyMessageSignature {
  Element: HTMLDivElement
  Args: { title: string; text?: string; icon?: IconNode }
  Blocks: { default: [] }
}

const EmptyMessage: TOC<EmptyMessageSignature> = <template>
  <div class='kb-empty' ...attributes>
    {{#if @icon}}
      <span class='kb-empty-icon' data-test-empty-icon><Icon @icon={{@icon}} @size={{24}} /></span>
    {{/if}}
    <p class='kb-empty-title' data-test-empty-title>{{@title}}</p>
    {{#if @text}}<p class='kb-empty-text' data-test-empty-text>{{@text}}</p>{{/if}}
    {{yield}}
  </div>
</template>

export default EmptyMessage
