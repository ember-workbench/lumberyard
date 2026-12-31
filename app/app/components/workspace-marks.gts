import Component from '@glimmer/component'
import { service } from '@ember/service'
import { modifier } from 'ember-modifier'
import type LayoutService from 'kb/services/layout'

/**
 * The livery marks on the root element, and the shortcuts of the workspace. It shows nothing. The
 * root element is `<html>`, or the element that the engine gives in a host app.
 */
export default class WorkspaceMarks extends Component {
  @service declare layout: LayoutService

  /** The livery marks on the root element, and the shortcuts. */
  workspace = modifier((element: HTMLElement) =>
    this.layout.start(element.closest<HTMLElement>('[data-kb-root]') ?? document.documentElement),
  )

  <template>
    <span hidden {{this.workspace}}></span>
  </template>
}
