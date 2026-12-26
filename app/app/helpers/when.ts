// `{{when iso}}`: when a time was, for a note, a comment or a thread. With the flag `kb.viewer-v2`
// off, the old layout keeps its old format.
import Helper from '@ember/component/helper'
import { service } from '@ember/service'
import { dateLabel, timeAgo } from 'kb/lib/time'
import type FlagsService from 'kb/services/flags'

export interface WhenSignature {
  Args: { Positional: [iso: unknown] }
  Return: string
}

export default class When extends Helper<WhenSignature> {
  @service declare flags: FlagsService

  compute([iso]: [unknown]): string {
    const time = typeof iso === 'string' ? iso : undefined
    return this.flags.viewerV2 ? dateLabel(time) : timeAgo(time)
  }
}
