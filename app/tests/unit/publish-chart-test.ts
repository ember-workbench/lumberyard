// The publish chart (Switchyard): none → pending → open → merged | failed, with a retry, and the
// record that it follows.
import { module, test } from 'qunit'
import { PublishChart, PublishFlow } from 'kb/lib/charts'

const PR = 'https://github.com/ember-workbench/millwork/pull/7'

module('Unit | publish chart', function () {
  test('a publish goes none → pending → open → merged', function (assert) {
    const chart = new PublishChart()
    assert.true(chart.matches(PublishFlow.None))
    assert.true(chart.can['publish'], 'a note can be published')
    assert.false(chart.can['retry'], 'nothing to retry')
    assert.false(chart.can['opened'], 'no pull request before a publish')

    chart.publish()
    assert.true(chart.matches(PublishFlow.Pending))
    assert.false(chart.can['publish'], 'one publish at a time')

    chart.opened(PR)
    assert.true(chart.matches(PublishFlow.Open))
    assert.strictEqual(chart.prUrl, PR)

    chart.merged(null)
    assert.true(chart.matches(PublishFlow.Merged))
    assert.strictEqual(chart.prUrl, PR, 'the merged pull request stays')
    assert.true(chart.can['publish'], 'a merged note can be published again')
  })

  test('a publish while the pull request is open updates it', function (assert) {
    const chart = new PublishChart()
    chart.publish()
    chart.opened(PR)
    chart.publish()
    assert.true(chart.matches(PublishFlow.Pending))
    chart.opened(PR)
    assert.true(chart.matches(PublishFlow.Open))
    assert.strictEqual(chart.prUrl, PR)
  })

  test('a failed publish keeps the error, and retries', function (assert) {
    const chart = new PublishChart()
    chart.publish()
    chart.failed('The file changed in git.')
    assert.true(chart.matches(PublishFlow.Failed))
    assert.strictEqual(chart.error, 'The file changed in git.')
    assert.false(chart.can['publish'], 'a failed publish retries, it does not publish')
    assert.true(chart.can['retry'])

    chart.retry()
    assert.true(chart.matches(PublishFlow.Pending))
    assert.strictEqual(chart.error, null)
  })

  test('the chart follows the record', function (assert) {
    const chart = new PublishChart()
    // The first read: a note with an open pull request.
    chart.follow({ state: 'open', prUrl: PR, error: null })
    assert.true(chart.matches(PublishFlow.Open))
    assert.strictEqual(chart.prUrl, PR)

    chart.follow({ state: 'pending', prUrl: PR, error: null })
    assert.true(chart.matches(PublishFlow.Pending), 'another tab published')

    chart.follow({ state: 'failed', prUrl: null, error: 'No GitHub token.' })
    assert.true(chart.matches(PublishFlow.Failed))
    assert.strictEqual(chart.error, 'No GitHub token.')

    chart.follow({ state: 'pending', prUrl: null, error: null })
    assert.true(chart.matches(PublishFlow.Pending), 'a retry')
    assert.strictEqual(chart.error, null)

    chart.follow({ state: 'merged', prUrl: PR, error: null })
    assert.true(chart.matches(PublishFlow.Merged))

    chart.follow({ state: 'none', prUrl: null, error: null })
    assert.true(
      chart.matches(PublishFlow.None),
      'a jump that is not a step puts the chart in the state',
    )
  })
  test('each step of the record is a transition, and a failure with no reason has a text', function (assert) {
    const chart = new PublishChart()
    const steps: string[] = []
    for (const name of ['publish', 'retry', 'opened', 'merged', 'failed', 'restore'] as const) {
      const method = chart[name].bind(chart) as (...args: unknown[]) => void
      Object.defineProperty(chart, name, {
        value: (...args: unknown[]) => {
          steps.push(name)
          method(...args)
        },
      })
    }
    chart.follow({ state: 'pending' })
    chart.follow({ state: 'open', prUrl: PR })
    chart.follow({ state: 'open', prUrl: `${PR}1`, error: 'old' })
    assert.strictEqual(chart.prUrl, `${PR}1`)
    assert.strictEqual(chart.error, null, 'only a failure has an error')
    chart.follow({ state: 'failed' })
    assert.strictEqual(chart.error, 'The publish stopped.')
    chart.follow({ state: 'pending' })
    chart.follow({ state: 'merged' })
    chart.follow({ state: 'failed', error: 'Late.' })
    chart.follow({ state: 'open' })
    chart.follow({ state: 'gone' })
    assert.true(chart.matches(PublishFlow.None), 'a state that the app does not know is none')
    assert.deepEqual(steps, [
      'publish',
      'opened',
      'failed',
      'retry',
      'merged',
      'restore',
      'restore',
      'restore',
    ])
  })
})
