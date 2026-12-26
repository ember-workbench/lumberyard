// The board end, the sign of a page in the index: pale for a page in work, dark for a finished page.
import BoardEnd from 'kb/components/board-end'
import { markWorkspace } from '../support.gts'

export const story = {
  name: 'Workspace/Board end',
  parameters: { order: 13 },
  setup: markWorkspace,
}

export const template = <template>
  <div style='display: grid; grid-template-columns: 52px 1fr; gap: 14px; align-items: center'>
    <BoardEnd @finished={{false}} @index={{0}} />
    <span>Draft. Fresh cut, pale</span>
    <BoardEnd @finished={{true}} @index={{1}} />
    <span>Accepted. Finished, dark</span>
  </div>
</template>
