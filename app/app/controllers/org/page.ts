import Controller from '@ember/controller'
import { tracked } from '@glimmer/tracking'
import type { PageModel } from 'kb/routes/org/page'

/** The section in view (`?section=`) and the thread in focus (`?thread=`), in the URL. */
export default class PageController extends Controller<PageModel> {
  queryParams = ['section', 'thread']

  @tracked section: string | null = null
  @tracked thread: string | null = null

  setSection = (section: string | null): void => {
    this.section = section
  }

  setThread = (thread: string | null): void => {
    this.thread = thread
  }
}

declare module '@ember/controller' {
  interface Registry {
    'org/page': PageController
  }
}
