# Lumberyard: the app

This is the Ember app of Lumberyard, the live Workbench knowledge base. It shows the pages of the index
(`index.json`) in a frame, and it adds two things:

- comment threads on each page, live, with presence;
- notes: documents that people write together in the app, and publish to git.

`../CONTRACT.md` is the contract between this app and the server (`../server`). Read it first.

## Run it with the server

The app and the server have one origin. In development, Vite serves the app and sends
`/api`, `/auth` and `/dovetail` (with the web socket) to the server.

1. Start the server: `pnpm dev` in `../server`. It listens on `http://127.0.0.1:8787`, with
   the dev sign-in on, the editors `ana` and `bo`, and the member `cy`.
2. In this folder:

   ```sh
   npm install
   pnpm start
   ```

3. Open the URL that Vite prints. Use **Dev sign-in** in the sidebar to sign in as a login
   that is an editor (for example `ana`).

Another server address: `KB_SERVER=http://localhost:5000 pnpm start`.

For production, `pnpm build` writes the app to `dist/`. The server serves `dist/`, with
`index.html` for each app route.

## Scripts

| Script           | What it does                                                                                                                        |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm start`     | The app in development, on the server of `KB_SERVER` (default `http://127.0.0.1:8787`). The stories are at `/jig/`.                 |
| `pnpm build`     | The production app, in `dist/`.                                                                                                     |
| `pnpm build:jig` | The stories page as a static site, in `dist-jig/`. It needs no server.                                                              |
| `pnpm test`      | Builds the tests (in `dist-test/`) and runs them in headless Chrome.                                                                |
| `pnpm typecheck` | Glint and TypeScript (`ember-tsc`), for the `.ts` and `.gts` files.                                                                 |
| `pnpm lint`      | ESLint, with the recommended rules of ESLint, typescript-eslint and eslint-plugin-ember.                                            |
| `pnpm codegen`   | Writes `app/generated/` from `../contract/openapi.json` (Millwork). Run it after each change of the contract, and commit the files. |

The tests use Chrome or Chromium: `CHROME_BIN`, or else `/opt/pw-browsers/chromium` when it is
there, or else the Chrome that testem finds.

## The screens

| Route              | What it shows                                                                                                                                                                                                                                                                                        |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                | The tree of the projects and their pages, and the search. ⌘K (or Ctrl+K) opens the command palette from each screen.                                                                                                                                                                                 |
| `/p/<page id>`     | The page in a frame. Select text, then **Comment**: the thread is in the margin, and the text has a highlight. The margin also shows who is on the page, and who is typing.                                                                                                                          |
| `/comments`        | The open comment threads of all the pages, in a table.                                                                                                                                                                                                                                               |
| `/notes`           | The notes, as a table or as a board by status. Drag a card to change its status.                                                                                                                                                                                                                     |
| `/notes/new`       | A form for a new note.                                                                                                                                                                                                                                                                               |
| `/notes/<id>`      | The note: its details, the editor (live, with the cursors of the others), the threads on its text, and **Publish**.                                                                                                                                                                                  |
| `/files`           | The files of the team: folders, documents and a trash, in the Drive of Inlay. A person who opens a document goes to its page.                                                                                                                                                                        |
| `/files/<id>`      | A text or an outline, live for each person in it. A member reads it.                                                                                                                                                                                                                                 |
| `/settings/livery` | The team livery, for owners (the flag `kb.team-livery`): the name, the mark, the colours with a live contrast check (4.5:1; Save is off while it fails), the logo upload, **Use the repo livery** and a preview. Others get no menu item, and the route says that only owners can change the livery. |

The sidebar has the sign-in (or the user menu) and the inbox, with the notifications of
the user (a comment on a thread of theirs, a reply, a resolve).

### Comments

- An anchor is made from the HTML of the page as `GET /api/pages/<id>` sends it, before a
  script of the page changes it. The frame shows the page after its scripts, so the app finds
  the text in both (`app/lib/anchor.ts` says how). The anchor rule is a copy of the rule of the
  server: keep the two the same.
- A person can change and delete only their own comments. A thread can be resolved and opened
  again.
- With no network, a new comment waits in a queue, and the sidebar counts it. It is
  sent when the network is back.
- When the page changes and the text of a thread is not there any more, the thread is
  **outdated**. It stays in the margin, under its section.

### Notes and publish

- Two people can write in the same note at the same time (Dovetail and Yjs). Each comment on a
  note also writes a comment event (`commented`, `replied`, `resolved`) to the server, so the
  owner of the note gets a notification.
- **Publish** sends the note to git as a pull request. The state goes
  none → pending → open → merged, or to failed. A publish while the pull request is open
  updates that pull request. After a failure, **Retry** publishes again.

### Flags

The server gives four flags (`GET /api/flags`, with Benchdog):

- `kb.comments`: with it off, the pages have no comments, the sidebar has no Comments link, and
  `/comments` says that the comments are off.
- `kb.editing`: with it off, the sidebar has no Notes link, and `/notes` says that the notes are
  off.
- `lumberyard.files`: the setting `KB_DRIVE` of the server. With it off, the sidebar has no Files
  link, and `/files` says that the files are off.
- `kb.team-livery`: the livery of the team (off by default). The app reads
  `GET /api/orgs/<org>/livery` with the team, and again on each page that it opens, so a member
  gets a change on the next page. The livery service (`app/services/livery.ts`) puts the accent,
  the paper and the dark accent on the livery tokens, and the highlights take the accent. The
  sidebar shows the logo of the team (an `img` with the team name as its alt text) or its mark,
  and the team name. Each page in the frame gets `--accent` and `--paper` in a style sheet of its
  document (`adoptedStyleSheets`); the page file does not change. The CSS comes only from the
  colours that are `#rrggbb`.

### The workspace

The app is a workspace. A sidebar (`WorkspaceSidebar`) has the name of the app with the team (the
team menu), the search, the links with the inbox, the page tree, the user with the sync state, a
collapse button and a theme button. The sync state is one word, `Saved`, and it speaks up when the
app is offline. The sidebar collapses to an icon rail.

The home page is the index of the pages: one filter, a section for each project and a row for each
page. The recent changes and the open comments are at its side. The one search and the tree are in
the sidebar.

A page has a toolbar (the breadcrumb, the badges, the published page) and an inspector in the
AppShell Aside region, with the tabs Comments (the comment margin), Outline and Details. A click on a
passage opens the Comments tab at its thread.

When the app is less than 768px wide, the sidebar and the inspector are drawers over the page (Esc,
a link or a click out of the drawer closes it). A bar at the top has the name, the search and the
menu, which opens the sidebar. The app has no horizontal scroll at 320px.

The app uses the livery tokens (`app/styles/livery.css`), follows the system theme, and keeps the
state of its panes in `localStorage` (`kb.sidebar`, `kb.inspector`, `kb.tab`, `kb.theme`). ⌘B (Ctrl+B)
opens and closes the sidebar, and ⌘. (Ctrl+.) the inspector. A date is relative up to a week, then it
is as `Nov 20` (`app/lib/time.ts`).

## How it is made

| Folder                                           | What is in it                                                                                                                                                                                                        |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/routes`, `app/templates`, `app/controllers` | The routes of the table above.                                                                                                                                                                                       |
| `app/components`                                 | The parts of the screens.                                                                                                                                                                                            |
| `app/services`                                   | `api` (the HTTP routes and the Dovetail transport), `kb` (the index and the search), `session` (the user, the live client, the inbox), `flags`, `comments`, `notes`, `store`.                                        |
| `app/lib`                                        | Plain modules: the anchor rule (`anchor.ts`), the index and the tree (`kb-index.ts`), the store ops (`records.ts`), the enum labels (`enums.ts`), the state charts (`charts.ts`), the form checks (`validators.ts`). |
| `app/generated`                                  | Written by Millwork codegen. Do not change these files by hand.                                                                                                                                                      |
| `fake/`                                          | An in-page fake of the server: the HTTP routes, the pages and the real Dovetail server core, and a fake second person (`fake/client.ts`). The tests and the stories use it. It is not in the production build.       |
| `stories/`                                       | The stories of the parts (Jig): the thread, the composer, the margin, the highlights, presence, offline, outdated and the inbox. The live stories run on the fake server.                                            |
| `tests/`                                         | Unit tests, application tests and a test for each story. `tests/harnesses` has a harness for each part. The tests use the harnesses, not DOM queries.                                                                |

## Tools

| Tool       | Where                                                                                                                                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Dovetail   | The live client (`session` service): store feed, optimistic writes, offline queue, presence, the notification inbox, the toasts, and the note editor (Tiptap) with its threads. The fake server uses the Dovetail server core. |
| Joinery    | The shell and the parts: bar, buttons, badges, popovers, menus, alerts, avatars.                                                                                                                                               |
| Formwright | The forms: the dev sign-in, the comment composer, the note form and the team livery.                                                                                                                                           |
| Real Enums | The labels and the classes of `ThreadState`, `DocumentStatus`, `DocumentKind` and `PublishState` (`app/lib/enums.ts`).                                                                                                         |
| Switchyard | The state charts (`app/lib/charts.ts`): the thread card (one form at a time: a reply, an edit or a delete question) and the publish.                                                                                           |
| Millwork   | `../contract/openapi.json` to the WarpDrive schemas, the enums, the validators and the mocks (`pnpm codegen`).                                                                                                                 |
| WarpDrive  | The store of the records.                                                                                                                                                                                                      |
| Lattice    | The table of the open comments, the table of the notes and the board of the notes.                                                                                                                                             |
| Scribe     | The command palette (⌘K), with the in-browser index.                                                                                                                                                                           |
| Benchdog   | The flags `kb.comments` and `kb.editing`.                                                                                                                                                                                      |
| Harnessed  | The harnesses of the tests (`tests/harnesses`).                                                                                                                                                                                |
| Jig        | The stories (`stories/`), the stories page (`jig/`) and the story tests.                                                                                                                                                       |
