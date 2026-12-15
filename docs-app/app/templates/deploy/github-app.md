# GitHub App

Lumberyard has its own GitHub App (ADR-0003). The app signs in the users, gives the roles of the
installed tenants and of the configured tenant, and sends the install and push events to the
webhook.

For your own deploy (see [Docker](docker.md)), make a GitHub App of your own with these steps. Use
the URL of your deploy as `KB_PUBLIC_URL`.

## Make the app

1. Make a GitHub App. The app of the Ember Workbench deploy is named Lumberyard.
2. Give it the repository permissions Contents (read) and Metadata (read).
3. Give it the organization permission Members (read). The roles need it.
4. Install it on the org `KB_GITHUB_ORG`. The roles of the configured tenant come from the teams
   of that org. See [Config and secrets](config.md#roles-from-github-teams).
5. Subscribe it to the `Push` and `Repository` events.
6. Set its callback URL to `<KB_PUBLIC_URL>/auth/github/callback`.
7. Set its webhook URL to `<KB_PUBLIC_URL>/api/github/webhook`, with a webhook secret.

GitHub sends the `installation` and `installation_repositories` events with no subscription.

## Set the variables

| Variable                    | Value                                                    |
| --------------------------- | -------------------------------------------------------- |
| `GITHUB_CLIENT_ID`          | The client id of the app, for the sign-in.               |
| `GITHUB_CLIENT_SECRET`      | The client secret of the app.                            |
| `GITHUB_APP_ID`             | The id of the app.                                       |
| `GITHUB_APP_PRIVATE_KEY`    | The PEM key of the app. `\n` in one line is a new line.  |
| `GITHUB_APP_SLUG`           | The name of the app in its URL, for the install link.    |
| `GITHUB_APP_WEBHOOK_SECRET` | The webhook secret. Without it, the webhook answers 503. |

## The publish token

A publish of a note writes with `GITHUB_TOKEN` when it is set. Make a fine-grained token with
these permissions on the repo of each project and on the Workbench repo:

- Contents (read and write).
- Pull requests (read and write).

With no `GITHUB_TOKEN`, a publish uses a token of the app. The token is for one repo, with only
Contents (write) and Pull requests (write). Only the repos of `KB_GITHUB_ORG` and of the owner of
`KB_WORKBENCH_REPO` get it. For this, give the app these two repository permissions, and install
it on each repo that a publish writes to.

Caution: a permission of a GitHub App is for each install. When you give the app write
permissions, each team that installs the app gives Lumberyard write access to its repos. If you
do not want this, keep the app read-only and set `GITHUB_TOKEN`.

## The webhook

The server checks `X-Hub-Signature-256`, and answers 401 when it is wrong. It keeps the id of
each delivery, so a resend changes nothing. A push to the default branch of a repo of an
installed tenant gets `{ "status": "indexing" }`, and the server reads the repo again.
