// The notice of the demo of the site (`/lumberyard/demo/`): the data stays in the browser, and a
// person switch shows the app as Ana, Ben or Cal. The app has no notice.
import Component from '@glimmer/component'
import { service } from '@ember/service'
import { modifier } from 'ember-modifier'
import { Alert, ToggleGroup } from '@ember-joinery/ember'
import type { DovetailService } from '@dovetail-ts/ember'
import type DemoService from 'kb/services/demo'

export default class DemoNotice extends Component {
  @service declare demo: DemoService
  @service declare dovetail: DovetailService

  // The page of a page is as high as the window under the bars: it subtracts the notice too.
  measure = modifier((element: HTMLElement) => {
    const root = document.documentElement
    let frame = 0
    // The change waits for the next frame: a change of layout in the callback of the observer
    // makes the browser report a loop (the workspace is as high as the window under the notice).
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() =>
        root.style.setProperty('--kb-demo-height', `${element.offsetHeight}px`),
      )
    })
    observer.observe(element)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      root.style.removeProperty('--kb-demo-height')
    }
  })

  switchTo = async (login: string) => {
    // A press on the current person gives '': the person stays.
    if (!login) return
    // The app starts again on a new local database, so a write that is still in the queue is
    // lost. And the server keeps the write of the old person only while that person is signed in.
    await this.#sent()
    this.demo.demo?.switchTo(login)
  }

  /** Resolves when the queue of the app has no writes. */
  #sent(): Promise<void> {
    const sync = this.dovetail.sync as DovetailService['sync'] | undefined
    if (!sync || sync.state.queued === 0) return Promise.resolve()
    return new Promise(resolve => {
      const stop = sync.onChange(state => {
        if (state.queued > 0) return
        stop()
        resolve()
      })
    })
  }

  <template>
    {{#if this.demo.demo}}
      <Alert role='status' class='kb-demo' data-test-demo-notice {{this.measure}} as |alert|>
        <div class='kb-demo-text'>
          <alert.Title data-test-demo-title>This is a demo.</alert.Title>
          <alert.Description data-test-demo-description>
            Your comments and notes stay in this browser. A reload starts the demo again.
          </alert.Description>
        </div>
        <alert.Action>
          <div class='kb-demo-people'>
            <span class='kb-muted' aria-hidden='true'>Person</span>
            <ToggleGroup
              @type='single'
              @variant='outline'
              @size='sm'
              @spacing={{0}}
              @defaultValue={{this.demo.demo.me}}
              @onValueChange={{this.switchTo}}
              aria-label='Person'
              as |g|
            >
              {{#each this.demo.demo.people as |person|}}
                <g.Item @value={{person.login}} data-test-demo-person={{person.login}}>
                  {{person.name}}
                </g.Item>
              {{/each}}
            </ToggleGroup>
          </div>
        </alert.Action>
      </Alert>
    {{/if}}
  </template>
}
