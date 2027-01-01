// The preview of the workspace with the draft of the livery. The CSS comes from the checked colours
// only (`appCss`), and the name and the mark are text only.
import type { TOC } from '@ember/component/template-only'

export interface LiveryPreviewSignature {
  Args: {
    css: string
    /** The `src` of the logo, or null. */
    logo: string | null
    mark: string
    name: string
  }
}

const LiveryPreview: TOC<LiveryPreviewSignature> = <template>
  <section class='kb-livery-stage' aria-labelledby='kb-livery-preview-title'>
    <h2 id='kb-livery-preview-title'>Preview</h2>
    {{! eslint-disable-next-line ember/template-no-forbidden-elements -- the preview shows the CSS of the colours that the person picks }}
    <style>{{@css}}</style>
    <div class='kb-livery-preview' data-test-livery-preview>
      <div class='kb-lp-side'>
        <div class='kb-lp-brand'>
          {{#if @logo}}
            <img src={{@logo}} alt='' width='20' height='20' />
          {{else}}
            <span class='kb-side-mark' aria-hidden='true'>{{@mark}}</span>
          {{/if}}
          <span data-test-livery-preview-name>{{@name}}</span>
        </div>
        <span class='kb-lp-row kb-lp-row--active'>Pages</span>
        <span class='kb-lp-row'>Comments</span>
        <span class='kb-lp-row'>Notes</span>
      </div>
      <div class='kb-lp-page'>
        <p class='kb-lp-eyebrow'>PRD</p>
        <p class='kb-lp-title'>Codegen from one contract</p>
        <p>
          The generated files are
          <span class='kb-lp-highlight'>committed</span>, and each
          <span class='kb-lp-link'>link</span>
          takes the accent.
        </p>
      </div>
    </div>
  </section>
</template>

export default LiveryPreview
