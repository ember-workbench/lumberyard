// The buttons of a thread card: Reply and Resolve, or Reopen for a resolved thread.
import type { TOC } from '@ember/component/template-only'
import { on } from '@ember/modifier'
import { Button } from '@ember-joinery/ember'

export interface ThreadActionsSignature {
  Args: {
    resolved: boolean
    onReply: () => void
    onResolve: () => unknown
    onReopen: () => unknown
  }
}

const ThreadActions: TOC<ThreadActionsSignature> = <template>
  <div class='kb-thread-actions'>
    {{#unless @resolved}}
      <Button @variant='outline' @size='sm' data-test-thread-reply {{on 'click' @onReply}}>
        Reply
      </Button>
      <Button @variant='ghost' @size='sm' data-test-thread-resolve {{on 'click' @onResolve}}>
        Resolve
      </Button>
    {{else}}
      <Button @variant='ghost' @size='sm' data-test-thread-reopen {{on 'click' @onReopen}}>
        Reopen
      </Button>
    {{/unless}}
  </div>
</template>

export default ThreadActions
