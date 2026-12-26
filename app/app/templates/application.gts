import Component from '@glimmer/component'
import { service } from '@ember/service'
import { modifier } from 'ember-modifier'
import { waitForPromise } from '@ember/test-waiters'
import type RouterService from '@ember/routing/router-service'
import { on } from '@ember/modifier'
import { AppShell } from '@ember-joinery/ember'
import { NARROW } from 'kb/services/layout'
import AppHeader from 'kb/components/app-header'
import AppToasts from 'kb/components/app-toasts'
import Palette from 'kb/components/palette'
import WorkspaceSidebar from 'kb/components/workspace-sidebar'
import WorkspaceMarks from 'kb/components/workspace-marks'
import WorkspaceMenuBar from 'kb/components/workspace-menu-bar'
import DemoNotice from 'kb/components/demo-notice'
import type FlagsService from 'kb/services/flags'
import type LayoutService from 'kb/services/layout'
import type LiveryService from 'kb/services/livery'

export default class ApplicationTemplate extends Component {
  @service declare flags: FlagsService
  @service declare layout: LayoutService
  @service declare livery: LiveryService
  @service declare router: RouterService

  /** The data attributes of the shell in the workspace: narrow, and the open drawer. */
  get narrow(): '' | undefined {
    return this.flags.viewerV2 && this.layout.narrow ? '' : undefined
  }

  get drawer(): string | undefined {
    return (this.narrow !== undefined && this.layout.drawer) || undefined
  }

  /** Tells the layout when the shell (the parent) is less than 768px wide (NFR-3). */
  watchWidth = modifier((marker: HTMLElement) => {
    const element = marker.parentElement
    if (!element) return
    let frame = 0
    let done: (() => void) | null = null
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const narrow = entry.contentRect.width < NARROW
      // The change waits for the next frame: a change of layout in the callback of the observer
      // makes the browser report a loop. `settled()` of the tests waits for the change. A new
      // size cancels the frame before, and ends its wait.
      cancelAnimationFrame(frame)
      done?.()
      void waitForPromise(
        new Promise<void>(resolve => {
          done = resolve
          frame = requestAnimationFrame(() => {
            this.layout.setNarrow(narrow)
            done = null
            resolve()
          })
        }),
      )
    })
    observer.observe(element)
    return () => {
      cancelAnimationFrame(frame)
      done?.()
      observer.disconnect()
    }
  })

  /** The page route of the workspace has the inspector in the Aside region. */
  get hasInspector(): boolean {
    return this.flags.viewerV2 && this.router.currentRouteName === 'page'
  }

  /** `data-state` of the Aside region. */
  get inspectorState(): 'open' | 'closed' {
    return this.layout.inspectorShown ? 'open' : 'closed'
  }

  /** `data-test-workspace` of the shell, for the tests. */
  get workspaceMark(): 'true' | undefined {
    return this.flags.viewerV2 ? 'true' : undefined
  }

  /**
   * Gives the Aside region to the page, which renders its inspector in it. The page reads the
   * element in its render, so the change waits for the end of the render.
   */
  inspectorHost = modifier((element: HTMLElement) => {
    const later = (change: () => void) => void waitForPromise(Promise.resolve().then(change))
    later(() => (this.layout.inspectorHost = element))
    return () =>
      later(() => {
        if (this.layout.inspectorHost === element) this.layout.inspectorHost = null
      })
  })

  <template>
    <DemoNotice />
    {{#if this.flags.viewerV2}}
      <WorkspaceMarks />
      {{! Out of the sidebar: on a phone, the sidebar is a hidden drawer. }}
      <Palette @workspace={{true}} />
    {{/if}}
    {{#if this.livery.css}}
      {{! The team livery: CSS from the checked colours only (lib/livery.ts). }}
      <style data-kb-livery>{{this.livery.css}}</style>
    {{/if}}
    <AppShell
      @name='kb'
      @fullscreen={{true}}
      @skipLinkLabel='Skip to the content'
      class='kb-shell'
      data-narrow={{this.narrow}}
      data-drawer={{this.drawer}}
      data-test-workspace={{this.workspaceMark}}
      as |shell|
    >
      {{#if this.flags.viewerV2}}
        <span hidden {{this.watchWidth}}></span>
        <shell.Sidebar @label='Team' id='kb-sidebar' class='kb-sidebar'>
          <WorkspaceSidebar />
        </shell.Sidebar>
      {{else}}
        <shell.Header class='kb-bar'>
          <AppHeader />
        </shell.Header>
      {{/if}}
      <shell.Main class='kb-main'>
        {{#if this.flags.viewerV2}}
          {{! Less than 768px wide, the sidebar is a drawer: the menu button of the bar opens it. }}
          <WorkspaceMenuBar />
        {{/if}}
        {{outlet}}
      </shell.Main>
      {{#if this.hasInspector}}
        <shell.Aside
          @label='Side panel'
          id='kb-inspector'
          class='kb-aside'
          data-state={{this.inspectorState}}
          {{this.inspectorHost}}
        />
      {{/if}}
      {{! It is fixed, out of the grid of the shell. }}
      {{#if this.drawer}}
        {{! A click out of the drawer closes it. Esc closes it too (LayoutService). }}
        <div
          class='kb-backdrop'
          aria-hidden='true'
          data-drawer-keep
          data-test-backdrop
          {{on 'click' this.layout.closeDrawer}}
        ></div>
      {{/if}}
    </AppShell>
    <AppToasts />
  </template>
}
