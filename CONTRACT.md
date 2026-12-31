# Lumberyard: the contract

This file is the contract between the server (`server/`) and the Ember app (`app/`) of
Lumberyard, the live Workbench knowledge base. Change it first, then change the code on the two
sides. The code keeps the short name `kb`: the `KB_*` settings, the `kb/` modules of the app
and the `kb` room. Lumberyard was the folder `ember-workbench/_kb` of `joegaudet.github.io` until
2026-12-06; its history came with it.

Lumberyard runs at `https://lumberyard.ember-workbench.dev` (planned).

The app adds two things to the Workbench knowledge base:

1. Comment threads on each Skillsaw page. Each signed-in editor can write, reply, edit, delete,
   resolve and reopen. The other readers of the page see the changes live, with presence.
2. Notes: documents that a person writes in the app, not documents that an agent skill
   generates. Many people can edit a note at the same time. A note goes to git as a Skillsaw
   `note` page through a pull request.

Git stays the source of truth for each published page. The app keeps the comments, the drafts and
the notifications.

## Layout

```
CONTRACT.md        this file
contract/          openapi.json: the JSON:API resources below. Millwork codegen reads it.
server/            Node 22 (type stripping), Hono and @dovetail-ts/server. `node --test`.
app/               Ember app (Vite, Embroider, TypeScript, .gts). QUnit in headless Chrome.
e2e/               smoke.cjs: two people in two browsers, on the real server and the built app.
docs/              The PRD and the ADRs (Skillsaw pages).
```

The server serves the app, the API and the Dovetail routes from one origin. Dovetail's server
sets no CORS headers, so one origin is necessary.

## The index: `index.json` (version 1)

`workbench-tree build` writes `index.json` next to the page that it builds:
`_tree/out/index.json`, or `ember-workbench/knowledge-base/index.json` with `--public`. The
server reads it from `KB_INDEX` (a path or a URL).

```jsonc
{
  "version": 1,
  "name": "Ember Workbench",
  "url": "https://ember-workbench.dev/knowledge-base/", // null for a local build
  "changed": "2026-12-05", // newest change; no build time, so a build is the same each day
  "projects": [
    {
      "slug": "millwork",
      "repo": "ember-workbench/millwork",
      "name": "Millwork",
      "docs": "https://joegaudet.com/millwork/", // family.json url, or ""
      "pagesUrl": "https://joegaudet.com/millwork/docs/", // tracker.pagesUrl, or ""
      "kb": "https://…/docs/index.html", // the knowledge base of the project, or ""
      "problem": "", // why the project was not read, or ""
      "groups": [
        {
          "id": "codegen",
          "title": "Codegen",
          "summary": "",
          "pages": ["millwork/prd/2026-11-20-codegen"],
        },
      ],
    },
  ],
  "pages": [
    {
      "id": "millwork/prd/2026-11-20-codegen", // <project slug>/<skillsaw key>
      "project": "millwork",
      "key": "prd/2026-11-20-codegen",
      "kind": "prd", // one-pager | prd | design-review | adr | walkthrough | quality | triage | note
      "title": "Codegen from one contract",
      "status": "Draft", // the label of the status tag
      "state": "draft", // data-status
      "owner": "Bo",
      "summary": "…",
      "date": "2026-11-20", // created or date, or ""
      "url": "https://joegaudet.com/millwork/docs/prd/2026-11-20-codegen/index.html", // relative to index.json in a local build
      "parent": null, // the id of the parent page, or null for a root page
      "group": "Codegen",
      "sections": [{ "id": "summary", "title": "Summary" }], // each main section[id] with its h2
      "sha256": "…", // of the page file, for the anchors
      "changes": [{ "date": "2026-11-20", "author": "Bo", "change": "First version" }],
    },
  ],
}
```

## Tenants

A tenant is one team (ADR-0001). Each tenant has a slug: the GitHub login of its account, in
lower case. The slug is the URL segment and the room prefix.

- The configured tenant has the id `ember-workbench`. Its slug is `KB_TENANT` (default
  `ember-workbench`), and its index is `KB_INDEX`. Its roles come from the teams of the GitHub
  org `KB_GITHUB_ORG` (ADR-0010), and its pages are public.
- An install of the Lumberyard GitHub App makes an installed tenant, with the id
  `gh-<account id>`. A user has a role in it: `owner`, `editor` or `member`. Its pages are public
  only when the owner leaves them public and each repo of the install is public.
- An install on the account whose slug is `KB_TENANT` goes to the configured tenant. It keeps
  its id and its data, and an uninstall leaves it active. Its index stays `KB_INDEX`: a push to
  one of its repos changes nothing.
- An unknown, suspended or uninstalled tenant answers 404. So does a private tenant to a user
  with no role in it.
- Some names are the first segment of a path of the server or the app: `api`, `assets`, `auth`,
  `comments`, `dovetail`, `notes` and `p`. A login with one of these names gets the slug
  `<login>-team`. `KB_TENANT` cannot be one of these names.

### The index of an installed tenant

The server makes the index of an installed tenant from its repos (PRD FR-4), with the install
token. It reads each repo at the head of its default branch:

1. The commit SHA, then `.skillsaw/config.json` at that commit. The config gives the docs folders
   and the tree folder as Skillsaw does (default `docs/<kind folder>` and `docs`).
2. The tarball of the commit. The server keeps only `<tree folder>/tree.json`, `links.json`,
   `index.html` and each `<docs folder>/<name>/index.html`.
3. The tree of `skillsaw tree`: the groups and the `place` of `tree.json`, the parents from the
   links of the meta cells, and the order. A page with no h1, status or owner is not a page.

The project of a repo has the slug of the repo name in lower case, so a page id is
`<repo name>/<skillsaw key>`. Its `name` is the `title` of `tree.json` (the repo name when the
title is `Knowledge base`). Its `docs` is the tree folder on GitHub. The `url` of a page is its
`published` URL, else a URL under `tracker.pagesUrl`, else the file on GitHub.

The server keeps the project and the pages of each repo in `tenant_repos`, and the HTML of each
page in `pages`. All instances serve the same index: after a read, the instance tells the other
instances on the bus (see "More than one instance"). A repo that the server cannot read shows
with 0 pages and a `problem`:

| Repo                                    | `problem`                                                              |
| --------------------------------------- | ---------------------------------------------------------------------- |
| No `tree.json`                          | `The repo has no Skillsaw knowledge base: there is no docs/tree.json.` |
| A bad `tree.json` or config             | The file and what is wrong, as Skillsaw says it.                       |
| No commit                               | `The repo is empty.`                                                   |
| The install cannot see it (403, 404)    | `Lumberyard cannot read the repo: …`                                   |
| Not read yet (or the first read failed) | `Lumberyard did not read the repo yet.`                                |

When GitHub fails (5xx, network), the last index of the repo stays, and the next push reads it
again. A repo at the same commit as its last read is not read again.

Each read has these steps, so that two instances do not read one tenant at the same time:

1. The server marks the repos to read: `tenant_repos.wanted_at` is the time of the request.
2. The server takes the lease of the tenant (`tenants.index_lease`, 15 minutes). When another
   instance has the lease, the server does not read. The repo stays marked.
3. The server reads each repo. `tenant_repos.indexed_at` is the time at the start of the read.
   So a push during the read keeps the repo marked.
4. The server frees the lease.

At the start, and at each `index` cron job, the catch-up reads each repo that it did not read
yet, and each repo with a `wanted_at` after its `indexed_at`.

A page of an installed tenant comes from the database, with the base
`/api/orgs/<slug>/files/<page id>/`. The files route reads a file of the page folder from GitHub
at the commit of the index, and caches it. `/api/orgs/<slug>/files/<project>/<path>` reads the
folder above the docs folders, when each docs folder has the same one (not the root of the repo).
`links.json` (version 1) stays in `tenant_repos.links`.

| Role              | Pages       | Comments and notes                              | Comment | Write a note, publish |
| ----------------- | ----------- | ----------------------------------------------- | ------- | --------------------- |
| `owner`, `editor` | yes         | yes                                             | yes     | yes                   |
| `member`          | yes         | yes                                             | yes     | no                    |
| none, signed in   | when public | with `KB_PUBLIC_COMMENTS=1` (configured tenant) | no      | no                    |
| nobody            | when public | no                                              | no      | no                    |

## The GitHub App webhook

`POST /api/github/webhook` takes the deliveries of the Lumberyard GitHub App (ADR-0003). The
server checks `X-Hub-Signature-256` with `GITHUB_APP_WEBHOOK_SECRET` and answers 401 when it is
wrong. With no secret, the route answers 503. The server keeps the id of each delivery
(`X-GitHub-Delivery`), so a resend changes nothing and gets `{ "status": "resent" }`. A payload
with missing fields gets 422, and the server forgets its id, so GitHub can send it again.

| Event                       | Action                                          | Change                                                                                                                                                       |
| --------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `installation`              | `created`                                       | Makes the tenant, or takes back an uninstalled one with its data. Sets its repos. The sender is its `owner`. Reads each repo.                                |
| `installation`              | `deleted`                                       | The tenant is `uninstalled`. Its data stays for 30 days, then the purge deletes it.                                                                          |
| `installation`              | `suspend`, `unsuspend`                          | The tenant is `suspended`, or `active` again.                                                                                                                |
| `installation_repositories` | `added`, `removed`                              | Adds or removes repos (by repo id). Reads each added repo. A removed repo goes from the index with its pages.                                                |
| `installation_target`       | `renamed`                                       | The new login is the new slug. The old slug answers 404.                                                                                                     |
| `repository`                | `renamed`, `edited`, `privatized`, `publicized` | Changes the name or the visibility of the repo. A new name is a new project slug: the server reads the repo.                                                 |
| `repository`                | `deleted`, `transferred`                        | Removes the repo.                                                                                                                                            |
| `push`                      |                                                 | A push to the default branch of a repo of an installed tenant: `{ "status": "indexing" }`, and the server reads the repo. Another branch or repo: `ignored`. |
| `ping`                      |                                                 | `{ "status": "pong" }`.                                                                                                                                      |

Each other event gets `{ "status": "ignored" }`.

The flag `lumberyard.installs` (PRD WI-5) lets only the accounts of a list install. Its actor id
is the login of the account in lower case, so `gates.actors` lists the logins. An event of an
account that the flag does not let install makes no tenant, and gets `{ "status": "refused" }`.
An account with a tenant can always install again. So when you turn the flag off, no new account
can install, and the existing tenants stay. With no flag `lumberyard.installs` in `KB_FLAGS`, each
account can install. The app subscribes to the `Push` and
`Repository` events. It has the repository permissions Contents (read) and Metadata (read), and
the organization permission Members (read). The roles need Members: the server reads the
membership of a person in the organization.
GitHub sends the `installation` and `installation_repositories` events with no subscription. The
purge runs at the start and each `KB_PURGE_SECONDS` (default one day). It also deletes the ids of
the deliveries after 30 days.

## Identity and sign-in

- A user signs in with GitHub through the Lumberyard GitHub App (`GITHUB_CLIENT_ID` and
  `GITHUB_CLIENT_SECRET` are the client of the app). The id of a user is
  `gh:<numeric GitHub id>`. A user has `login`, `name` and `avatarUrl`.
- The role of a user in an installed tenant comes from GitHub (`GITHUB_APP_ID`,
  `GITHUB_APP_PRIVATE_KEY`), with the token of the install:
  - `owner`: an admin of the organization, or the person of a personal account.
  - `editor`: push (write, maintain or admin) on a repo of the install.
  - `member`: a member of the organization, or a reader of a private repo of the install. The
    read of a public repo gives no role.
  - The check reads at most 50 repos. The server keeps a role for 10 minutes, then checks it
    again. A user with no role is checked again after 10 minutes. When GitHub fails, the role
    of the table stays.
  - At the sign-in, the server reads the installs that the user can see, so `/api/me` lists
    their tenants at once. A tenant that the user cannot see any more goes from the list.
  - With no GitHub App, the roles come from the memberships table only. The install webhook
    makes the person who installs the app the owner.
- The role of a user in the configured tenant comes from the teams of the GitHub org
  `KB_GITHUB_ORG` (default `Ember-Workbench`), with `githubOrgRoles` of `@benchdog-ts/authz`
  (ADR-0010). The team slugs start with `KB_TEAM_PREFIX` (default `lumberyard-`):
  - `owner`: an owner of the org.
  - `editor`: an active member of the team `<prefix>editors`.
  - `member`: an active member of the team `<prefix>viewers`.
  - A person in two teams gets the higher role. A person in no team (or with a pending
    invitation) gets no role, and can read the public pages only.
  - The server reads the teams with a token of the install of the GitHub App on the org, with
    only the permission Members (read). It keeps a role for 5 minutes at most. So the removal of
    a person from a team ends the access in 5 minutes or less.
  - When GitHub fails (or the token fails), the user gets no role: no write, and no old role.
    The pages stay public.
  - Only a user that signed in with GitHub (`gh:<numeric id>`) is checked. A dev user gets no
    role from GitHub. A dev run (`pnpm dev`) gives fixed roles: `ana` and `bo` are editors, and
    `cy` is a member.
  - With no GitHub App, nobody has a role in the configured tenant.
  - `KB_EDITORS` is removed. The server does not start when it is set.
- With `KB_ROLES_URL` and `KB_ROLES_SECRET`, Benchdog gives the roles of the configured tenant, and
  the teams of the org give none. The server asks the server that hosts Benchdog:
  `GET <KB_ROLES_URL>/service/roles/<login>?app=lumberyard`, with the secret as a bearer token. The
  answer is `{ login, app, roles }`, with the names `lumberyard-owner`, `lumberyard-editor` and
  `lumberyard-member`.
  - A person with two roles gets the higher one. The server keeps a role for 1 minute at most,
    and the server that hosts Benchdog can keep it longer.
  - When the server does not answer, the user gets no role, as for GitHub.
  - Only a user with an id `gh:<numeric id>` is checked.
- Reading the comments needs an editor too, unless `KB_PUBLIC_COMMENTS=1`. The pages and the
  index are public, as on the static site.
- `KB_DEV_LOGIN=1` adds `POST /auth/dev` with `{ "login": "…" }`, for local runs and tests. Never
  set it in production. The id of a dev user is `gh:dev-<login>`.
- An agent reads with a token: `KB_API_TOKENS` is a comma list of `<name>:<sha256 of the token>`.
  `Authorization: Bearer <token>` gives read access to `GET /api/threads` and `GET /api/documents`
  as the user `agent:<name>`. A token never writes and never opens Dovetail.
- The session is a signed, HTTP-only, `SameSite=Lax` cookie (`KB_SECRET`). The Dovetail client
  gets a short-lived token from `GET /api/token`; `authenticate` checks it. That route needs a
  sign-in, so a token cannot get a new token.
- `people.json` (path in `KB_PEOPLE`) maps the owner names of the Skillsaw pages to GitHub
  logins: `{ "Joe Gaudet": "joegaudet" }`. The notifications use it.

### A host app

A host app is a different server that signs people in and shows Lumberyard in its own site. Set
`KB_HOST_ISSUER` to its origin. Its gateway sends each request with a JWT in
`Authorization: Bearer`:

- The algorithm is ES256, with a `kid`. The keys are at `<KB_HOST_ISSUER>/.well-known/jwks.json`.
- `iss` is `KB_HOST_ISSUER`, `aud` is `lumberyard`, and `exp` is 60 seconds or less after `iat`.
- `sub` is `gh:<numeric GitHub id>`. `login` is the GitHub login. `name` and `avatar_url` (https)
  are optional.
- The token has no role. The roles come from the same source as for each other sign-in.

The server saves the person, and sets no cookie. The token decides alone: with a bad one, the
request has no user, also when it has a session cookie. When the connection to the host fails, the
answer is 503. When the key set answers with an error, or after 5 seconds, the token counts as bad.

The live connection does not take the token: the client gets a token from `GET /api/token`, as usual.
`/dovetail/notifications` takes the token of the host too, because the gateway sends it on each
request.

A person who signs in only through a host gives no GitHub token to this server. So their roles in the
installed tenants do not come from GitHub at the sign-in, only from the later checks.

The gateway must check the origin of each request, and then remove the `Cookie`, `Origin` and
`Sec-Fetch-Site` headers. This server refuses a write with the origin of the host.

A file of a page comes with no cookie (see "The page in the frame"). So the gateway must send a
`GET` of `/api/orgs/<slug>/files/~<link>/…` also when it has no session, and then with no token:
this server checks the link. The answer needs `Cross-Origin-Resource-Policy: cross-origin` and no
`X-Frame-Options`, because a page can have a file in a frame. The gateway must keep the `Content-Security-Policy` and the `Access-Control-Allow-Origin` of the answer.

## HTTP routes

The routes of a tenant are under `/api/orgs/<slug>/`. The same routes under `/api/` are the
routes of the configured tenant. The base of a page of a tenant is `/api/orgs/<slug>/files/`.
The index and the pages of an installed tenant come from the database (see "The index of an
installed tenant").

| Route                                                                                          | Answer                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/index`                                                                               | `index.json`.                                                                                                                                                                                                                                                                                                                                        |
| `GET /api/pages/<page id>`                                                                     | The HTML of the page, from its `url`, with a relative `<base href>`, so its files load, also behind a path prefix. It has our script and a sandbox (see "The page in the frame"). Only the hosts of the URLs in the index. A local `url` is read from the disk, in `KB_PAGES_ROOT` (default: the folder of `index.json`). Cached by `sha256`.        |
| `GET /api/files/~<link>/<page id>/<path>`                                                      | A file in the folder of a local page (the `<base href>` of a local page). The signed link opens the files of the project, with no session. Without `~<link>/`, the reader needs the right to read the pages.                                                                                                                                         |
| `GET /api/me`                                                                                  | `{ data: user, meta: { editor, tenants, install } }`, or 401. `install` is the link that installs the GitHub App on an account (`GITHUB_APP_SLUG`), or null. `editor` is for the configured tenant. `tenants` is a list of `{ org, name, role, kind, publicComments }`: the configured tenant, then each installed tenant where the user has a role. |
| `GET /api/token`                                                                               | `{ token, expiresAt }` for the Dovetail client, or 401.                                                                                                                                                                                                                                                                                              |
| `GET /api/threads?page=<page id>&state=open`                                                   | JSON:API: `comment-thread` records, with their `comment` records and users in `included`. `page` and `state` are optional. Agents use this route too.                                                                                                                                                                                                |
| `GET /api/documents`                                                                           | JSON:API: the `document` records.                                                                                                                                                                                                                                                                                                                    |
| `GET /api/documents/<id>`                                                                      | JSON:API: one `document`. It also reads the state of an open pull request.                                                                                                                                                                                                                                                                           |
| `POST /api/documents/<id>/publish`                                                             | Starts the publish of a note. 202 with the `document`.                                                                                                                                                                                                                                                                                               |
| `GET /api/flags`                                                                               | `{ "kb.comments": true, "kb.editing": false }` for the current user (Benchdog). `lumberyard.files` is `KB_DRIVE`: no flag set changes it.                                                                                                                                                                                                            |
| `GET /api/livery`                                                                              | JSON:API: the `livery` of the team (team, repo or default), for each reader of the pages.                                                                                                                                                                                                                                                            |
| `PUT /api/livery`, `DELETE /api/livery`                                                        | Owners only (else 403): save the team livery (422 for a bad field or a low contrast), or delete it.                                                                                                                                                                                                                                                  |
| `PUT /api/livery/logo`, `DELETE /api/livery/logo`                                              | Owners only: the body is a PNG or an SVG of 256 KB or less (413, 415, 422 for an unsafe SVG).                                                                                                                                                                                                                                                        |
| `GET /api/livery/logo/<sha256>`                                                                | The team logo, or the checked logo of a repo livery, with a strict CSP and `nosniff`. Each reader.                                                                                                                                                                                                                                                   |
| `/api/drive/…`                                                                                 | The files of the tenant. Only with `KB_DRIVE=1`. See "The drive".                                                                                                                                                                                                                                                                                    |
| `GET /`, `GET /p/<page id>`, `GET /comments`, `GET /notes…`                                    | 302 to the same path under `/<KB_TENANT>`: the links of the app from before the tenants. So `p`, `comments` and `notes` are not slugs (see "Tenants").                                                                                                                                                                                               |
| `GET /api/cron/<job>`                                                                          | The timed work, for Vercel Cron (ADR-0007). Only with `CRON_SECRET`, and only with the header `Authorization: Bearer <CRON_SECRET>` (else 401). The jobs are `pulls`, `index` and `purge` (see "More than one instance"). Another job gets 404. The answer is `{ "status": "done" }` when the work of the job is done.                               |
| `POST /api/load/seed`, `POST /api/load/remove`                                                 | The seed of the test tenants of the load test (`load.ts`). Only with `KB_LOAD_SECRET`, and only with the header `Authorization: Bearer <KB_LOAD_SECRET>` (else 401). The body is `{ prefix, tenants, people, logins }` or `{ prefix }`. See "The load test" in `server/README.md`.                                                                   |
| `POST /api/github/webhook`                                                                     | The webhook of the Lumberyard GitHub App. See "The GitHub App webhook".                                                                                                                                                                                                                                                                              |
| `GET /auth/github`, `GET /auth/github/callback`, `POST /auth/logout`, `POST /auth/dev`         | Sign-in.                                                                                                                                                                                                                                                                                                                                             |
| `/dovetail/ws`, `/dovetail/sse`, `/dovetail/notifications`, `/dovetail/notifications/read-all` | `dovetailRoutes` of `@dovetail-ts/server`.                                                                                                                                                                                                                                                                                                           |
| everything else                                                                                | The built app (`app/dist`), with `index.html` for each app route.                                                                                                                                                                                                                                                                                    |

## The drive

The drive keeps the files of a tenant: the Inlay documents that its people edit together, with
folders, versions and a trash (ADR-0011). Lumberyard is the one place that keeps them. Inlay gives
the screens and the kinds of the documents. The drive is off without `KB_DRIVE=1`: each route
answers 404, and each `file:` room is refused.

The routes are the routes of `createDriveHandler` of `@inlay-ts/storage/http`, under
`/api/orgs/<slug>/drive/` and `/api/drive/`. `createDriveClient` of that package calls them.

| Route                                                          | Work                                                          |
| -------------------------------------------------------------- | ------------------------------------------------------------- |
| `GET /entries`, `?folder=<id>`, `?view=unfiled`, `?view=trash` | `{ entries }`: a folder (the root without one), or a view     |
| `POST /documents`                                              | `{ name, type, folder }`: a new document, with an open room   |
| `POST /folders`                                                | `{ name, parent }`: a new folder                              |
| `PATCH /entries/<id>`                                          | `{ name }` or `{ parent }`: a new name, or a move of a folder |
| `DELETE /entries/<id>`, `POST /entries/<id>/restore`           | Into the trash, and out of it                                 |
| `PUT`, `DELETE /entries/<id>/folders/<folder>`                 | A document into a folder, and out of it                       |
| `GET /entries/<id>/folders`                                    | The folders of a document                                     |
| `GET /entries/<id>/versions`, `POST /entries/<id>/versions`    | The times of the versions. `POST` saves the state now as one  |
| `GET /entries/<id>/content?at=<ms>`                            | The bytes of a version (a Yjs update), always as a download   |
| `DELETE /trash/<id>`                                           | Deletes an entry of the trash, with its live state. No undo   |

An error is `{ error: { code, message } }`. The refusals of the tenant are JSON:API errors, as on
each other route.

- **Who.** Each person with a role in the tenant reads the drive. An owner or an editor changes it.
  Nobody else gets in: not a user with public comments, not a reader of a public page, and not an
  API token of an agent.
- **The current state** of a document is in the room `file:<id>`. A version is a copy that the
  server makes of that state. A client cannot send the bytes of a version. A document keeps 20
  versions.
- **The trash closes the room.** Nobody joins the room of a document in the trash or writes in it.
  A restore opens it again.
- **The data** is in the tables `inlay_storage_entries`, `inlay_storage_members` and
  `inlay_storage_blobs` of the database of the tenant, and the live state is in `doc_updates`. So
  it moves with a team database (ADR-0008), and it goes with the tenant.
- **All or nothing.** A new document, a new version and a delete from the trash are each one
  transaction, with a lock on the entry. So a delete that fails changes nothing, and a save at the
  same time as a delete does not bring the document back.

A page of the index can run scripts, and it cannot read the drive: it has an origin of its own (see
"The page in the frame").

## The page in the frame

A page has scripts of its author, so it must not act as its reader. The answer of
`/api/pages/<page id>` has the policy `sandbox allow-scripts allow-downloads allow-popups
allow-popups-to-escape-sandbox`, and the frame of the app has the same `sandbox`. So the page has an
origin of its own, in the frame and also alone in a tab. It has no cookie, no `localStorage`, no
forms, no `alert`, and no access to the app. Never add `allow-same-origin`.

- **Its files:** a request of the page has no cookie. The `<base href>` of the page has a signed
  link in its path (`files/~<link>/…`). The link opens the files of one project of one team, for 12
  to 24 hours. A person who loses the role can open these files until then.
- **Its messages with the app:** the runtime of Skillsaw uses `skillsawKb: 1`. Our script
  (`app/frame/page-script.ts`) uses `lumberyard`. The server puts it in the head of each page. It
  sends the selection, the clicks on a highlight and the shortcuts, and it gets the highlights and
  the colours (`app/app/lib/frame-messages.ts`). It also keeps a link to a `#part` in the page, because
  such a link is relative to the `<base>`.
- **Trust:** each script of the page can read and send these messages. So the app checks each one,
  and it sends only the ids and the quotes of the threads, and no comment and no person.

After a change of our script, run `pnpm page-script`. It writes `server/src/page-script.ts`.

## Dovetail rooms

A room of a tenant starts with its slug: `<slug>/page:<page id>`, `<slug>/doc:<id>`,
`<slug>/file:<id>`, `<slug>/kb`.
The `user:` room has no slug, because the inbox of a user spans tenants. The tables below name
the rooms with no slug.

| Room                | Store feed                                                | Presence            | Doc                               |
| ------------------- | --------------------------------------------------------- | ------------------- | --------------------------------- |
| `page:<page id>`    | `comment-thread`, `comment`, `user` of the page           | readers of the page | none                              |
| `doc:<document id>` | the `document`, `comment-event`                           | editors of the note | `body`: the Tiptap document (Yjs) |
| `file:<entry id>`   | none                                                      | readers of the file | `body`: the Inlay document (Yjs)  |
| `kb`                | each `document` and each `comment-thread` (for the lists) | none                | none                              |
| `user:<user id>`    | notifications (Dovetail)                                  | none                | none                              |

`authorize(user, room, action)` uses the role of the user in the tenant of the room. An owner
or an editor can `join` and `write` each room. A member can `join` each room, and `write` in a
`page:` room. With `KB_PUBLIC_COMMENTS=1`, each signed-in user can `join` a `page:` room and
`kb` of the configured tenant. A user joins only their own `user:` room. A room with no tenant is
refused. A `file:` room also needs `KB_DRIVE=1` and a document that is not in the trash.

## Records

A write is a Dovetail `write` of a `StoreOp`: `{ op: 'upsert', document: { data } }` or
`{ op: 'delete', ref: { type, id } }`. The client makes the ids (UUID v4). `handleWrite` is the
authority: it sets the author and the times, checks the rules, saves, and gives back the saved
record. The server also feeds the record to `kb` when the table says so.

### `comment-thread` (rooms `page:<page id>` and `kb`)

| Attribute                 | Type                                 | Rule                                                                                                                                                                                                     |
| ------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `page`                    | page id                              | Must be the page of the room. Fixed after create.                                                                                                                                                        |
| `anchor`                  | `Anchor`                             | Fixed after create.                                                                                                                                                                                      |
| `state`                   | `'open' \| 'resolved' \| 'outdated'` | An editor can resolve and reopen. The server sets `outdated` when the text of an open thread is gone, and `open` again when the text comes back. To reopen a thread whose text is gone gives `outdated`. |
| `anchorLost`              | boolean                              | Set by the server: the text of the anchor is not in the page.                                                                                                                                            |
| `createdAt`, `resolvedAt` | ISO time                             | Set by the server.                                                                                                                                                                                       |

Relationships: `author` (`user`, set by the server), `resolvedBy` (`user`, set by the server).

`Anchor`: `{ section: string | null, exact: string, prefix: string, suffix: string, pageHash: string }`.
`section` is the id of the `main section[id]` of the selection, or null for the whole page.
`exact` is the selected text (at most 1000 characters); `prefix` and `suffix` are the 32
characters before and after it, in the text of the section.

The text of a section is its `textContent` with each run of whitespace changed to one space, and
trimmed. The text of the whole page is the same for `main`. The client and the server use this
same rule, so an anchor that the client makes is found again by the server. To find an anchor,
look for `prefix + exact + suffix` first, then for `exact` alone; when `exact` occurs more than
once, take the occurrence whose prefix and suffix match the most characters.

Use the HTML that `/api/pages` sends, not the live page: the Skillsaw runtime and Mermaid change
the live page. The client parses the HTML with `DOMParser`, finds the selected text in the
section text of that HTML, and takes `prefix` and `suffix` from it. When the selected text is not
in that HTML (for example the label of a diagram), the client makes no anchor. `pageHash` is the `sha256` of the
page in the index when the thread was made. When the hash of a page changes and `exact` is not in
its section any more, the thread state is `outdated`. It stays on its section.

A thread with no comment is not shown. The client writes the thread, then its first comment.

### `comment` (room `page:<page id>`)

| Attribute               | Type                              | Rule                                                                                        |
| ----------------------- | --------------------------------- | ------------------------------------------------------------------------------------------- |
| `body`                  | plain text, 1 to 10000 characters | Only the author can change it.                                                              |
| `createdAt`, `editedAt` | ISO time                          | Set by the server. `editedAt` is null until an edit.                                        |
| `deleted`               | boolean                           | Only the author can delete. A delete keeps the record, with `body: ''` and `deleted: true`. |

Relationships: `thread` (`comment-thread`), `author` (`user`, set by the server).

### `user` (fed with each record that names it)

`login`, `name`, `avatarUrl`.

### `document` (rooms `doc:<id>` and `kb`)

| Attribute                | Type                                                                                        | Rule                                 |
| ------------------------ | ------------------------------------------------------------------------------------------- | ------------------------------------ |
| `title`                  | string, 1 to 200 characters                                                                 |                                      |
| `kind`                   | `'note'`                                                                                    |                                      |
| `project`                | project slug, or `'workbench'`                                                              | Where the note goes.                 |
| `group`                  | string                                                                                      | The group of the tree, or `''`.      |
| `parent`                 | page id, or null                                                                            | The page above the note in the tree. |
| `status`                 | `'draft' \| 'in-review' \| 'current' \| 'superseded'`                                       |                                      |
| `createdAt`, `updatedAt` | ISO time                                                                                    | Set by the server.                   |
| `publish`                | `{ state: 'none' \| 'pending' \| 'open' \| 'merged' \| 'failed', prUrl, key, hash, error }` | Set by the server only.              |

Relationships: `owner` (`user`). The body of the note is the Yjs document `body` of the room
`doc:<id>`, not an attribute.

### `comment-event` (room `doc:<id>`)

A comment on a note is a Dovetail thread inside the Yjs document (`features.threads`). The
server cannot read the Yjs document, so the client also writes a `comment-event`
(`{ document, threadId, commentId, kind: 'commented' | 'replied' | 'resolved' }`). The server
uses it only to send notifications.

## App routes

Each route of the app starts with the slug of a team. One load of the app shows one team: a
change of team loads the app again. The app calls the routes of the team under
`/api/orgs/<slug>/`, and its rooms start with the slug.

| Route                                                      | View                                                                                                |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `/`                                                        | Goes to `/<KB_TENANT>`.                                                                             |
| `/<slug>`                                                  | The pages of the team: the tree and the search. When the index answers 404, it says "No such team". |
| `/<slug>/p/<page id>`                                      | A page in the frame, with its comment margin.                                                       |
| `/<slug>/comments`                                         | The threads of each page of the team.                                                               |
| `/<slug>/notes`, `/<slug>/notes/new`, `/<slug>/notes/<id>` | The notes of the team.                                                                              |

The team menu of the bar lists the `tenants` of `/api/me`, with the role in each, and "Add a
team" (the `install` link). The app shows only what the role of the user can do (see the table
in "Tenants"):

- No role: the pages. The margin says that only the people of the team read the comments.
  With `publicComments`, a signed-in user reads the comments too.
- `member`: the comments and the notes. A member writes comments on the pages. A member does
  not make, change or publish a note: the text of a note takes no input.
- `owner`, `editor`: each view and each write.

## Notifications

`server.notify(userId, { verb, actor, target, attributes })`, in the `user:` room. The app shows
them with `<Dovetail::InboxButton>`, `<Dovetail::Inbox>` and `<Dovetail::ToastBridge>`.

Each notification has these attributes: `actorName` (the name of the actor, or the login when
the name is empty) and `actorLogin`. The app uses them when it has no `user` record for the actor.
A notification about a page also has `page` and `title` (the page title), and the comment ones
have `excerpt` (at most 140 characters). A notification about a note has `title` (the note
title) and `threadId`.

| Event                     | Verb        | To                                               | Target           |
| ------------------------- | ----------- | ------------------------------------------------ | ---------------- |
| New thread on a page      | `commented` | the page owner (through `people.json`)           | `comment-thread` |
| Reply                     | `replied`   | the author of each earlier comment of the thread | `comment-thread` |
| Resolve                   | `resolved`  | the author of the thread                         | `comment-thread` |
| `comment-event` on a note | its `kind`  | the note owner and the earlier authors           | `document`       |

Nobody gets a notification about their own action. Each notification also has `org` (the slug
of the tenant) and `tenant` (its id). The link of a notification in the app starts with its
`org`.

## Storage

`DATABASE_URL` set: Postgres through `pg`. Not set: PGlite, in memory, or in `KB_DATA_DIR`. The
tables hold the users, threads, comments, documents and notifications, the files of the drive, and
the Yjs updates of the notes and the files.

Each table of tenant data has `tenant_id` and the row-level security policy `tenant_isolation`
(ADR-0001). The server runs each query of a tenant as the role `lumberyard_app`, in a
transaction that sets `app.tenant_id` (`tenantDb` in `db.ts`). The users, the tenants list and the
install webhook use the owner role, which skips the policies. The ids of the records are unique
in all tenants: a write with the id of a record of another tenant gets 409. The server gives Dovetail its own `DocPersistence` and `NotificationStore` on these
tables. The memory stores of Dovetail are for tests only.

## More than one instance

ADR-0007. Many instances of the server can run on one database: for example the instances of a
Vercel Function. With `KB_BUS=1`, the instances share a bus. The bus is Postgres LISTEN/NOTIFY on
the channel `lumberyard` (`bus.ts`).

- The LISTEN needs a direct connection: `KB_DATABASE_LISTEN_URL`, else `DATABASE_URL_UNPOOLED`,
  else `DATABASE_URL`. A pooled URL in transaction mode cannot LISTEN.
- A message of more than 7000 bytes goes into the table `bus_messages`, and the NOTIFY has
  `#<id>`. The `purge` job deletes those rows after one hour.
- A NOTIFY with no listener is lost. The bus carries only live changes. The data is always in
  the tables.
- Each instance has a random id. An instance does not use its own notes.

| Note                              | Sent when                               | The other instances                                                              |
| --------------------------------- | --------------------------------------- | -------------------------------------------------------------------------------- |
| `{ from, kind: "index", tenant }` | The instance read the repos of a tenant | Load the index of the tenant again, and check the anchors.                       |
| `{ from, kind: "reload" }`        | The `index` cron job                    | Load the configured index, `people.json` and the flags again, and check anchors. |

Each start of an instance loads the configured index. When the load fails (for example, the
site is down), the instance starts all the same. The index, page and file routes of the
configured tenant answer 503 until the index loads. A request tries the load again at most each
30 seconds, and each reload tries again. The other tenants and the sign-in work.

A function stops when it gives its answer. So the server gives the work after an answer to
`waitUntil` of Vercel: the reads of a webhook, the publish of a note, and the notes of the bus.

The cron jobs do the work of the timers. On Vercel, set the timers to `0`.

| Job     | Schedule (`vercel-build.mjs`) | Work                                                                                                                           |
| ------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `pulls` | each 5 minutes                | Checks the open pull requests of the notes.                                                                                    |
| `index` | each 5 minutes                | Loads the configured index again, tells the other instances, and reads each repo that the catch-up finds. Waits for the reads. |
| `purge` | each day at 03:17             | Deletes the tenants that are uninstalled for 30 days, the old deliveries, and the large messages of the bus.                   |

The `pulls` job checks the tenants that the instance has loaded. Only the configured tenant
publishes today, and each instance loads it at the start.

The Dovetail server sends the changes of its rooms on the bus too (Dovetail 1.1, its ADR 0027):
the feed, the doc updates and the presence. Thus two people in one room on two instances see the
live changes of each other. A client that connects again to another instance gets `reset: true`
at its join, and loads its rooms again.

## Publish a note

`POST /api/documents/<id>/publish`:

1. Load the Yjs updates of `doc:<id>`, make the Tiptap JSON, and make HTML with the
   extensions of the editor (StarterKit).
2. Fill the Skillsaw `note` page: the `h1`, `dd[data-meta=status]` with a `span.tag`,
   `dd[data-meta=owner]`, `dd[data-meta=date]`, a `p.lead`, the body as `section`s with ids, a
   `#changelog`, and `<meta name="note:source" content="kb:doc:<id>">`.
3. Write `docs/notes/<yyyy-mm-dd>-<slug>/index.html` on a new branch of the repo of the project,
   and open a pull request (GitHub REST). The publish state is `open`, then `merged` or `failed`.
   For the project `workbench`, the repo is `KB_WORKBENCH_REPO` and `KB_WORKBENCH_DIR` goes
   before `docs/`. The token:
   - `GITHUB_TOKEN`, when it is set.
   - Else a token of the GitHub App for the install that has the repo, for that one repo, with
     only Contents (write) and Pull requests (write). Only the repos of `KB_GITHUB_ORG` and of the
     owner of `KB_WORKBENCH_REPO` can get this token. A publish to another repo fails. The app
     must have these permissions; else the publish fails with the error of GitHub.
   - With no `GITHUB_TOKEN` and no GitHub App, a publish answers 503. A dev run never uses the
     app for a publish.
4. The server never writes over a change in git. When a pull request of the note is open, a new
   publish writes to its branch, and stops with `failed` when the file on that branch is not the
   last file that it wrote. Else, it compares the file on the base branch with the `hash` of the
   last merged publish, and stops with `failed` when they differ.

Until Skillsaw has the `note` kind on npm, `skillsaw tree` does not find `docs/notes/`. The pull
request says so.
