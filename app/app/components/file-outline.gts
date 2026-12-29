// The editor of an outline: the Inlay `<Outline>` on the live document, with a control that adds
// an item and an undo of the changes of this person.
import Component from '@glimmer/component'
import type Owner from '@ember/owner'
import { registerDestructor } from '@ember/destroyable'
import { on } from '@ember/modifier'
import { tracked } from '@glimmer/tracking'
import type { DocHandle } from '@dovetail-ts/crdt'
import { Button } from '@ember-joinery/ember'
import { RecordHistory, openDoc, records } from '@inlay-ts/core'
import type { Records } from '@inlay-ts/core'
import { Outline } from '@inlay-ts/ember'
import type { OutlineControls } from '@inlay-ts/ember'

export interface FileOutlineSignature {
  Args: {
    /** The live document. It has the kind `outline`. */
    handle: DocHandle
    /** The name of the file: the accessible name of the outline. */
    name: string
    readOnly: boolean
  }
}

export default class FileOutline extends Component<FileOutlineSignature> {
  readonly history: RecordHistory
  readonly items: Records
  @tracked canUndo = false
  #controls: OutlineControls | null = null

  constructor(owner: Owner, args: FileOutlineSignature['Args']) {
    super(owner, args)
    this.history = new RecordHistory(openDoc(args.handle, 'outline').map)
    this.items = records(this.history.map)
    // A change of another person can end an undo, so read it after each change of the items too.
    const read = () => (this.canUndo = this.history.canUndo)
    registerDestructor(this, this.history.onChange(read))
    registerDestructor(this, this.items.onChange(read))
  }

  takeControls = (controls: OutlineControls): void => {
    this.#controls = controls
  }

  add = (): void => this.#controls?.addLast()
  undo = (): void => void this.history.undo()

  <template>
    {{#unless @readOnly}}
      <div class='kb-file-tools'>
        <Button @variant='outline' @size='sm' {{on 'click' this.add}}>Add an item</Button>
        {{! It keeps the focus when nothing is left to undo, so it is not `disabled`. }}
        <Button
          @variant='ghost'
          @size='sm'
          aria-disabled={{if this.canUndo 'false' 'true'}}
          {{on 'click' this.undo}}
        >Undo</Button>
      </div>
    {{/unless}}
    <Outline
      @records={{this.items}}
      @history={{this.history}}
      @label={{@name}}
      @awareness={{@handle.awareness}}
      @readOnly={{@readOnly}}
      @onReady={{this.takeControls}}
    />
  </template>
}
