// The files of the team: the Drive of Inlay on the drive of the (fake) server, with a folder, a
// text and an outline. In the app, a click on a document goes to its page.
import FilesIndex from 'kb/templates/org/files/index'
import { liveSetup, workspaceSetup } from '../support.gts'

export const story = {
  name: 'Live/Files',
  parameters: { order: 9 },
  setup: [
    ...liveSetup(
      async backend => {
        const folder = await backend.drive.newFolder('Offsite')
        await backend.drive.newDocument('Agenda', 'outline', folder.id)
        await backend.drive.newDocument('Release plan', 'outline')
        await backend.drive.newDocument('Meeting text', 'text')
        return {}
      },
      { flags: { 'lumberyard.files': true } },
    ),
    workspaceSetup,
  ],
}

export const template = <template><FilesIndex /></template>
