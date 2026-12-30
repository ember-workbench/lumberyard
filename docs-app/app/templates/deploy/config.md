# Config and secrets

The server reads its config from environment variables. These are the variables of a
production deploy. `server/README.md` lists each variable.

## Required

| Variable        | Value                                                                                                          |
| --------------- | -------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`      | `production`.                                                                                                  |
| `DATABASE_URL`  | The Postgres URL. The server makes and updates its tables at the start. Without it, the server does not start. |
| `KB_PUBLIC_URL` | The public origin of the app. The GitHub callback and the origin check use it.                                 |
| `KB_SECRET`     | The key of the session cookie and the Dovetail tokens. At least 32 characters.                                 |
| `KB_INDEX`      | The path or the URL of `index.json`.                                                                           |

Make `KB_SECRET` with `openssl rand -base64 48`. If you change it, all users must sign in again.

Do not set `KB_EDITORS`. The server does not start with it. The roles of the configured tenant
come from the teams of a GitHub org. See [Roles from GitHub teams](#roles-from-github-teams).

## Optional

| Variable                          | Value                                                                                                                                                                                                 |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `KB_PEOPLE`                       | The path of `people.json`, for the notifications of the page owners.                                                                                                                                  |
| `KB_PUBLIC_COMMENTS`              | `1`: each signed-in user can read the comments and the notes.                                                                                                                                         |
| `KB_DRIVE`                        | `1`: each tenant has files: Inlay documents with folders, versions and a trash. Off by default. A page of the index can run scripts on the origin of the app, so do not set it yet for private files. |
| `KB_API_TOKENS`                   | The read-only tokens of the agents. See [API tokens](../agents/api-tokens.md).                                                                                                                        |
| `KB_FLAGS`                        | A Benchdog flag set. See [Feature flags](../concepts/feature-flags.md).                                                                                                                               |
| `KB_BUS`                          | `1`: the instances share a bus. `vercel.ts` sets it.                                                                                                                                                  |
| `CRON_SECRET`                     | The bearer token of the cron routes. Vercel sets it and sends it.                                                                                                                                     |
| `KB_GITHUB_ORG`                   | The GitHub org whose teams give the roles of the configured tenant. Default `Ember-Workbench`.                                                                                                        |
| `KB_TEAM_PREFIX`                  | The start of the team slugs of Lumberyard in that org. Default `lumberyard-`.                                                                                                                         |
| `KB_ROLES_URL`, `KB_ROLES_SECRET` | The server that hosts Benchdog, and the secret of Lumberyard there. Benchdog then gives the roles in place of the teams.                                                                              |
| `KB_HOST_ISSUER`                  | The origin of a host app that signs people in.                                                                                                                                                        |
| `KB_WORKBENCH_REPO`               | The repo of the notes of the project `workbench`.                                                                                                                                                     |
| `KB_RECORD`                       | `postgres` or `claude`: the record setting of each tenant of your own deploy. See [Storage modes](../concepts/storage-modes.md).                                                                      |
| `KB_DATABASE_KEY`                 | At least 32 characters: the key that seals the URL of each team database. Without it, an owner cannot link one.                                                                                       |

The variables of the GitHub App are on the [GitHub App](github-app.md) page.

## Benchdog Observe

The server can send its traces and its errors to an OTel Collector of Benchdog Observe. Without
`KB_OTLP_ENDPOINT`, the server sends nothing.

| Variable              | Value                                                                                                             |
| --------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `KB_OTLP_ENDPOINT`    | The OTLP/HTTP URL of the Collector, for example `http://collector.railway.internal:4318`. No value: no telemetry. |
| `KB_OTLP_ENVIRONMENT` | The Benchdog environment of each record. Default `production`.                                                    |
| `KB_RELEASE`          | The release of each record. Default: the git sha of the build (`RAILWAY_GIT_COMMIT_SHA`), else the version.       |

The app sends its page views, web vitals and errors from the browser. A production build sends
them to `https://otel.ember-workbench.dev`, but only from `https://lumberyard.ember-workbench.dev`.
On another origin, it sends nothing. To change the URL, set `KB_RUM_ENDPOINT` when you build
the app. To stop it, build with `KB_RUM_ENDPOINT=` (empty). The app keeps no id of the reader and
shows no consent banner.

The spans and the log lines do not have a token, a cookie, a query string or the text of a note or
a comment.

## Roles from GitHub teams

The roles of the configured tenant come from the teams of the org `KB_GITHUB_ORG`:

| Who                                       | Role     |
| ----------------------------------------- | -------- |
| An owner of the org                       | `owner`  |
| A member of the team `lumberyard-editors` | `editor` |
| A member of the team `lumberyard-viewers` | `member` |
| A person in no team                       | no role  |

A person in two teams gets the higher role. A person with no role can read the public pages
only.

To give access, add the person to a team of the org. The person must accept the invitation. To
remove access, remove the person from the team. The change starts in 5 minutes or less.

The server reads the teams with a token of the install of the GitHub App on the org. Install the
app on the org, with the organization permission Members (read). When GitHub does not answer,
nobody can write in the configured tenant, and the pages stay public.

## Never in production

- `KB_DEV_LOGIN=1` adds `POST /auth/dev`. The server does not start with it when
  `NODE_ENV=production`.
- `KB_LOAD_SECRET` adds the seed routes of the load test. Remove it after the test.

## Secrets

Keep these values secret: `KB_SECRET`, `DATABASE_URL`, `GITHUB_CLIENT_SECRET`,
`GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_WEBHOOK_SECRET`, `GITHUB_TOKEN`, `CRON_SECRET`,
`KB_DATABASE_KEY` and `KB_LOAD_SECRET`. The server keeps only the sha256 of each API token.
