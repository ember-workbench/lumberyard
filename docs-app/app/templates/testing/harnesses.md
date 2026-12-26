# Harnesses

The tests of the app do not query the DOM. Each part of the app has a harness in
`app/tests/harnesses`, built on [Harnessed](https://ember-workbench.dev/harnessed/). A test calls
the methods of a harness, and checks a value with `should`:

```ts
await thread.comments.should.deep.equal(['Do we commit the generated files?'])
```

A `should` check reads the value again until it passes or the time runs out. The live feeds and
the in-page server are async, so the tests need this.

## The harnesses

| File          | Harnesses                                                                   |
| ------------- | --------------------------------------------------------------------------- |
| `app.ts`      | The sidebar, the inbox popover, a route that a flag turns off, `/comments`. |
| `comments.ts` | The margin of a page, a thread, and one comment of a thread.                |
| `home.ts`     | The home page and the page tree.                                            |
| `notes.ts`    | The notes: the list, the form, the editor and the publish panel.            |
| `page.ts`     | A page in the frame, with its margin.                                       |
| `host.ts`     | `host()` sets the host element of a harness class.                          |

## The fake server

`app/fake` is an in-page fake of the server: the HTTP routes, the pages and the real Dovetail
server core. The tests and the [stories](https://ember-workbench.dev/lumberyard/stories/) use it. It is
not in the production build. This setup starts the services of the app on it:

```ts
import type Owner from '@ember/owner'
import { BenchdogService } from '@benchdog-ts/ember'
import { DovetailService } from '@dovetail-ts/ember'
import CommentsService from 'kb/services/comments'
import FlagsService from 'kb/services/flags'
import KbService from 'kb/services/kb'
import NotesService from 'kb/services/notes'
import SessionService from 'kb/services/session'
import StoreService from 'kb/services/store'
import { FakeBackend } from '../../../app/fake/backend.ts'
import type { FakeBackendOptions } from '../../../app/fake/backend.ts'
import { fakeApi } from '../../../app/fake/api.ts'

/**
 * Starts the services of the app on a new in-page fake server, signed in as Ana, as the
 * application route does. Each test gets its own server.
 */
export async function startKb(
  owner: Owner,
  options: FakeBackendOptions = {},
): Promise<FakeBackend> {
  const backend = new FakeBackend(options)
  const services = {
    api: fakeApi(backend),
    benchdog: BenchdogService,
    comments: CommentsService,
    dovetail: DovetailService,
    flags: FlagsService,
    kb: KbService,
    notes: NotesService,
    session: SessionService,
    store: StoreService,
  }
  for (const [name, service] of Object.entries(services)) owner.register(`service:${name}`, service)
  const lookup = <T>(name: string) => owner.lookup(`service:${name}`) as T
  await Promise.all([lookup<KbService>('kb').load(), lookup<SessionService>('session').load()])
  await lookup<FlagsService>('flags').load()
  return backend
}
```

## A reply in a thread

The test seeds a thread of Ben, renders it, and replies as Ana. Only the comment of Ana has Edit
and Delete.

```gts
const backend = await startKb(this.owner)
const id = backend.seedThread({
  page: CODEGEN,
  anchor: { section: 'goals', exact: 'The generated files are committed.' },
  author: BEN,
  comments: [{ author: BEN, body: 'Do we commit the generated files?' }],
})
await render(
  <template>
    <LoadThreads @page={{CODEGEN}}>
      <Thread @id={{id}} />
    </LoadThreads>
  </template>,
)

const thread = new ThreadHarness(ember())
await thread.comments.should.deep.equal(['Do we commit the generated files?'])
await thread.comment(0).canChange.should.equal(false)

await thread.reply('Yes: a review then shows each change.')
await thread.authors.should.deep.equal(['Ben Okafor', 'Ana Lima'])
await thread.comment(1).canChange.should.equal(true)
```

## A notification in the inbox

The server sends a notification to Ana. The inbox button counts it, and the panel shows it.

```gts
const backend = await startKb(this.owner)
const note = backend.seedDocument({ title: 'Release checklist', owner: ANA })
await backend.live.server.notify(ANA.id, {
  verb: 'commented',
  actor: { type: 'user', id: BEN.id },
  target: { type: 'document', id: note },
  attributes: { title: 'Release checklist', actorName: 'Ben Okafor', actorLogin: 'ben' },
})
const session = this.owner.lookup('service:session') as SessionService
await render(
  <template>
    {{#if session.inbox}}
      <InboxButton @inbox={{session.inbox}} />
      <Inbox @inbox={{session.inbox}} />
    {{/if}}
  </template>,
)

const button = new (harnessOf(InboxButtonHarness))(ember())
const panel = new (harnessOf(InboxHarness))(ember())
await button.unread.should.equal('1')
await panel.notifications.should.deep.equal(['Ben Okafor commented on Release checklist'])
```

Each sample on this page is a test in `docs-app/tests/examples`, so the code on the page runs.
The stories of the app also run as tests: `app/tests/stories-test.ts`.
