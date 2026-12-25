// The settings of the team livery (PRD Re-skin and Team Livery, FR-12, FR-13, FR-14, NFR-4), for
// owners. A Formwright form with the name, the mark and the three colours; the contrast check
// runs as the owner types (the adapter gives its errors to the fields), and Save is off while a
// check fails. The server checks again: its 422 errors show on their fields. The logo upload,
// "Use the repo livery" and a preview of the workspace are next to the form.
//
// Security: the name and the mark are text only. The CSS of the preview comes from the checked
// colours only (`appCss`), and the logo is an `img` from the server URL.
import Component from '@glimmer/component'
import { tracked } from '@glimmer/tracking'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { waitForPromise } from '@ember/test-waiters'
import { modifier } from 'ember-modifier'
import { Button } from '@ember-joinery/ember'
import { Form, pojoAdapter } from '@ember-formwright/ember'
import type { ModelAdapter } from '@ember-formwright/ember'
import { LOGO_MAX, appCss, checkDraft } from 'kb/lib/livery'
import type { Livery, LiveryDocument, LiveryDraft } from 'kb/lib/livery'
import { orgApi } from 'kb/lib/org'
import { ApiError } from 'kb/services/api'
import type ApiService from 'kb/services/api'
import type LiveryService from 'kb/services/livery'
import ColourControl from './colour-control.gts'
import LiveryLogo from './livery-logo.gts'
import LiveryPreview from './livery-preview.gts'

const FIELDS = ['name', 'mark', 'accent', 'accentDark', 'paper'] as const
type Field = (typeof FIELDS)[number]
const isField = (value: unknown): value is Field => FIELDS.includes(value as Field)

/** The texts of the PRD for a refused logo, when the answer has no JSON detail (FR-14). */
const LOGO_REFUSED: Record<number, string> = {
  413: 'Use a file of 256 KB or less.',
  415: 'Use a PNG or an SVG file.',
}

/** A promise of the next animation frame: the render of a change is in the DOM then. */
const afterFrame = (): Promise<void> =>
  new Promise(resolve => requestAnimationFrame(() => resolve()))

/** The model of the form: the values that the owner writes, and the errors of the server. */
class Draft implements LiveryDraft {
  @tracked name: string
  @tracked mark: string
  @tracked accent: string
  @tracked accentDark: string
  @tracked paper: string
  /** The 422 errors of the last save, by field. A change of a field removes its error. */
  @tracked server: Partial<Record<Field, string>> = {}

  constructor(livery: Livery) {
    this.name = livery.name
    this.mark = livery.mark
    this.accent = livery.accent
    this.accentDark = livery.accentDark
    this.paper = livery.paper
  }
}

/** The adapter of the form: the live checks and the errors of the server go to the fields. */
const adapter: ModelAdapter<Draft> = {
  get: (model, path) => pojoAdapter.get(model, path),
  set(model, path, value) {
    pojoAdapter.set(model, path, value)
    if (isField(path) && model.server[path])
      model.server = Object.fromEntries(Object.entries(model.server).filter(([f]) => f !== path))
  },
  errorsFor: (model, path) =>
    isField(path)
      ? [checkDraft(model)[path], model.server[path]].filter((m): m is string => Boolean(m))
      : [],
}

export interface LiverySettingsSignature {
  Args: {
    /** The livery of the team when the screen opens. The screen needs one: no default values. */
    livery: Livery
  }
}

export default class LiverySettings extends Component<LiverySettingsSignature> {
  @service declare api: ApiService
  @service declare livery: LiveryService

  @tracked draft = new Draft(this.args.livery)
  /** `Saved.` after a save. */
  @tracked status = ''
  /** An error of a save that is not on a field. */
  @tracked formError = ''
  /** The message of the server for a logo that it refused. */
  @tracked logoError = ''

  /** The livery of the team now. */
  get saved(): Livery {
    return this.livery.livery ?? this.args.livery
  }

  #root: HTMLElement | null = null

  /** Keeps the root element, to move the focus in it. */
  root = modifier((element: HTMLElement) => {
    this.#root = element
    return () => {
      this.#root = null
    }
  })

  /** Moves the focus to the first element of `selector`, after the render. */
  #focus(selector: string): void {
    void waitForPromise(
      afterFrame().then(() => this.#root?.querySelector<HTMLElement>(selector)?.focus()),
    )
  }

  /** A change of the form removes "Saved.". */
  changed = (): void => {
    this.status = ''
  }

  /** True while a check fails: Save is off. */
  get blocked(): boolean {
    return Object.keys(checkDraft(this.draft)).length > 0
  }

  get source(): string {
    const { source, sourceRepo } = this.saved
    if (source === 'team') return 'this team'
    return source === 'repo' ? `the repo ${sourceRepo ?? ''}` : 'the Lumberyard default'
  }

  get canUseRepo(): boolean {
    return this.saved.source === 'team'
  }

  /** The CSS of the preview: each colour of the draft that passes its checks, else the saved one. */
  get previewCss(): string {
    const issues = checkDraft(this.draft)
    const pick = (field: 'accent' | 'accentDark' | 'paper') =>
      issues[field] ? this.saved[field] : this.draft[field]
    return appCss(
      { accent: pick('accent'), accentDark: pick('accentDark'), paper: pick('paper') },
      '.kb-livery-preview',
    )
  }

  submit = async (draft: Draft): Promise<void> => {
    this.status = ''
    this.formError = ''
    const { name, mark, accent, accentDark, paper } = draft
    const answer = await this.api.json<LiveryDocument>(orgApi('/livery'), {
      method: 'PUT',
      headers: { 'content-type': 'application/vnd.api+json' },
      body: JSON.stringify({
        data: {
          type: 'livery',
          attributes: { name: name.trim(), mark, accent, accentDark, paper },
        },
      }),
    })
    this.livery.use(answer.data.attributes)
    this.status = 'Saved.'
  }

  /** A save that failed: each 422 error goes to its field; another error shows under the form. */
  failed = (error: unknown): void => {
    const errors =
      error instanceof ApiError && error.status === 422
        ? ((error.body as { errors?: { detail?: string; source?: { pointer?: string } }[] })
            ?.errors ?? [])
        : []
    const server: Partial<Record<Field, string>> = {}
    for (const each of errors) {
      const field = each.source?.pointer?.split('/').pop()
      if (isField(field)) server[field] = each.detail ?? 'Not valid.'
      else this.formError = each.detail ?? 'Not valid.'
    }
    this.draft.server = server
    if (!errors.length)
      this.formError =
        error instanceof Error ? error.message : 'The livery did not save. Try again.'
    if (Object.keys(server).length) this.#focus('[aria-invalid="true"]')
  }

  upload = (event: Event): void => {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    // The same file can go again after a change.
    input.value = ''
    if (file) void waitForPromise(this.#upload(file))
  }

  async #upload(file: File): Promise<void> {
    this.logoError = ''
    if (file.size > LOGO_MAX) {
      this.logoError = LOGO_REFUSED[413] ?? ''
      return
    }
    try {
      const answer = await this.api.json<LiveryDocument>(orgApi('/livery/logo'), {
        method: 'PUT',
        headers: { 'content-type': file.type || 'application/octet-stream' },
        body: file,
      })
      this.livery.use(answer.data.attributes)
    } catch (error) {
      // An answer with no JSON (a proxy) has no detail: the PRD text of its status.
      this.logoError =
        error instanceof ApiError
          ? ((error.body === null ? LOGO_REFUSED[error.status] : undefined) ?? error.message)
          : 'The logo did not upload. Try again.'
    }
  }

  removeLogo = (): void => {
    void waitForPromise(this.#removeLogo())
  }

  /** Deletes the logo of the team: the mark shows again. The other values stay. */
  async #removeLogo(): Promise<void> {
    this.logoError = ''
    try {
      const answer = await this.api.json<LiveryDocument>(orgApi('/livery/logo'), {
        method: 'DELETE',
      })
      this.livery.use(answer.data.attributes)
      // The button went away with the logo: the focus goes to the upload.
      this.#focus('[data-test-livery-logo]')
    } catch (error) {
      this.logoError = error instanceof Error ? error.message : 'The logo did not go. Try again.'
    }
  }

  useRepo = (): void => {
    void waitForPromise(this.#useRepo())
  }

  async #useRepo(): Promise<void> {
    this.status = ''
    this.formError = ''
    try {
      const answer = await this.api.json<LiveryDocument>(orgApi('/livery'), { method: 'DELETE' })
      this.livery.use(answer.data.attributes)
      this.draft = new Draft(answer.data.attributes)
      this.#focus('[data-test-livery-source]')
    } catch (error) {
      this.formError = error instanceof Error ? error.message : 'The livery did not change.'
    }
  }

  <template>
    <div class='kb-livery' data-test-livery-settings {{this.root}}>
      <div class='kb-livery-side'>
        <p class='kb-livery-source' aria-live='polite' tabindex='-1' data-test-livery-source>
          Now from:
          <strong>{{this.source}}</strong>
        </p>
        <Form
          @model={{this.draft}}
          @name='livery'
          @adapter={{adapter}}
          @onSubmit={{this.submit}}
          @failedSubmit={{this.failed}}
          @onChange={{this.changed}}
          class='kb-livery-form'
          as |f|
        >
          <f.Field @for='name' @label='Team name' />
          <f.Field
            @for='mark'
            @label='Mark'
            @hint='1 to 3 letters or digits. It shows when the team has no logo.'
          />
          <f.Field @for='paper' @label='Paper' @control={{ColourControl}} />
          <f.Field
            @for='accent'
            @label='Accent'
            @hint='4.5:1 or more on white.'
            @control={{ColourControl}}
          />
          <f.Field
            @for='accentDark'
            @label='Accent, dark theme'
            @hint='4.5:1 or more on the dark surface #1f1f23.'
            @control={{ColourControl}}
          />
          {{#if this.formError}}
            <p class='kb-livery-error' role='alert' data-test-livery-form-error>
              {{this.formError}}
            </p>
          {{/if}}
          <div class='kb-form-actions'>
            <f.Submit @disabled={{this.blocked}}>Save</f.Submit>
            {{#if this.canUseRepo}}
              <Button
                @variant='outline'
                type='button'
                data-test-livery-use-repo
                {{on 'click' this.useRepo}}
              >Use the repo livery</Button>
            {{/if}}
            <span class='kb-livery-status' role='status' data-test-livery-status>
              {{this.status}}
            </span>
          </div>
        </Form>

        <LiveryLogo
          @logo={{this.livery.logo}}
          @mark={{this.draft.mark}}
          @error={{this.logoError}}
          @onUpload={{this.upload}}
          @onRemove={{this.removeLogo}}
        />
      </div>

      <LiveryPreview
        @css={{this.previewCss}}
        @logo={{this.livery.logo}}
        @mark={{this.draft.mark}}
        @name={{this.draft.name}}
      />
    </div>
  </template>
}
