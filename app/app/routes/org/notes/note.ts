import Route from '@ember/routing/route'

export interface NoteModel {
  id: string
}

/** `/notes/<id>`: one note, its text and its comments. */
export default class NoteRoute extends Route {
  model(params: { note_id: string }): NoteModel {
    return { id: params.note_id }
  }
}
