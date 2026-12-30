import Component from '@glimmer/component'
import { service } from '@ember/service'
import type RouterService from '@ember/routing/router-service'
import { Drive } from '@inlay-ts/ember'
import type { DriveDocument } from '@inlay-ts/ember'
import { FILE_KINDS } from 'kb/components/file-view'
import type FilesService from 'kb/services/files'
import type SessionService from 'kb/services/session'

/** `/<org>/files`: the folders, the documents and the trash of the team. */
export default class FilesIndexTemplate extends Component {
  @service declare files: FilesService
  @service declare router: RouterService
  @service declare session: SessionService

  get readOnly(): boolean {
    return !this.session.canEdit
  }

  open = (file: DriveDocument): void => {
    void this.router.transitionTo('org.files.file', file.id)
  }

  <template>
    <div class='kb-page kb-page--wide' data-test-route='files/index'>
      <header class='kb-page-head'>
        <h1>Files</h1>
        <p class='kb-muted'>The documents that the team writes together. Each change is live.</p>
      </header>
      <Drive
        @drive={{this.files.drive}}
        @kinds={{FILE_KINDS}}
        @onOpen={{this.open}}
        @readOnly={{this.readOnly}}
      />
    </div>
  </template>
}
