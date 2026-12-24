// The Outline tab of the inspector: the sections of the page. A click moves the page to a section.
import type { TOC } from '@ember/component/template-only'
import { on } from '@ember/modifier'
import { fn } from '@ember/helper'
import type { IndexPage } from 'kb/lib/kb-index'

export interface PageOutlineSignature {
  Args: {
    page: IndexPage
    /** The section in view. */
    section: string | null
    onSection: (section: string | null) => void
  }
}

const isCurrent = (id: string, section: string | null) => (id === section ? 'location' : undefined)

const PageOutline: TOC<PageOutlineSignature> = <template>
  <h2 class='kb-inspector-title'>On this page</h2>
  <ul class='kb-outline'>
    {{#each @page.sections key='id' as |section|}}
      <li>
        <button
          type='button'
          aria-current={{isCurrent section.id @section}}
          data-test-outline-item
          {{on 'click' (fn @onSection section.id)}}
        >{{section.title}}</button>
      </li>
    {{/each}}
  </ul>
</template>

export default PageOutline
