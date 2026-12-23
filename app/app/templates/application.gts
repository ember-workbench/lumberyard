import Component from '@glimmer/component'
import { service } from '@ember/service'
import { modifier } from 'ember-modifier'
import { waitForPromise } from '@ember/test-waiters'
import type RouterService from '@ember/routing/router-service'
import { on } from '@ember/modifier'
import { AppShell, Button, Icon } from '@ember-joinery/ember'
import { PANEL_LEFT } from 'kb/lib/icons'
import { NARROW, SHORTCUT } from 'kb/services/layout'
import AppToasts from 'kb/components/app-toasts'
import WorkspaceSidebar from 'kb/components/workspace-sidebar'
import DemoNotice from 'kb/components/demo-notice'
import type FlagsService from 'kb/services/flags'
import type LayoutService from 'kb/services/layout'
import type LiveryService from 'kb/services/livery'
import { restyle } from 'kb/lib/highlights'

export default class ApplicationTemplate extends Component {
  @service declare flags: FlagsService
  @service declare layout: LayoutService
  @service declare livery: LiveryService
  @service declare router: RouterService

  /** The data attributes of the shell in the workspace: narrow, and the open drawer. */
  get narrow(): '' | undefined {
    return this.layout.narrow ? '' : undefined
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

  sidebarTitle = `Sidebar (${SHORTCUT.sidebar})`

  /** The page route has the inspector in the Aside region. */
  get onPage(): boolean {
    return this.router.currentRouteName === 'page'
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

  /**
   * Writes the highlight sheets of the pages again when the livery CSS or the theme changes. A
   * modifier runs after the render, so the new tokens are in the styles of the app then.
   */
  restyleHighlights = modifier((_element: HTMLElement, changes: [string, string]) => {
    // Each change is read, so the modifier runs again when one of them changes.
    if (changes.every(change => typeof change === 'string')) restyle()
  })

  /** The livery marks on `<html>`, and the shortcuts of the workspace. */
  workspace = modifier(() => this.layout.start(document.documentElement))

  <template>
    <DemoNotice />

    <span hidden {{this.workspace}}></span>

    <span hidden {{this.restyleHighlights this.livery.css this.layout.theme}}></span>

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
      data-test-workspace='true'
      as |shell|
    >

      <span hidden {{this.watchWidth}}></span>
      <shell.Sidebar @label='Team' id='kb-sidebar' class='kb-sidebar'>
        <WorkspaceSidebar />
      </shell.Sidebar>

      <shell.Main class='kb-main'>

        {{! Less than 768px wide, the sidebar is a drawer: this button opens it. }}
        <div class='kb-menu-bar'>
          <Button
            @variant='ghost'
            @size='icon'
            class='kb-menu'
            aria-controls='kb-sidebar'
            aria-expanded={{if this.layout.sidebarShown 'true' 'false'}}
            aria-label='Sidebar'
            aria-keyshortcuts='Control+B Meta+B'
            title={{this.sidebarTitle}}
            data-test-menu
            {{on 'click' this.layout.toggleSidebar}}
          >
            <Icon @icon={{PANEL_LEFT}} @size={{16}} />
          </Button>
        </div>

        {{outlet}}
      </shell.Main>

      {{#if this.onPage}}
        <shell.Aside
          @label='Side panel'
          id='kb-inspector'
          class='kb-aside'
          data-state={{if this.layout.inspectorShown 'open' 'closed'}}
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
