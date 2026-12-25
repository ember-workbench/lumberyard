// The inbox of Ana: a new thread on her page, a reply to her comment, and a comment on her note.
// Dovetail's `InboxButton` and `Inbox`, with the texts of the app.
import Component from '@glimmer/component'
import { service } from '@ember/service'
import { Inbox, InboxButton } from '@dovetail-ts/notifications'
import type SessionService from 'kb/services/session'
import { LoadThreads, Margin, liveSetup } from '../support.gts'
import { ANA, BEN, CAL, ONE_CONTRACT } from '../../fake/fixtures.ts'
import type { FakeBackend } from '../../fake/backend.ts'

class AnasInbox extends Component {
  @service declare session: SessionService

  <template>
    {{#if this.session.inbox}}
      <div style='display: grid; gap: 0.75rem'>
        <InboxButton @inbox={{this.session.inbox}} />
        <Inbox @inbox={{this.session.inbox}} />
      </div>
    {{/if}}
  </template>
}

/** A thread of three people on the page of Ana. Gives its id. */
const threadOnHerPage = (backend: FakeBackend): string =>
  backend.seedThread({
    page: ONE_CONTRACT,
    anchor: { section: 'decision', exact: 'We keep one contract in the repo.' },
    author: BEN,
    comments: [
      { author: BEN, body: 'Which repo?' },
      { author: ANA, body: 'The repo of the project.' },
      { author: CAL, body: 'And the server reads it from there.' },
    ],
  })

async function seed(backend: FakeBackend): Promise<Record<string, string>> {
  const notify = (
    verb: string,
    actor: string,
    target: { type: string; id: string },
    attributes: Record<string, string>,
  ) =>
    backend.live.server.notify(ANA.id, {
      verb,
      actor: { type: 'user', id: actor },
      target,
      attributes,
    })
  const thread = threadOnHerPage(backend)
  const note = backend.seedDocument({ title: 'Release checklist', owner: ANA })
  await notify(
    'replied',
    CAL.id,
    { type: 'comment-thread', id: thread },
    {
      page: ONE_CONTRACT,
      title: 'One contract for the client and the server',
      excerpt: 'And the server reads it from there.',
    },
  )
  await notify('commented', CAL.id, { type: 'document', id: note }, { title: 'Release checklist' })
  await notify(
    'commented',
    BEN.id,
    { type: 'comment-thread', id: thread },
    {
      page: ONE_CONTRACT,
      title: 'One contract for the client and the server',
      excerpt: 'Which repo?',
    },
  )
  return { thread, note }
}

export const story = {
  name: 'Notifications/Inbox',
  parameters: { order: 8 },
  setup: liveSetup(seed),
}

export const template = <template>
  <Margin>
    {{! The threads bring the users: the inbox names them. }}
    <LoadThreads @page={{ONE_CONTRACT}}>
      <AnasInbox />
    </LoadThreads>
  </Margin>
</template>
