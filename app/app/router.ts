import EmberRouter from '@embroider/router'
import config from 'kb/config/environment'

export default class Router extends EmberRouter {
  location = config.locationType
  rootURL = config.rootURL
}

Router.map(function () {
  // Each route of a team starts with the slug of the team (`/<org>/...`). The routes in it keep
  // their names (`resetNamespace`): a link or a transition with no org stays in the current team.
  this.route('org', { path: '/:org' }, function () {
    // A page id has slashes (`millwork/prd/2026-11-20-codegen`), so the segment is a wildcard.
    this.route('page', { path: '/p/*page_id', resetNamespace: true })
    this.route('comments', { resetNamespace: true })
    this.route('settings', { resetNamespace: true }, function () {
      this.route('livery')
    })
    this.route('notes', { resetNamespace: true }, function () {
      this.route('new')
      this.route('note', { path: '/:note_id' })
    })
    this.route('files', { resetNamespace: true }, function () {
      this.route('file', { path: '/:file_id' })
    })
  })
  this.route('not-found', { path: '/*path' })
})
