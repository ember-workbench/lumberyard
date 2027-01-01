// The logo of the team livery (FR-14): the logo or the mark, the upload, the remove button and the
// error of the server.
import type { TOC } from '@ember/component/template-only'
import { on } from '@ember/modifier'
import { Button } from '@ember-joinery/ember'

export interface LiveryLogoSignature {
  Args: {
    /** The `src` of the logo, or null. */
    logo: string | null
    mark: string
    error: string
    onUpload: (event: Event) => void
    onRemove: () => void
  }
}

const LiveryLogo: TOC<LiveryLogoSignature> = <template>
  <section class='kb-livery-logo' aria-labelledby='kb-livery-logo-title'>
    <h2 id='kb-livery-logo-title'>Logo</h2>
    <div class='kb-livery-logo-row'>
      <span class='kb-livery-logo-box'>
        {{#if @logo}}
          <img src={{@logo}} alt='Current brand of the team' />
        {{else}}
          <span aria-hidden='true'>{{@mark}}</span>
        {{/if}}
      </span>
      <label class='kb-livery-file'>
        Upload a logo
        <input
          type='file'
          accept='image/png,image/svg+xml'
          aria-describedby='kb-livery-logo-hint kb-livery-logo-error'
          data-test-livery-logo
          {{on 'change' @onUpload}}
        />
      </label>
      {{#if @logo}}
        <Button
          @variant='outline'
          @size='sm'
          type='button'
          aria-describedby='kb-livery-logo-error'
          data-test-livery-remove-logo
          {{on 'click' @onRemove}}
        >Remove logo</Button>
      {{/if}}
    </div>
    <p id='kb-livery-logo-hint' class='kb-muted'>
      A PNG or an SVG of 256 KB or less. It shows in place of the mark.
    </p>
    <p
      id='kb-livery-logo-error'
      class='kb-livery-error'
      role='alert'
      data-test-livery-logo-error
    >{{@error}}</p>
  </section>
</template>

export default LiveryLogo
