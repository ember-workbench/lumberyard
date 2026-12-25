import Component from '@glimmer/component'
import { service } from '@ember/service'
import { modifier } from 'ember-modifier'
import type LayoutService from 'kb/services/layout'
import type LiveryService from 'kb/services/livery'
import { restyle } from 'kb/lib/highlights'

/**
 * The livery marks on `<html>`, the shortcuts of the workspace, and the colours of the highlights.
 * It shows nothing. Only with the flag `kb.viewer-v2`.
 */
export default class WorkspaceMarks extends Component {
  @service declare layout: LayoutService
  @service declare livery: LiveryService

  /** The livery marks on `<html>`, and the shortcuts. */
  workspace = modifier(() => this.layout.start(document.documentElement))

  /**
   * Writes the highlight sheets of the pages again when the livery CSS or the theme changes. A
   * modifier runs after the render, so the new tokens are in the styles of the app then.
   */
  restyleHighlights = modifier((_element: HTMLElement, changes: [string, string]) => {
    // Each change is read, so the modifier runs again when one of them changes.
    if (changes.every(change => typeof change === 'string')) restyle()
  })

  <template>
    <span hidden {{this.workspace}}></span>
    <span hidden {{this.restyleHighlights this.livery.css this.layout.theme}}></span>
  </template>
}
