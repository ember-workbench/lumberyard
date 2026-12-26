// The sidebar of the workspace: the team, the search, the links, the
// inbox, the user with the sync state, and the theme button. Its collapse button shows the icon
// rail.
import WorkspaceSidebar from 'kb/components/workspace-sidebar'
import { Pane, liveSetup, workspaceSetup } from '../support.gts'

export const story = {
  name: 'Workspace/Sidebar',
  parameters: { order: 10 },
  setup: [...liveSetup(undefined, { flags: {} }), workspaceSetup],
}

export const template = <template>
  <Pane>
    <nav class='kb-sidebar' aria-label='Team'>
      <WorkspaceSidebar />
    </nav>
  </Pane>
</template>
