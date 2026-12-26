# Notes

A note is a document that people write in the app. An agent skill does not write it.

## Write a note

1. Open **Notes** in the sidebar.
2. Click to make a new note, and fill in the form.
3. Write in the editor.

Two people can write in the same note at the same time. The editor is Tiptap on a Yjs document,
through Dovetail. It shows the cursors of the other people.

The route `/<slug>/notes` shows the notes as a table or as a board by status. Drag a card on the
board to change the status of a note.

## The record

| Attribute | Value                                                |
| --------- | ---------------------------------------------------- |
| `title`   | 1 to 200 characters                                  |
| `kind`    | `note`                                               |
| `project` | A project slug, or `workbench`: where the note goes. |
| `group`   | The group of the tree, or `''`                       |
| `parent`  | The page above the note in the tree, or null         |
| `status`  | `draft`, `in-review`, `current` or `superseded`      |
| `publish` | The state of the publish. The server sets it.        |

The body of a note is not an attribute. It is the Yjs document `body` of the room `doc:<id>`.

## Comments on a note

A comment on a note is a Dovetail thread in the Yjs document. The server cannot read the Yjs
document, so the app also writes a `comment-event` (`commented`, `replied` or `resolved`). The
server uses it only to send notifications.

Only an owner or an editor can make, change or publish a note. For a member, the text of a note
takes no input.
