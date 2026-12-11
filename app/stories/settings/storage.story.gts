// The Storage dialog of an owner (the flag `lumberyard.storage-modes`, storage PRD WI-2), as an
// owner of a team with the hosted database sees it: the database choices (Neon and Supabase come
// later), the records choices, and a Postgres URL that moves the data after a short time.
import StorageDialog from 'kb/components/storage-dialog'
import { liveSetup, workspaceSetup } from '../support.gts'

export const story = {
  name: 'Settings/Storage',
  parameters: { order: 20 },
  setup: [
    ...liveSetup(undefined, {
      flags: { 'lumberyard.storage-modes': true },
      owners: ['ana'],
      moveAfter: 3000,
    }),
    workspaceSetup,
  ],
}

const noop = (): void => {}

export const template = <template><StorageDialog @onOpenChange={{noop}} /></template>
