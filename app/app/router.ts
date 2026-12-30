import EmberRouter from '@embroider/router'
import config from 'kb/config/environment'

export default class Router extends EmberRouter {
  location = config.locationType
  rootURL = config.rootURL
}

Router.map(function () {
  // Each route of a team starts with the slug of the team (`/<org>/...`). A link or a transition with
  // no org stays in the current team. The names are nested (`org.page`): an engine cannot have a
  // route with `resetNamespace`.
  this.route('org', { path: '/:org' }, function () {
    // A page id has slashes (`millwork/prd/2026-11-20-codegen`), so the segment is a wildcard.
    this.route('page', { path: '/p/*page_id' })
    this.route('comments')
    this.route('settings', function () {
      this.route('livery')
    })
    this.route('notes', function () {
      this.route('new')
      this.route('note', { path: '/:note_id' })
    })
    this.route('files', function () {
      this.route('file', { path: '/:file_id' })
    })
  })
  this.route('not-found', { path: '/*path' })
})
