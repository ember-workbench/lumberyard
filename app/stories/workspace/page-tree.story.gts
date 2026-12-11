// The page tree of the sidebar: sticky project and group headers, a disclosure for each project,
// and the active page ("Codegen from one contract") with `aria-current="page"`.
import PageTree from 'kb/components/page-tree'
import { Pane, liveSetup, workspaceSetup } from '../support.gts'
import { CODEGEN } from '../../fake/fixtures.ts'

export const story = {
  name: 'Workspace/Page tree',
  parameters: { order: 11 },
  setup: [...liveSetup(), workspaceSetup],
}

export const template = <template>
  <Pane>
    <div class='kb-side'>
      <div class='kb-side-body'>
        <PageTree @activeId={{CODEGEN}} />
      </div>
    </div>
  </Pane>
</template>
