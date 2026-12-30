// The engine package (packages/engine) has the source of the app, so it needs the same packages in
// the same ranges.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { it } from 'node:test'

const read = path => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'))

it('the engine has the ranges of the app for each package that both use', () => {
  const app = read('app/package.json').devDependencies
  const { dependencies, peerDependencies } = read('packages/engine/package.json')
  // The engine runs on more versions of Ember than the app tests.
  const { 'ember-source': _ember, ...peers } = peerDependencies
  const wanted = Object.entries({ ...dependencies, ...peers }).filter(([name]) => name in app)
  assert.ok(wanted.length > 30)
  assert.deepEqual(
    Object.fromEntries(wanted),
    Object.fromEntries(wanted.map(([name]) => [name, app[name]])),
  )
})
