// The files: the Drive of Inlay (`DriveHarness` reads it) and one open file.
import { ComponentHarness, role, testId } from '@harnessed-ts/core'
import { AvatarStackHarness, EditorHarness } from '@dovetail-ts/test-support'
import { harnessOf, host } from './host.ts'

const clean = (text: string) => text.replace(/\s+/g, ' ').trim()

/** One file: its name, its people and its editor. */
export class FileHarness extends ComponentHarness {
  async name(): Promise<string> {
    return clean(await this.elementBy(testId('file-name')).text())
  }

  /** `text` or `outline`: the editor that the page shows, or null. */
  async kind(): Promise<string | null> {
    const pane = this.elementBy(testId('file-body'))
    return (await pane.count()) ? pane.attribute('data-test-file-body') : null
  }

  async isMissing(): Promise<boolean> {
    return (await this.elementBy(testId('file-missing')).count()) > 0
  }

  async error(): Promise<string> {
    const error = this.elementBy(testId('file-error'))
    return (await error.count()) ? clean(await error.text()) : ''
  }

  /** The message when the server refused the file or a change of it, or ''. */
  async refusal(): Promise<string> {
    const refusal = this.elementBy(testId('file-refused'))
    return (await refusal.count()) ? clean(await refusal.text()) : ''
  }

  async isReadOnly(): Promise<boolean> {
    return (await this.elementBy(testId('file-read-only')).count()) > 0
  }

  /** The names of the people in the file (the avatars). */
  async people(): Promise<string[]> {
    return this.childHarness(harnessOf(AvatarStackHarness)).names()
  }

  /** True when the text takes input. */
  async isEditable(): Promise<boolean> {
    const text = this.elementBy(role('textbox'))
    return (
      (await text.attribute('contenteditable')) === 'true' &&
      (await text.attribute('aria-readonly')) !== 'true'
    )
  }

  get editor(): EditorHarness {
    return this.childHarness(harnessOf(EditorHarness))
  }

  /** Clicks a tool of the outline. */
  async press(tool: 'Add an item' | 'Undo'): Promise<void> {
    await this.elementBy(role('button', { name: tool })).click()
  }

  async back(): Promise<void> {
    await this.elementBy(role('link', { name: 'All the files' })).click()
  }
}
host(FileHarness, testId('file'))
