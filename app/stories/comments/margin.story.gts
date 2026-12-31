// The comment margin of a page: the readers, the threads by section (an outdated one too), the
// resolved threads behind a button, and a new thread while its first comment is written.
import Component from '@glimmer/component'
import { tracked } from '@glimmer/tracking'
import { service } from '@ember/service'
import { createStoryProps } from '@jig-ts/ember'
import CommentMargin from 'kb/components/comment-margin'
import type { MarginGroup } from 'kb/components/comment-margin'
import type { Anchor } from 'kb/lib/anchor'
import type CommentsService from 'kb/services/comments'
import type KbService from 'kb/services/kb'
import { LoadThreads, live, liveSetup, roomOf } from '../support.gts'
import { ANA, BEN, CAL, CODEGEN } from '../../fake/fixtures.ts'

const props = createStoryProps({
  draft: { type: 'boolean', label: 'A new thread', defaultValue: false },
  benTypes: { type: 'boolean', label: 'Ben types', defaultValue: true },
})

const DRAFT: Anchor = {
  section: 'summary',
  exact: 'the schemas, the enums and the validators',
  prefix: '',
  suffix: '',
  pageHash: '',
}

class MarginStory extends Component {
  @service declare comments: CommentsService
  @service declare kb: KbService
  @tracked showResolved = false
  @tracked focused: string | null = null

  get presence() {
    return roomOf(ANA, { user: BEN, typing: props.benTypes }, { user: CAL, away: true })
  }

  get threads() {
    return this.comments.threadsOf(CODEGEN)
  }

  get groups(): MarginGroup[] {
    const groups = new Map<string | null, MarginGroup>()
    this.threads.forEach((thread, index) => {
      if (thread.state?.isResolved && !this.showResolved) return
      const section = thread.anchor?.section ?? null
      let group = groups.get(section)
      if (!group) {
        group = { id: section, title: this.kb.sectionTitle(CODEGEN, section), threads: [] }
        groups.set(section, group)
      }
      const outdated = thread.id === live.ids['outdated']
      group.threads.push({ id: thread.id, thread, outdated, quote: null, start: index })
    })
    return [...groups.values()]
  }

  get openCount(): number {
    return this.threads.filter(thread => !thread.state?.isResolved).length
  }

  get resolvedCount(): number {
    return this.threads.filter(thread => thread.state?.isResolved).length
  }

  get draft(): Anchor | null {
    return props.draft ? DRAFT : null
  }

  toggleResolved = (): void => {
    this.showResolved = !this.showResolved
  }

  focus = (id: string): void => {
    this.focused = id
  }

  noop = (): void => {}

  <template>
    <div style='display: flex; width: 24rem; height: 40rem'>
      <CommentMargin
        @groups={{this.groups}}
        @openCount={{this.openCount}}
        @resolvedCount={{this.resolvedCount}}
        @showResolved={{this.showResolved}}
        @onToggleResolved={{this.toggleResolved}}
        @focused={{this.focused}}
        @onFocus={{this.focus}}
        @presence={{this.presence}}
        @draft={{this.draft}}
        @onSubmitDraft={{this.noop}}
        @onCancelDraft={{this.noop}}
        @onTyping={{this.noop}}
        @notice={{null}}
        @loading={{false}}
      />
    </div>
  </template>
}

export const story = {
  name: 'Comments/Margin',
  props,
  parameters: { order: 4 },
  setup: liveSetup(backend => ({
    summary: backend.seedThread({
      page: CODEGEN,
      anchor: { section: 'summary', exact: 'the same contract' },
      author: BEN,
      comments: [{ author: BEN, body: 'One file, or one per service?' }],
    }),
    goals: backend.seedThread({
      page: CODEGEN,
      anchor: { section: 'goals', exact: 'The generated files are committed.' },
      author: ANA,
      comments: [
        { author: ANA, body: 'Do we commit them?' },
        { author: BEN, body: 'Yes: the review shows each change.' },
      ],
    }),
    outdated: backend.seedThread({
      page: CODEGEN,
      anchor: { section: 'goals', exact: 'The schemas are written by hand.' },
      author: CAL,
      comments: [{ author: CAL, body: 'Is this still true?' }],
    }),
    resolved: backend.seedThread({
      page: CODEGEN,
      anchor: { section: 'summary', exact: 'the schemas, the enums and the validators' },
      author: BEN,
      comments: [{ author: BEN, body: 'All three?' }],
      state: 'resolved',
    }),
  })),
}

export const template = <template>
  <LoadThreads @page={{CODEGEN}}>
    <MarginStory />
  </LoadThreads>
</template>
