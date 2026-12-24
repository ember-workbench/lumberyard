// The Storage dialog of an owner (PRD Storage and Hosting Modes, WI-2, FR-2, FR-10; ADR-0008):
// where the database of the team is, and where its records go. It reads `GET /storage`, and
// saves with `PATCH /storage` (the records) and `PUT /storage/database` (the database). While
// the rows move, it reads `GET /storage` again and shows the state.
import Component from '@glimmer/component'
import type Owner from '@ember/owner'
import { tracked } from '@glimmer/tracking'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { waitForPromise } from '@ember/test-waiters'
import { Badge, Button, Dialog, Input, Label, RadioGroup } from '@ember-joinery/ember'
import { orgApi } from 'kb/lib/org'
import type ApiService from 'kb/services/api'

export type DatabaseChoice = 'hosted' | 'url'
export type RecordChoice = 'postgres' | 'claude'

/** The team database, as `GET /storage` gives it (server: `LinkInfo`). */
export interface TeamDatabase {
  provider: 'url' | 'neon' | 'supabase'
  project: string
  state: 'copying' | 'linked' | 'unlinking' | 'failed'
  error: string
}

export interface StorageInfo {
  org: string
  record: RecordChoice
  database: TeamDatabase | null
}

/** The time between two reads of the state while the rows move. */
export const POLL_MS = 1000

const STATE: Record<TeamDatabase['state'], string> = {
  copying:
    'The data moves to the team database. The team can read, and cannot write, until it ends.',
  unlinking:
    'The data moves back to the hosted database. The team can read, and cannot write, until it ends.',
  linked: 'The team uses its own Postgres.',
  failed: 'The move failed',
}

export interface StorageDialogSignature {
  Args: {
    /** Called with `false` when the dialog closes. The parent then removes it. */
    onOpenChange: (open: boolean) => void
  }
}

export default class StorageDialog extends Component<StorageDialogSignature> {
  @service declare api: ApiService

  @tracked info: StorageInfo | null = null
  @tracked database: DatabaseChoice = 'hosted'
  @tracked record: RecordChoice = 'postgres'
  @tracked url = ''
  @tracked error = ''
  @tracked saving = false
  /** True when the last read of the storage failed: `error` is its error. */
  #lost = false
  #timer: ReturnType<typeof setTimeout> | undefined

  /** The dialog is there only while it is open: it reads the storage at the start. */
  constructor(owner: Owner, args: StorageDialogSignature['Args']) {
    super(owner, args)
    void waitForPromise(this.#load(true))
  }

  willDestroy(): void {
    super.willDestroy()
    clearTimeout(this.#timer)
  }

  async #load(reset: boolean): Promise<void> {
    try {
      const info = await this.api.json<StorageInfo>(orgApi('/storage'))
      if (this.#lost) this.error = ''
      this.#lost = false
      this.#show(info, reset)
    } catch (error) {
      this.error = error instanceof Error ? error.message : 'The storage did not load.'
      this.#lost = true
      // One lost read does not end the wait for the move.
      this.#poll()
    }
  }

  /** Shows the storage. `reset` puts the choices back to the saved ones. */
  #show(info: StorageInfo, reset: boolean): void {
    const was = this.info?.database?.state
    this.info = info
    if (reset || (was && was !== info.database?.state)) {
      this.database = info.database && info.database.state !== 'unlinking' ? 'url' : 'hosted'
      this.record = info.record
    }
    this.#poll()
  }

  /** Reads the state again after a time, while the rows move. */
  #poll(): void {
    clearTimeout(this.#timer)
    // The rows move after the answer: read the state again until the move ends. This timer is
    // not a test waiter, so a test reads the state with a harness that waits.
    if (this.moving && !this.isDestroying)
      this.#timer = setTimeout(() => void this.#load(false), POLL_MS)
  }

  get moving(): boolean {
    const state = this.info?.database?.state
    return state === 'copying' || state === 'unlinking'
  }

  get state(): string {
    const database = this.info?.database
    if (!database) return ''
    const text = STATE[database.state]
    return database.state === 'failed' && database.error ? `${text}: ${database.error}` : text
  }

  get savedDatabase(): DatabaseChoice {
    const database = this.info?.database
    return database && database.state !== 'unlinking' ? 'url' : 'hosted'
  }

  get databaseChanged(): boolean {
    return this.database !== this.savedDatabase || (this.database === 'url' && this.url !== '')
  }

  get canSave(): boolean {
    if (!this.info || this.saving || this.moving) return false
    if (this.database === 'url' && this.databaseChanged && !this.url.trim()) return false
    return this.databaseChanged || this.record !== this.info.record
  }

  chooseDatabase = (value: string): void => {
    if (value === 'hosted' || value === 'url') this.database = value
    this.error = ''
  }

  chooseRecord = (value: string): void => {
    if (value === 'postgres' || value === 'claude') this.record = value
    this.error = ''
  }

  setUrl = (event: Event): void => {
    this.url = (event.target as HTMLInputElement).value
    this.error = ''
  }

  save = (event: Event): void => {
    event.preventDefault()
    if (this.canSave) void waitForPromise(this.#save())
  }

  async #save(): Promise<void> {
    const info = this.info
    if (!info) return
    this.saving = true
    this.error = ''
    try {
      if (this.record !== info.record) {
        await this.api.json(orgApi('/storage'), {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ record: this.record }),
        })
      }
      if (this.databaseChanged) {
        const body =
          this.database === 'hosted' ? { provider: 'hosted' } : { provider: 'url', url: this.url }
        await this.api.json(orgApi('/storage/database'), {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
        // The URL has a password: the dialog does not keep it.
        this.url = ''
      }
      await this.#load(false)
    } catch (error) {
      this.error = error instanceof Error ? error.message : 'The storage did not change.'
    } finally {
      this.saving = false
    }
  }

  <template>
    <Dialog @open={{true}} @onOpenChange={{@onOpenChange}} as |d|>
      <d.Content class='kb-storage' data-test-storage-dialog>
        <d.Header>
          <d.Title>Storage</d.Title>
          <d.Description>Where the data of this team is, and where its records go.</d.Description>
        </d.Header>
        <form class='kb-storage-form' {{on 'submit' this.save}}>
          <fieldset class='kb-storage-group'>
            <legend>Database</legend>
            <RadioGroup
              @value={{this.database}}
              @onValueChange={{this.chooseDatabase}}
              @disabled={{this.moving}}
              aria-label='Database'
              data-test-storage-database
              data-value={{this.database}}
              as |g|
            >
              <div class='kb-storage-choice'>
                <g.Item @value='hosted' id='kb-storage-hosted' />
                <Label for='kb-storage-hosted'>Hosted</Label>
              </div>
              <div class='kb-storage-choice'>
                <g.Item @value='url' id='kb-storage-url' />
                <Label for='kb-storage-url'>Postgres URL</Label>
              </div>
              <div class='kb-storage-choice'>
                <g.Item @value='neon' @disabled={{true}} id='kb-storage-neon' />
                <Label for='kb-storage-neon'>Neon
                  <Badge @variant='secondary'>Coming soon</Badge></Label>
              </div>
              <div class='kb-storage-choice'>
                <g.Item @value='supabase' @disabled={{true}} id='kb-storage-supabase' />
                <Label for='kb-storage-supabase'>Supabase
                  <Badge @variant='secondary'>Coming soon</Badge></Label>
              </div>
            </RadioGroup>
            {{#if this.databaseUrlField}}
              <div class='kb-storage-url'>
                <Label for='kb-storage-url-field'>Database URL</Label>
                <Input
                  id='kb-storage-url-field'
                  type='password'
                  autocomplete='off'
                  spellcheck='false'
                  placeholder='postgres://user:password@host:5432/database'
                  aria-describedby='kb-storage-url-hint'
                  value={{this.url}}
                  {{on 'input' this.setUrl}}
                />
                <p id='kb-storage-url-hint' class='kb-muted'>
                  An empty database. The server copies the data of the team into it. Lumberyard
                  keeps the URL sealed.
                </p>
              </div>
            {{/if}}
          </fieldset>
          <fieldset class='kb-storage-group'>
            <legend>Records</legend>
            <RadioGroup
              @value={{this.record}}
              @onValueChange={{this.chooseRecord}}
              aria-label='Records'
              data-test-storage-record
              data-value={{this.record}}
              as |g|
            >
              <div class='kb-storage-choice'>
                <g.Item @value='postgres' id='kb-storage-postgres' />
                <Label for='kb-storage-postgres'>Postgres keeps them</Label>
              </div>
              <div class='kb-storage-choice'>
                <g.Item @value='claude' id='kb-storage-claude' />
                <Label for='kb-storage-claude'>Claude keeps them</Label>
              </div>
            </RadioGroup>
          </fieldset>
          <p class='kb-storage-state' role='status' aria-live='polite'>
            {{#if this.state}}<span data-test-storage-state>{{this.state}}</span>{{/if}}
          </p>
          {{#if this.error}}
            <p class='kb-livery-error' role='alert' data-test-storage-error>{{this.error}}</p>
          {{/if}}
          <d.Footer>
            <Button @variant='outline' type='button' {{d.close}}>Close</Button>
            <Button type='submit' disabled={{this.saveOff}}>Save</Button>
          </d.Footer>
        </form>
      </d.Content>
    </Dialog>
  </template>

  /** The URL field shows when the owner chooses a new Postgres URL. */
  get databaseUrlField(): boolean {
    return this.database === 'url'
  }

  get saveOff(): boolean {
    return !this.canSave
  }
}
