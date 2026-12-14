import { module, test } from 'qunit'
import { routablePath } from 'docs-app/links'

const ROOT = '/lumberyard/guide/'
const HERE = 'https://ember-workbench.dev/lumberyard/guide/getting-started/introduction.md'

module('Unit | routablePath', function () {
  test('a link inside the guide becomes an app-relative path', function (assert) {
    assert.strictEqual(
      routablePath('/lumberyard/guide/deploy/vercel.md', HERE, ROOT),
      '/deploy/vercel.md',
    )
    assert.strictEqual(
      routablePath('run-locally.md', HERE, ROOT),
      '/getting-started/run-locally.md',
    )
    assert.strictEqual(
      routablePath('/lumberyard/guide/getting-started/run-locally.md#node', HERE, ROOT),
      '/getting-started/run-locally.md#node',
    )
    assert.strictEqual(routablePath('/lumberyard/guide', HERE, ROOT), '/')
  })

  test('the browser follows links out of the guide', function (assert) {
    assert.strictEqual(routablePath('/lumberyard/', HERE, ROOT), undefined, 'the project site')
    assert.strictEqual(routablePath('/lumberyard/stories/', HERE, ROOT), undefined, 'the stories')
    assert.strictEqual(routablePath('/real-enums/', HERE, ROOT), undefined)
    assert.strictEqual(
      routablePath('https://github.com/ember-workbench/lumberyard', HERE, ROOT),
      undefined,
    )
  })

  test('a jump to a heading on this page is left to the browser', function (assert) {
    assert.strictEqual(routablePath('#live-examples', HERE, ROOT), undefined)
  })

  test('served from the root, every same-origin path is the guide', function (assert) {
    const here = 'http://localhost:4200/getting-started/introduction.md'
    assert.strictEqual(routablePath('/deploy/vercel.md', here, '/'), '/deploy/vercel.md')
    assert.strictEqual(routablePath('http://example.com/', here, '/'), undefined)
  })
})
