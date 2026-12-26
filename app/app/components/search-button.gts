// The search of the sidebar: it opens the palette (`palette.gts`), as ⌘K does.
import Component from '@glimmer/component'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { Button, Icon, Kbd } from '@ember-joinery/ember'
import { SEARCH } from 'kb/lib/icons'
import type LayoutService from 'kb/services/layout'

export default class SearchButton extends Component {
  @service declare layout: LayoutService

  <template>
    {{! The name starts with the visible text, for speech input (WCAG 2.5.3). }}
    <Button
      @variant='ghost'
      @size='sm'
      class='kb-side-search'
      data-test-palette-open
      {{on 'click' this.layout.search}}
    >
      <Icon @icon={{SEARCH}} @size={{16}} />
      <span class='kb-side-label'>Search</span>
      <Kbd>⌘K</Kbd>
      <span class='kb-visually-hidden'>, pages and commands</span>
    </Button>
  </template>
}
