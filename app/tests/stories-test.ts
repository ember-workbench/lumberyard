// Every story as a test: it renders with no error, and its setup (the live stories start the
// app's services on the in-page fake server) works. A request to the real API fails the story.
// The test also checks what each story shows, with the harnesses: a play function that only the
// tests add, so the Jig page does not run them.
import { jigStoryTests } from '@jig-ts/test'
import type { PlayContext } from '@jig-ts/ember'
import { ember } from '@harnessed-ts/ember'
import { ConnectionBadgeHarness, InboxHarness } from '@dovetail-ts/test-support'
import { allStories } from '../jig/stories.ts'
import { MarginHarness, ThreadHarness } from './harnesses/comments.ts'
import { DemoNoticeHarness } from './harnesses/demo.ts'
import { WorkspaceSidebarHarness } from './harnesses/app.ts'
import { PageTreeHarness } from './harnesses/home.ts'
import { InspectorHarness } from './harnesses/page.ts'
import { LiverySettingsHarness } from './harnesses/livery.ts'
import { harnessOf } from './harnesses/host.ts'
import { eventually } from './helpers/kb.ts'

interface StoryModule {
  story: { name: string; play?: (context: PlayContext) => Promise<void> | void }
}

/** The text of each range of a highlight of the page (the CSS Custom Highlight API has no DOM). */
function painted(name: string): string[] {
  const highlight = CSS.highlights.get(name)
  return highlight ? [...highlight].map(range => range.toString()).sort() : []
}

function expect(ok: boolean, what: string): void {
  if (!ok) throw new Error(what)
}

const CHECKS: Record<string, () => Promise<void>> = {
  'Demo/Notice': async () => {
    const notice = new DemoNoticeHarness(ember())
    await notice.title.should.equal('This is a demo.')
    await notice.people.should.deep.equal(['Ana Lima', 'Ben Okafor', 'Cal Reyes'])
    await notice.person.should.equal('ana')
  },
  'Comments/Thread': async () => {
    const thread = new ThreadHarness(ember())
    await thread.comments.should.deep.equal([
      'Do we commit the generated files, or make them in CI?',
      'We commit them: a review then shows each change of the contract.',
    ])
    await thread.comment(0).canChange.should.equal(false)
    await thread.comment(1).canChange.should.equal(true)
  },
  'Comments/Thread, outdated': async () => {
    const thread = new ThreadHarness(ember())
    await thread.isOutdated.should.equal(true)
    await thread.stateLabel.should.equal('Outdated')
  },
  'Comments/Margin': async () => {
    const margin = new MarginHarness(ember())
    await margin.openCount.should.equal('3 open')
    await margin.sections.should.deep.equal(['Summary', 'Goals and non-goals'])
    await margin.people.should.include('Ben Okafor')
    await margin.typing.should.equal('Ben Okafor is typing')
  },
  'Comments/Highlights': async () => {
    const active = await eventually(
      () => painted('kb-thread-active'),
      list => list.length === 1,
    )
    expect(
      active[0] === 'The generated files are committed.',
      `the thread in focus: ${active.join(', ')}`,
    )
    expect(painted('kb-thread').join() === 'the same contract', 'the open threads')
    expect(
      painted('kb-draft').join() === 'the schemas, the enums and the validators',
      'the new thread',
    )
  },
  'Live/Offline': async () => {
    await new ThreadHarness(ember()).comments.should.deep.equal([
      'Do we commit them?',
      'Written offline: it waits in the queue.',
    ])
    await new (harnessOf(ConnectionBadgeHarness))(ember()).queued.should.equal(1)
  },
  'Workspace/Sidebar': async () => {
    const side = new WorkspaceSidebarHarness(ember())
    await side.links.should.deep.equal(['Pages', 'Comments', 'Notes'])
    await side.user.should.equal('Ana Lima')
    await side.isCollapsed.should.equal(false)
  },
  'Workspace/Page tree': async () => {
    const tree = new PageTreeHarness(ember())
    await tree.projects.should.deep.equal(['Millwork', 'Dovetail'])
    await tree.active.should.equal('Codegen from one contract')
    await tree.expanded('millwork').should.equal('true')
  },
  'Workspace/Inspector': async () => {
    const inspector = new InspectorHarness(ember())
    await inspector.tabs.should.deep.equal(['Comments 2', 'Outline', 'Details'])
    await inspector.selected.should.equal('comments')
  },
  'Settings/Team livery': async () => {
    const form = new LiverySettingsHarness(ember())
    await form.source.should.equal('Now from: this team')
    await form.value('Team name').should.equal('Acme Labs')
    await form.canSave.should.equal(true)
    await form.canUseRepo.should.equal(true)
  },
  'Notifications/Inbox': async () => {
    await new (harnessOf(InboxHarness))(ember()).notifications.should.deep.equal([
      'Ben Okafor commented on One contract for the client and the server',
      'Cal Reyes commented on Release checklist',
      'Cal Reyes replied on One contract for the client and the server',
    ])
  },
}

const checked = (module: StoryModule): StoryModule => {
  const check = CHECKS[module.story.name]
  if (!check) return module
  return {
    ...module,
    story: {
      ...module.story,
      play: async (context: PlayContext) => {
        await module.story.play?.(context)
        await check()
      },
    },
  }
}

jigStoryTests({
  stories: Object.fromEntries(
    Object.entries(allStories).map(([file, module]) => [file, checked(module as StoryModule)]),
  ),
  block: [/^\/api\//, /^\/auth\//, /^\/dovetail\//],
  module: 'Stories',
})
