import Route from '@ember/routing/route'

export interface FileModel {
  id: string
}

/** `/<org>/files/<id>`: one file, open for the people of the team. */
export default class FileRoute extends Route {
  model(params: { file_id: string }): FileModel {
    return { id: params.file_id }
  }
}
