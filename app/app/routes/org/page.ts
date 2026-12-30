import type Controller from '@ember/controller'
import Route from '@ember/routing/route'
import type Transition from '@ember/routing/transition'
import { service } from '@ember/service'
import { waitForPromise } from '@ember/test-waiters'
import type KbService from 'kb/services/kb'
import type LiveryService from 'kb/services/livery'
import type { IndexPage } from 'kb/lib/kb-index'

export interface PageModel {
  id: string
  /** The page in the index, or undefined when the index has no page with this id. */
  page: IndexPage | undefined
}

/** `/p/<page id>`: a page of the index in the frame, with its comments. */
export default class PageRoute extends Route {
  @service declare kb: KbService
  @service declare livery: LiveryService

  queryParams = {
    section: { replace: true },
    thread: { replace: true },
  }

  model(params: { page_id: string }): PageModel {
    // A member gets a new livery on the next page (FR-18). The page does not wait for it.
    // shortcut: the first page of a load reads the livery two times (here and in the `org`
    // route); skip one if the count of requests becomes a problem.
    if (this.livery.on) void waitForPromise(this.livery.load())
    return { id: params.page_id, page: this.kb.page(params.page_id) }
  }

  setupController(controller: Controller, model: PageModel, transition: Transition): void {
    super.setupController(controller, model, transition)
    this.kb.pageId = model.id
  }

  deactivate(): void {
    this.kb.pageId = null
  }
}
