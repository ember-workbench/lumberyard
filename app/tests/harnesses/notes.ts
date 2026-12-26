// The notes: the list, the note form, one note, and the comment threads of a note. The grid and
// the board have the Lattice harnesses (`GridHarness`, `BoardHarness`), the editor has Dovetail's
// `EditorHarness`.
import { ComponentHarness, label, role, testId } from '@harnessed-ts/core'
import { AvatarStackHarness, EditorHarness, TypingHarness } from '@dovetail-ts/test-support'
import { harnessOf, host } from './host.ts'

const clean = (text: string) => text.replace(/\s+/g, ' ').trim()

/** `/notes`: the filters, the view switch, and the links of the notes. */
export class NotesListHarness extends ComponentHarness {
  async filterStatus(status: string): Promise<void> {
    await this.elementBy(testId('notes-status')).selectOption(status)
  }

  async filterText(text: string): Promise<void> {
    await this.elementBy(testId('notes-query')).fill(text)
  }

  /** `2 notes`. */
  async total(): Promise<string> {
    return clean(await this.elementBy(testId('notes-count')).text())
  }

  async isEmpty(): Promise<boolean> {
    return (await this.elementBy(testId('notes-empty')).count()) > 0
  }

  /** The message of the empty list, as `No notes yet`, or ''. */
  async emptyTitle(): Promise<string> {
    const title = this.elementBy(testId('empty-title'))
    return (await title.count()) ? clean(await title.text()) : ''
  }

  /** Clicks New note in the message of a team with no note. */
  async writeFirst(): Promise<void> {
    await this.elementBy(testId('notes-first')).click()
  }

  async clearFilter(): Promise<void> {
    await this.elementBy(role('button', { name: 'Clear the filter' })).click()
  }

  async hasFilters(): Promise<boolean> {
    return (await this.elementBy(testId('notes-query')).count()) > 0
  }

  /** The id of each note, in the order of the grid (or of the board, lane by lane). */
  async noteIds(): Promise<(string | null)[]> {
    return this.elementBy(testId('notes-open')).map(link => link.attribute('data-test-notes-open'))
  }

  async titles(): Promise<string[]> {
    return (await this.elementBy(testId('notes-open')).texts()).map(clean)
  }

  async open(index: number): Promise<void> {
    await this.elementBy(testId('notes-open')).nth(index).click()
  }

  async showBoard(): Promise<void> {
    await this.elementBy(role('button', { name: 'Board' })).click()
  }

  async showTable(): Promise<void> {
    await this.elementBy(role('button', { name: 'Table' })).click()
  }
}
host(NotesListHarness, testId('notes-list'))

/** The fields of a note (`components/note-form.gts`), by their labels. */
class NoteFieldsHarness extends ComponentHarness {
  async title(text: string): Promise<void> {
    await this.elementBy(label('Title')).fill(text)
  }

  /** Picks a project by its name. */
  async project(name: string): Promise<void> {
    await this.elementBy(label('Project')).selectOption(name)
  }

  async group(title: string): Promise<void> {
    await this.elementBy(label('Group')).selectOption(title)
  }

  /** Picks the page above the note by its title. */
  async parent(title: string): Promise<void> {
    await this.elementBy(label('Page above it')).selectOption(title)
  }

  async status(name: string): Promise<void> {
    await this.elementBy(label('Status')).selectOption(name)
  }

  /** The value of the chosen option of a select (a project slug, a group id, a page id). */
  async chosen(field: 'Project' | 'Group' | 'Page above it' | 'Status'): Promise<string> {
    const [value] = await this.elementBy(label(field)).selectedOptions()
    return clean(value ?? '')
  }

  async errors(): Promise<string[]> {
    return (await this.elementBy(testId('fw-error')).texts()).map(clean)
  }

  async submit(): Promise<void> {
    await this.elementBy(testId('fw-submit')).click()
  }
}

/** `/notes/new`. */
export class NewNoteHarness extends NoteFieldsHarness {}
host(NewNoteHarness, testId('new-note'))

/** The details form of a note. */
export class NoteDetailsHarness extends NoteFieldsHarness {}
host(NoteDetailsHarness, testId('note-details'))

/** One thread of a note. */
export class NoteThreadHarness extends ComponentHarness {
  /** `open`, `resolved` or `outdated`. */
  async state(): Promise<string | null> {
    return this.self.attribute('data-state')
  }

  async comments(): Promise<string[]> {
    return (await this.elementBy(testId('note-comment-body')).texts()).map(clean)
  }

  async authors(): Promise<string[]> {
    return (await this.elementBy(testId('note-comment-author')).texts()).map(clean)
  }

  async reply(text: string): Promise<void> {
    await this.elementBy(testId('note-thread-reply')).click()
    await this.elementBy(label('Reply')).fill(text)
    await this.elementBy(testId('fw-submit')).click()
  }

  async resolve(): Promise<void> {
    await this.elementBy(testId('note-thread-resolve')).click()
  }

  async reopen(): Promise<void> {
    await this.elementBy(testId('note-thread-reopen')).click()
  }
}
host(NoteThreadHarness, testId('note-thread'))

/** One note: its fields, its editor, its people and its threads. */
export class NoteHarness extends ComponentHarness {
  async title(): Promise<string> {
    return clean(await this.elementBy(testId('note-title')).text())
  }

  async status(): Promise<string> {
    return clean(await this.elementBy(testId('note-status')).text())
  }

  async publishState(): Promise<string> {
    return clean(await this.elementBy(testId('note-publish-state')).text())
  }

  async owner(): Promise<string> {
    return clean(await this.elementBy(testId('note-owner')).text())
  }

  /** `Millwork · Codegen · under Codegen from one contract`. */
  async where(): Promise<string> {
    return clean(await this.elementBy(testId('note-where')).text())
  }

  async isMissing(): Promise<boolean> {
    return (await this.elementBy(testId('note-missing')).count()) > 0
  }

  /** True when the user can only read the note (a member): a notice, and the text takes no input. */
  async isReadOnly(): Promise<boolean> {
    return (await this.elementBy(testId('note-read-only')).count()) > 0
  }

  async canEditDetails(): Promise<boolean> {
    return (await this.elementBy(testId('note-edit-details')).count()) > 0
  }

  async editDetails(): Promise<NoteDetailsHarness> {
    await this.elementBy(testId('note-edit-details')).click()
    return this.childHarness(NoteDetailsHarness)
  }

  get editor(): EditorHarness {
    return this.childHarness(harnessOf(EditorHarness))
  }

  /** The names of the people in the note (the avatars). */
  async people(): Promise<string[]> {
    return this.childHarness(harnessOf(AvatarStackHarness)).names()
  }

  /** Who types: `Ben Okafor is typing`, or ''. */
  async typing(): Promise<string> {
    return clean(await this.childHarness(harnessOf(TypingHarness)).text())
  }

  /** The threads, the open ones first. */
  get threads(): NoteThreadHarness {
    return this.childHarness(NoteThreadHarness)
  }

  /** `1 open thread`. */
  async threadCount(): Promise<string> {
    return clean(await this.elementBy(testId('note-threads-count')).text())
  }

  /** Comments on the selection of the editor (select the text first). */
  async comment(text: string): Promise<void> {
    await this.elementBy(label('Comment on the selected text')).fill(text)
    await this.elementBy(role('button', { name: 'Comment' })).click()
  }

  async threadsError(): Promise<string> {
    return clean(await this.elementBy(testId('note-threads-error')).text())
  }
}
host(NoteHarness, testId('note'))

/** The publish panel of a note (`components/publish-panel.gts`). */
export class PublishPanelHarness extends ComponentHarness {
  /** The state of the chart: `none`, `pending`, `open`, `merged` or `failed`. */
  async state(): Promise<string | null> {
    return this.self.attribute('data-state')
  }

  /** The label of the state, as `Pull request open`. */
  async label(): Promise<string> {
    return clean(await this.elementBy(testId('publish-state')).text())
  }

  async description(): Promise<string> {
    return clean(await this.elementBy(testId('publish-description')).text())
  }

  /** The error, or ''. */
  async error(): Promise<string> {
    const error = this.elementBy(testId('publish-error'))
    return (await error.count()) ? clean(await error.text()) : ''
  }

  /** The URL of the pull request, or null. */
  async prUrl(): Promise<string | null> {
    const link = this.elementBy(testId('publish-pr'))
    return (await link.count()) ? link.attribute('href') : null
  }

  /** The text of the button: `Publish`, `Update the pull request`, `Publish again`, `Retry`. */
  async button(): Promise<string> {
    return clean(await this.elementBy(testId('publish-button')).text())
  }

  async canPublish(): Promise<boolean> {
    return this.elementBy(testId('publish-button')).isEnabled()
  }

  /** True when the publish button shows: an owner or an editor. */
  async hasButton(): Promise<boolean> {
    return (await this.elementBy(testId('publish-button')).count()) > 0
  }

  async publish(): Promise<void> {
    await this.elementBy(testId('publish-button')).click()
  }
}
host(PublishPanelHarness, testId('publish'))
