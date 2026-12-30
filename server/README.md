# Lumberyard: the server

This server runs Lumberyard, the live Workbench knowledge base. `../CONTRACT.md` is the contract between
this server and the app in `../app/`. Read it first.

The server does these tasks:

- It serves `index.json` and the HTML of each Skillsaw page.
- It signs in users with GitHub.
- It runs the Dovetail rooms: the comment threads, the notes and the notifications.
- It publishes a note to git as a Skillsaw `note` page, through a pull request.
- It serves the built app (`../app/dist`).

One Node process serves all of this from one origin.

## Requirements

- Node 22.18 or later. Node runs the TypeScript files directly (type stripping). There is no build
  step.
- pnpm (the workspace root installs each folder).
- Postgres 14 or later for production. For local runs and tests, the server uses PGlite (Postgres
  in WebAssembly). You do not need to install Postgres for them.

## Run it on your computer

```sh
pnpm install
pnpm dev
```

`pnpm dev` starts the server on `http://127.0.0.1:8787`. It uses these defaults:

- The index is the test fixture (`test/fixtures/index.json`), with two pages.
- The database is PGlite in memory. Set `KB_DATA_DIR` to keep the data between runs.
- The dev sign-in is on (`KB_DEV_LOGIN=1`). The roles are fixed (`src/dev.ts`): `ana` and `bo`
  are editors, and `cy` is a member. A dev run does not read the teams of the GitHub org.
- `kb.editing` is on for the editors (`KB_FLAGS`), so they can write notes.
- A publish answers 503. The dev run does not use the `GITHUB_TOKEN` of your shell or the
  GitHub App, because a publish with them opens a real pull request. To publish from a dev run,
  set `KB_DEV_GITHUB_TOKEN` (and point `KB_WORKBENCH_REPO` and the index at repos for tests).
- The server restarts when you change a file.

Each variable that you set wins over these defaults. For example, to use the index of a real
build:

```sh
KB_INDEX=~/dev/joegaudet.github.io/ember-workbench/_tree/out/index.json pnpm dev
```

To sign in without GitHub, send a dev sign-in:

```sh
curl -c jar -H 'origin: http://127.0.0.1:8787' -H 'content-type: application/json' \
  -d '{"login":"ana"}' http://127.0.0.1:8787/auth/dev
curl -b jar http://127.0.0.1:8787/api/me
```

To see the app, build it first (`pnpm build` in `../app/`). Without a build, the app routes
say that the app is not built. The API routes work.

## Tests

```sh
pnpm typecheck
pnpm test
```

The tests use PGlite in memory, a fake GitHub (`test/fake-github.ts`) and the fixtures in
`test/fixtures/`. They do not use the network. The end-to-end test (`test/e2e.test.ts`) starts
the server on a free port and connects two Dovetail clients over WebSocket.

The smoke test (`../e2e/smoke.cjs`) uses two real browsers on a dev run and the built app. It
checks the live comments on a page, the live text and comments of a note, the inbox and the
toasts. It needs Playwright with Chromium.

```sh
(cd ../app && pnpm build)
pnpm dev &
node ../e2e/smoke.cjs
```

## Environment variables

| Variable                                   | Default                                              | Use                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------ | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                                     | `8787`                                               | The HTTP port.                                                                                                                                                                                                                                                                                                                                              |
| `HOST`                                     | `0.0.0.0` (`127.0.0.1` in dev)                       | The address to listen on.                                                                                                                                                                                                                                                                                                                                   |
| `KB_PUBLIC_URL`                            | none                                                 | The public origin of the app, for example `https://lumberyard.ember-workbench.dev`. The GitHub callback and the origin check use it. Without it, the server uses the `Host` header. Set it in production.                                                                                                                                                   |
| `KB_SECRET`                                | random (not in production)                           | The key that signs the session cookie and the Dovetail tokens. At least 32 characters. If you change it, all users must sign in again.                                                                                                                                                                                                                      |
| `KB_INDEX`                                 | the fixture in dev                                   | The path or the URL of `index.json`. Required.                                                                                                                                                                                                                                                                                                              |
| `KB_PAGES_ROOT`                            | the folder of `index.json`                           | The folder that each local page must be in. A local build has page URLs that go out of the folder of `index.json` (to the checkouts of the projects). Set this to the folder that holds them all, for example `~/dev`.                                                                                                                                      |
| `KB_PEOPLE`                                | none                                                 | The path of `people.json`: the owner names of the pages, to GitHub logins. The notifications use it.                                                                                                                                                                                                                                                        |
| `KB_GITHUB_ORG`                            | `Ember-Workbench`                                    | The GitHub org whose teams give the roles of the configured tenant (ADR-0010). An org owner is an `owner`.                                                                                                                                                                                                                                                  |
| `KB_TEAM_PREFIX`                           | `lumberyard-`                                        | The start of the team slugs: `<prefix>editors` are editors, and `<prefix>viewers` are members. A person in no team has no role.                                                                                                                                                                                                                             |
| `KB_ROLES_URL`, `KB_ROLES_SECRET`          | none                                                 | The origin of the server that hosts Benchdog, and the secret of Lumberyard there (32 characters or more). Benchdog then gives the roles of the configured tenant, and the teams give none.                                                                                                                                                                  |
| `KB_HOST_ISSUER`                           | none                                                 | The origin of a host app that signs people in (CONTRACT.md, "A host app"). It must be https, or http on localhost or `*.internal`.                                                                                                                                                                                                                          |
| `KB_PUBLIC_COMMENTS`                       | off                                                  | `1`: each signed-in user can read the comments and the notes. Only the editors can write.                                                                                                                                                                                                                                                                   |
| `KB_DRIVE`                                 | off                                                  | `1`: each tenant has files (CONTRACT.md, "The drive"). Before you set it for real files, put the pages on an origin of their own: a page can run scripts on the origin of the app.                                                                                                                                                                          |
| `KB_API_TOKENS`                            | none                                                 | The read-only API tokens of the agents: `<name>:<sha256 hex of the token>`, with commas between them. See "API tokens for agents".                                                                                                                                                                                                                          |
| `KB_DEV_LOGIN`                             | off (`1` in dev)                                     | `1`: adds `POST /auth/dev`. Never set it in production. The server does not start with it when `NODE_ENV=production`.                                                                                                                                                                                                                                       |
| `KB_DEV_GITHUB_TOKEN`                      | none                                                 | `pnpm dev` only: the token of a publish. A dev run does not use `GITHUB_TOKEN`, so the token of your shell cannot open a real pull request by mistake.                                                                                                                                                                                                      |
| `DATABASE_URL`                             | none                                                 | The Postgres URL. Without it, the server uses PGlite. With `NODE_ENV=production`, set it (or `KB_DATA_DIR`).                                                                                                                                                                                                                                                |
| `KB_DATABASE_LISTEN_URL`                   | `DATABASE_URL_UNPOOLED`                              | A direct Postgres URL for the LISTEN of the bus, and for the lock of a move of a team database. A pooled URL in transaction mode cannot LISTEN. Neon on Vercel sets `DATABASE_URL_UNPOOLED`. Without both, the bus uses `DATABASE_URL`.                                                                                                                     |
| `KB_BUS`                                   | off (on in `vercel.ts`)                              | `1`: the instances share a bus on Postgres (ADR-0007). Use it when more than one instance runs on one database. It needs `DATABASE_URL`.                                                                                                                                                                                                                    |
| `CRON_SECRET`                              | none                                                 | The bearer token of the cron routes `GET /api/cron/<job>`. Vercel sets it and sends it. Without it, the cron routes are not there.                                                                                                                                                                                                                          |
| `KB_LOAD_SECRET`                           | none                                                 | The bearer token of the seed routes of the load test (`POST /api/load/seed`, `POST /api/load/remove`). At least 32 characters. Without it, the routes are not there. Remove it after the test.                                                                                                                                                              |
| `KB_LOAD_FIXTURES`                         | `test/fixtures` (`fixtures/` in the Vercel Function) | The fixture folder of the seed.                                                                                                                                                                                                                                                                                                                             |
| `KB_DATA_DIR`                              | none                                                 | The folder of the PGlite data. Without it and without `DATABASE_URL`, the data is in memory only.                                                                                                                                                                                                                                                           |
| `KB_RECORD`                                | none                                                 | `postgres` or `claude`: the record setting of each tenant of an own deploy (ADR-0008). Without it, each tenant has its own setting, and an owner changes it.                                                                                                                                                                                                |
| `KB_DATABASE_KEY`                          | none                                                 | At least 32 characters: the key that seals the URL of each team database (ADR-0008). Without it, an owner cannot link a team database. If you change it, the comments and the notes of each linked tenant stop until its owner links the same URL again. Link the same URL first: a link to a different database does not move the rows.                    |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | none                                                 | The client of the Lumberyard GitHub App, for the sign-in.                                                                                                                                                                                                                                                                                                   |
| `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`  | none                                                 | The Lumberyard GitHub App: its id and its PEM key (`\n` in one line is a new line). The roles of the installed tenants come from GitHub with it, and the roles of the configured tenant come from the teams of `KB_GITHUB_ORG`. Without it, nobody has a role in the configured tenant, and the roles of the installed tenants come from the database only. |
| `GITHUB_APP_SLUG`                          | none                                                 | The name of the app in its URL. `/api/me` gives the install link with it.                                                                                                                                                                                                                                                                                   |
| `GITHUB_TOKEN`                             | none                                                 | The token of a publish. Without it, a publish uses a token of the GitHub App (one repo, Contents and Pull requests write); with no app, it answers 503.                                                                                                                                                                                                     |
| `GITHUB_APP_WEBHOOK_SECRET`                | none                                                 | The secret of the webhook of the Lumberyard GitHub App (`POST /api/github/webhook`). Without it, the webhook answers 503.                                                                                                                                                                                                                                   |
| `KB_WORKBENCH_REPO`                        | `joegaudet/joegaudet.github.io`                      | The repo of the notes of the project `workbench`.                                                                                                                                                                                                                                                                                                           |
| `KB_WORKBENCH_DIR`                         | none                                                 | A folder before `docs/` in the Workbench repo, for example `ember-workbench`.                                                                                                                                                                                                                                                                               |
| `KB_FLAGS`                                 | none                                                 | A Benchdog flag set: a path to a JSON file, or the JSON. The groups `editors` and `signed-in` are available. The flag `lumberyard.installs` lists the accounts that can install the GitHub App (`../CONTRACT.md`).                                                                                                                                          |
| `KB_APP_DIST`                              | `../app/dist`                                        | The folder of the built app.                                                                                                                                                                                                                                                                                                                                |
| `KB_INDEX_RELOAD_SECONDS`                  | `300` (`10` in dev)                                  | The time between two loads of the index. `0` stops the timer.                                                                                                                                                                                                                                                                                               |
| `KB_PR_CHECK_SECONDS`                      | `300`                                                | The time between two checks of the open pull requests. `0` stops the timer.                                                                                                                                                                                                                                                                                 |
| `KB_PURGE_SECONDS`                         | `86400`                                              | The time between two purges of the tenants that are uninstalled for 30 days. The purge also runs at the start. `0` stops it.                                                                                                                                                                                                                                |
| `KB_OTLP_ENDPOINT`                         | none                                                 | The OTLP/HTTP base URL of the OTel Collector of Benchdog Observe, for example `http://collector.railway.internal:4318`. Without it, the server sends no telemetry and does not load the OTel SDK. See "Benchdog Observe".                                                                                                                                   |
| `KB_OTLP_ENVIRONMENT`                      | `production`                                         | The Benchdog environment of each span and record.                                                                                                                                                                                                                                                                                                           |
| `KB_RELEASE`                               | the git sha, else the version                        | The release (`service.version`) of each span and record. Without it: `RAILWAY_GIT_COMMIT_SHA` (Railway sets it), else `GITHUB_SHA`, else the version in `package.json`.                                                                                                                                                                                     |

Send `SIGHUP` to the process to load the index, `people.json` and the flags again at once.

When the index loads and the `sha256` of a page changes, the server checks the anchors of the
threads of that page. A thread whose text is not on the page any more gets the state `outdated`.
The server also does this check at the start.

## Give access

The roles of the configured tenant come from the teams of the GitHub org `KB_GITHUB_ORG`
(ADR-0010). To give access to a person, add the person to a team of the org:

| Team                  | Role     | The person can                                                   |
| --------------------- | -------- | ---------------------------------------------------------------- |
| (an owner of the org) | `owner`  | Do all that an editor does, and change the settings of the team. |
| `lumberyard-editors`  | `editor` | Write notes, write in each room, and publish.                    |
| `lumberyard-viewers`  | `member` | Read the comments and the notes, and write comments.             |

1. In GitHub, open the org, then **Teams**, then the team.
2. Add the person. The person must accept the invitation: a pending invitation gives no role.
3. The role starts at the next request after the cache period (5 minutes at most).

To remove access, remove the person from the team. The access ends in 5 minutes or less. A
person in no team can read the public pages only. When GitHub does not answer, nobody can write
in the configured tenant until GitHub answers again.

The server reads the teams with a token of the install of the GitHub App on the org. The app
needs the organization permission Members (read). With no install there, nobody has a role.

## The pages and their files

`GET /api/pages/<page id>` gives the HTML of a page with one change: a `<base href="…">` as the
first child of `<head>`. The relative assets and links of the page then resolve. Each other
character of the page stays the same. A page that has a `<base>` with an `href` keeps it.

- For a remote page, the base is the URL of the page.
- For a local page, the base is `/api/files/<page id>/`. This route serves the files of the page
  folder. It also serves the files of the docs folder of the project (the page folder without the
  key of the page), so a path such as `../../assets/site.js` resolves.
- For a page of an installed tenant, the base is `/api/orgs/<slug>/files/<page id>/`. The HTML
  comes from the database. The files come from GitHub at the commit of the index, with the install
  token, so the assets of a private repo load too. The server keeps 300 files in a cache.

`/api/files/` serves only files of a known type (HTML, CSS, JavaScript, JSON, images, fonts, text,
Markdown, PDF). It does not serve a hidden file (a name that starts with `.`), a folder, or a file
out of the docs folder or out of `KB_PAGES_ROOT`. A link cannot go out of them. Each file has the
header `Content-Security-Policy: sandbox`, so a file that a person opens alone cannot use the app.

The `ETag` of a page is the `sha256` of the original file (as in the index), then a part of the
hash of the base. The `sha256` of the anchors is always the hash of the original file.

## API tokens for agents

An agent can read the comments and the notes with a read-only API token. Make a token:

```sh
pnpm token ci-bot
```

The script prints the token and an entry for `KB_API_TOKENS`. Give the token to the agent. Add the
entry to `KB_API_TOKENS` and restart the server. The server keeps only the sha256 of the token.
To remove a token, remove its entry.

The agent sends the token in the `Authorization: Bearer <token>` header. The token gives read
access to these routes only, as the user `agent:<name>`:

- `GET /api/threads`
- `GET /api/documents`
- `GET /api/documents/<id>`

A token does not give a write, a publish, `/api/me`, `/api/token` or a Dovetail connection. The
server compares the hashes in constant time.

## Deploy

You can deploy in two ways: one Node process, or a Vercel Function (ADR-0007). Both need one
Postgres database.

These steps are the same for both:

1. Make a Postgres database. Set `DATABASE_URL`. The server makes and updates its tables at the
   start.
2. Make the Lumberyard GitHub App. Give it the repository permissions Contents (read) and
   Metadata (read), and the organization permission Members (read). Subscribe it to the `Push`
   and `Repository` events. Set its callback URL to `<KB_PUBLIC_URL>/auth/github/callback`, and
   its webhook URL to `<KB_PUBLIC_URL>/api/github/webhook`. Set `GITHUB_CLIENT_ID`,
   `GITHUB_CLIENT_SECRET`, `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_SLUG` and
   `GITHUB_APP_WEBHOOK_SECRET`.
3. Make a fine-grained GitHub token for the publish. Give it these permissions on the repo of each
   project and on the Workbench repo: Contents (read and write) and Pull requests (read and
   write). Set `GITHUB_TOKEN`. Or give the app Contents (write) and Pull requests (write), and
   do not set `GITHUB_TOKEN`: a publish then uses a token of the app (`../CONTRACT.md`, "Publish
   a note").
4. Set `KB_PUBLIC_URL`, `KB_SECRET` (for example `openssl rand -base64 48`), `KB_INDEX` and
   `NODE_ENV=production`. Do not set `KB_EDITORS`: the server does not start with it.
5. Install the app on the org `KB_GITHUB_ORG`. Make the teams `<KB_TEAM_PREFIX>editors` and
   `<KB_TEAM_PREFIX>viewers` there (see "Give access").

### One Node process

Build the app in `../app/`. Then start the server with `pnpm start`. The timers do the timed
work.

### A Vercel Function

`pnpm build:vercel` (at the root) builds the app, then writes `.vercel/output` with the Build
Output API of Vercel (`scripts/vercel-build.mjs`):

- `static/`: the files of the app. The CDN of Vercel serves them.
- `functions/index.func/`: one Node function, `src/vercel.ts` in one file. It serves the API,
  `/dovetail` and the routes of the app.
- `config.json`: the routes, and the jobs of Vercel Cron (see "More than one instance" in
  `../CONTRACT.md`).

Do these steps on Vercel:

1. Make a project with the build command `pnpm build:vercel`. Turn on Fluid compute: the
   WebSockets need it.
2. Add Neon Postgres from the Vercel Marketplace. It sets `DATABASE_URL` and
   `DATABASE_URL_UNPOOLED`. The bus listens on `DATABASE_URL_UNPOOLED`.
3. Set the variables of the steps above, and `CRON_SECRET`. Set `KB_INDEX_RELOAD_SECONDS`,
   `KB_PR_CHECK_SECONDS` and `KB_PURGE_SECONDS` to `0`: the cron jobs do that work.
4. Add the domain.

`vercel.ts` turns on the bus, and gives the work after an answer to `waitUntil`. A function has
no disk, so it needs `DATABASE_URL`.

### Rules

Obey these rules:

- **Keep WebSockets open.** The live rooms use a WebSocket at `/dovetail/ws`. A host must keep a
  WebSocket open. On Vercel, a WebSocket closes at the longest run of the function (800 seconds
  on the Pro plan). The Dovetail client then connects again and gets the changes that it did not
  see.
- **Use one origin.** The app, the API and `/dovetail` must have the same origin. Dovetail sets no
  CORS headers, and the session cookie is `SameSite=Lax`.
- **Use the bus for more than one instance.** With more than one instance on one database, set
  `KB_BUS=1` (`vercel.ts` does this). Without the bus, an instance does not load the index that
  another instance read, and two instances do not share the live changes of a room. The Dovetail
  server uses the same bus (`dovetailBus` in `src/bus.ts`), so each instance has one LISTEN
  connection.
- **Pass the upgrade.** If a proxy is in front of the server, it must pass the `Upgrade` and
  `Connection` headers to `/dovetail/ws`, and keep idle connections open for at least 60 seconds.
- **Use HTTPS.** With an `https:` value in `KB_PUBLIC_URL`, the cookies get the `Secure` flag.

## Benchdog Observe

The server sends its traces and its backend errors to the OTel Collector of Benchdog Observe
(`@benchdog-ts/otel`, `src/observe.ts`). The app sends its page views, web vitals and errors from
the browser (`@benchdog-ts/rum`, `../app/app/lib/observe.ts`). The Benchdog dashboard shows the
data.

- **Off by default.** Without `KB_OTLP_ENDPOINT`, the server does not load the OTel SDK, makes no
  exporter and sends nothing.
- **Start order.** `src/main.ts` and `src/dev.ts` start Observe before the server modules load:
  the instrumentation patches `http` and `pg` when they load.
- **Service.** `service.name` is `lumberyard-server`. `deployment.environment.name` is
  `KB_OTLP_ENVIRONMENT`. `service.version` is `KB_RELEASE`, else the git sha of the build.
- **Spans.** Each HTTP request has a server span with its Hono route (`http.route`, for example
  `/api/orgs/:org/flags`). The files in `/assets/` have no span. A Postgres query in a request has
  a child span.
- **WebSockets.** The messages of a Dovetail WebSocket make no span: the upgrade has no span, and
  a query with no request span has no span (`requireParentSpan`). We skip them, and do not sample
  them. A request of the Dovetail client (`GET /api/token`) has a span.
- **Flags.** Each flag check of a request goes on its span as `feature_flag.<key>`.
- **Errors.** An error of a request goes on its span as an exception. An error out of a request (a
  timer, the bus) goes on a span `kb.error`. Benchdog makes an issue from each exception.
- **Logs.** A log line in a request gets `trace_id=… span_id=…` at its end.
- **No secrets.** A span has no header, no query string and no SQL parameter. The exporter also
  redacts each attribute and each record (`OBSERVE_RULES`): tokens, cookies, JWTs, API keys, email
  addresses, the values of `code=`, `state=`, `token=`, `signature=` and similar, the IP address
  and the user agent of the client, and the host and the user of a database. The text of a note or
  a comment goes over the WebSocket, which has no span. In the browser, RUM masks the message of an
  error (it can hold the text of a note), and keeps the type and the frames (`RUM_RULES`).
  `test/observe.test.ts` and `app/tests/unit/observe-test.ts` check this.
- **CORS.** The server has no CORS headers: the app and the API have one origin. Thus the trace
  headers (`traceparent`, `tracestate`, `baggage`) need no allow list.

On Railway, set `KB_OTLP_ENDPOINT=http://collector.railway.internal:4318` (the private host of the
Collector). Railway sets `RAILWAY_GIT_COMMIT_SHA`. The Collector must allow the origin of the app
(`https://lumberyard.ember-workbench.dev`) for the RUM of the browser.

The app build reads these variables:

| Variable          | Default                                                  | Use                                                 |
| ----------------- | -------------------------------------------------------- | --------------------------------------------------- |
| `KB_RUM_ENDPOINT` | `https://otel.ember-workbench.dev` in a production build | The public URL of the Collector. Empty: RUM is off. |
| `KB_RELEASE`      | `RAILWAY_GIT_COMMIT_SHA`, else `GITHUB_SHA`, else none   | The release of the records of the app.              |

The default endpoint works only on the origin `https://lumberyard.ember-workbench.dev`: an image
that a team builds and runs on its own host sends nothing to it. With `KB_RUM_ENDPOINT`, each origin
sends. A test, a development run, the demo of the site and the stories page have no RUM endpoint. The
app shows no consent banner, so RUM uses the cookieless mode for each reader (signed in or not):
page views, web vitals and errors go out with no id, and spans and events do not go out. The app
keeps no id in a cookie or in the storage of the browser. There is no session replay. The
same-origin requests of the app get `traceparent`, so the server span continues the trace of the
page.

## The load test

NFR-6 of the PRD: the deploy serves 50 tenants and 500 people online, and 95% of the writes take
200 ms or less. `pnpm load` (`src/load-cli.ts`) runs the load test, and makes the test tenant of
the smoke test on a deploy.

The seed makes test tenants with no install, and people with no GitHub id. Their roles come from
the table only, so no request goes to GitHub. Each tenant has the repo `millwork` with the pages
of the fixture (`test/fixtures`). The slug of a tenant is `<prefix>-01`, `<prefix>-02`…, and the
id of a person starts with `seed:`. A person signs in with a session cookie that the tool signs
with `KB_SECRET`. The dev sign-in is not necessary. The pages of a seeded tenant come from the
database, so the seed also works on a deploy with no GitHub App.

1. Make the tenants. `DATABASE_URL` is the database of the deploy:

   ```sh
   DATABASE_URL=… pnpm load seed --tenants 50 --people 10
   ```

   When you cannot connect to the database, set `KB_LOAD_SECRET` on the deploy. Then the server
   of the deploy seeds its own database:

   ```sh
   KB_LOAD_SECRET=… pnpm load seed --origin https://lumberyard.ember-workbench.dev --tenants 50
   ```

2. Run the clients. `KB_SECRET` is the secret of the deploy:

   ```sh
   KB_SECRET=… pnpm load run --origin https://lumberyard.ember-workbench.dev --every 10 --for 600
   ```

   Behind a proxy, set `HTTPS_PROXY` and `NODE_USE_ENV_PROXY=1` (Node 22.21 or later): the
   WebSockets and the requests of the tool go through the proxy.

   Each client joins the room of a page in its tenant, writes a thread, then writes one comment
   each 10 seconds for 10 minutes. The time of a write is the time from the `write` to its `ack`.
   After each write, a `ping` gives the time of the network. The tool prints the times at the
   50th, 95th and 99th percentile. It passes when each client joins, each write gets an ack,
   and the 95th percentile is 200 ms or less (`--p95`). `--out <file>` keeps each time.

3. Remove the tenants, with their data and their people (`--origin` works here too). Then
   remove `KB_LOAD_SECRET` from the deploy:

   ```sh
   DATABASE_URL=… pnpm load remove
   ```

For the smoke test on a deploy, seed one tenant with the people ana and bo, and write their
sessions to a file. The file is a secret for one hour:

```sh
DATABASE_URL=… pnpm load seed --prefix smoke --tenants 1 --logins ana,bo
KB_SECRET=… pnpm load sessions --prefix smoke --logins ana,bo --out sessions.json
KB_SMOKE_SESSIONS=sessions.json node ../e2e/smoke.cjs https://lumberyard.ember-workbench.dev
DATABASE_URL=… pnpm load remove --prefix smoke
```

An installed tenant has no `people.json` yet. So on a seeded tenant, the smoke test does not
check the notification of the owner of the page.

## Publish a note

`POST /api/documents/<id>/publish` starts a publish. The steps are in `../CONTRACT.md`. The server
writes `docs/notes/<date>-<slug>/index.html` on a new branch of the repo of the project, and opens
a pull request, with `GITHUB_TOKEN` or else with a token of the GitHub App. While that pull request
is open, the next publish writes to the same branch.
After the merge, the next publish opens a new pull request.

The server never writes over a change in git. A publish stops with the state `failed` in these
cases:

- The file on the base branch is not the file of the last merged publish.
- The file is on the base branch already at the first publish.
- The file on the branch of the open pull request changed after the last publish.

To continue, copy the change into the note or remove the change in git. Then publish again.

Until Skillsaw has the `note` kind on npm, `skillsaw tree` does not find `docs/notes/`. The pull
request says so.

## Files

| File                                                              | Use                                                                                                                                          |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/main.ts`, `src/serve.ts`, `src/dev.ts`                       | The start of the server (`pnpm start`, `pnpm dev`).                                                                                          |
| `src/org-roles.ts`                                                | The roles of the configured tenant from the teams of the GitHub org (ADR-0010), and fixed dev roles.                                         |
| `src/benchdog-roles.ts`                                           | The roles of the configured tenant from Benchdog, with KB_ROLES_URL.                                                                         |
| `src/host-token.ts`                                               | The check of the token of a host app, with KB_HOST_ISSUER.                                                                                   |
| `src/config.ts`                                                   | The environment variables.                                                                                                                   |
| `src/app.ts`                                                      | The routes and the Dovetail server: it joins the parts below.                                                                                |
| `src/tenant-api.ts`, `src/tenant-request.ts`                      | The routes of one tenant, and who asks with which rights.                                                                                    |
| `src/system-api.ts`, `src/http.ts`                                | The cron and the seed routes, and the helpers of the routes.                                                                                 |
| `src/tenancy.ts`, `src/host.ts`, `src/jobs.ts`, `src/listener.ts` | The parts of the tenants, the shared log and bus, the timers, and the HTTP server.                                                           |
| `src/auth.ts`                                                     | The GitHub sign-in, the session, the tokens and the access rules.                                                                            |
| `src/access.ts`                                                   | The roles and the grants, and the `authorize` rule of a room.                                                                                |
| `src/drive.ts`                                                    | The files of a tenant: `@inlay-ts/storage` on the tables of the tenant, and the live state of each file (ADR-0011).                          |
| `src/tenants.ts`, `src/tenant-hub.ts`                             | The tenants, their repos and memberships, and the context of each tenant (ADR-0001).                                                         |
| `src/team-databases.ts`, `src/team-rows.ts`                       | The database of a team: its link, its pool, and the move of the rows of the team (ADR-0008).                                                 |
| `src/webhook.ts`                                                  | `POST /api/github/webhook`: the installs of the Lumberyard GitHub App.                                                                       |
| `src/github-app.ts`, `src/memberships.ts`                         | The GitHub App (its JWT and install tokens) and the roles from GitHub, checked each 10 minutes.                                              |
| `src/tenant-index.ts`, `src/repo-index.ts`, `src/tarball.ts`      | The index of each installed tenant: the repos from their tarballs, and the tree of `skillsaw tree`.                                          |
| `src/writes.ts`                                                   | `handleWrite`: the rules of each record, and the notifications.                                                                              |
| `src/anchor.ts`, `src/page-text.ts`, `src/reanchor.ts`            | The anchors of the threads.                                                                                                                  |
| `src/index-source.ts`, `src/base.ts`                              | `index.json`, the pages with their base, and the files route, with the host allow-list and the cache.                                        |
| `src/api-tokens.ts`, `src/token.ts`                               | The read-only API tokens of the agents, and `pnpm token`.                                                                                    |
| `src/mime.ts`                                                     | The content types of the served files.                                                                                                       |
| `src/db.ts`, `src/migrations.ts`, `src/repos.ts`, `src/stores.ts` | The tables, and the Dovetail stores on them.                                                                                                 |
| `src/publish.ts`, `src/note-page.ts`, `src/github.ts`             | The publish of a note.                                                                                                                       |
| `src/flags.ts`                                                    | `GET /api/flags`, with the Benchdog evaluator.                                                                                               |
| `src/load.ts`, `src/load-cli.ts`                                  | The test tenants and the clients of the load test (`pnpm load`).                                                                             |
| `src/bus.ts`                                                      | The bus between the instances, on Postgres LISTEN/NOTIFY (ADR-0007).                                                                         |
| `src/observe.ts`                                                  | Benchdog Observe: the spans of the requests and of their queries, the flag checks, the errors as issues, and the trace ids in the log lines. |
| `src/vercel.ts`, `scripts/vercel-build.mjs`                       | The Vercel Function, and the build of `.vercel/output`.                                                                                      |
| `src/static.ts`                                                   | The built app.                                                                                                                               |
