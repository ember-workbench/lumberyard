# Tenants

A tenant is one team: a GitHub organization or a GitHub account. The tenants share one database,
and row-level security keeps the data of each tenant apart (ADR-0001). An owner can link a team
database instead, and choose what keeps the pages and the notes. See
[Storage modes](storage-modes.md).

Each tenant has a slug: the GitHub login of its account, in lower case. The slug is the first
segment of each app route (`/<slug>/p/<page id>`), and the prefix of each Dovetail room of the
tenant (`<slug>/page:<page id>`).

## Two kinds of tenant

- **The configured tenant.** Its id is `ember-workbench`, and its slug is `KB_TENANT` (default
  `ember-workbench`). Its index is the file or URL in `KB_INDEX`. Its roles come from the teams
  of the GitHub org `KB_GITHUB_ORG`, or from Benchdog with `KB_ROLES_URL`. Its pages are public. See
  [Config and secrets](../deploy/config.md#roles-from-github-teams).
- **An installed tenant.** An install of the Lumberyard GitHub App makes it, with the id
  `gh-<account id>`. The server makes its index from the repos of the install.

An unknown, suspended or uninstalled tenant answers 404. A private tenant also answers 404 to a
user with no role in it.

## Installs

The Lumberyard GitHub App sends its install events to `POST /api/github/webhook`:

- `installation` `created` makes the tenant, and the sender is its `owner`. The server reads each
  repo.
- `installation` `deleted` marks the tenant `uninstalled`. Its data stays for 30 days. Then the
  purge deletes it.
- A `push` to the default branch of a repo of the install makes the server read the repo again.

The server reads a repo at the head of its default branch. It reads `.skillsaw/config.json`, then
the `tree.json` and the page files of the Skillsaw knowledge base. A repo that the server cannot
read shows with 0 pages and a `problem`, for example
`The repo has no Skillsaw knowledge base: there is no docs/tree.json.`

## Roles

The role of a user in an installed tenant comes from GitHub, with the token of the install:

| Role     | Who                                                                |
| -------- | ------------------------------------------------------------------ |
| `owner`  | An admin of the organization, or the person of a personal account. |
| `editor` | A person with push access to a repo of the install.                |
| `member` | A member of the organization, or a reader of a private repo of it. |

| Role              | Pages       | Comments and notes                              | Comment | Write a note, publish |
| ----------------- | ----------- | ----------------------------------------------- | ------- | --------------------- |
| `owner`, `editor` | yes         | yes                                             | yes     | yes                   |
| `member`          | yes         | yes                                             | yes     | no                    |
| none, signed in   | when public | with `KB_PUBLIC_COMMENTS=1` (configured tenant) | no      | no                    |
| nobody            | when public | no                                              | no      | no                    |

With `KB_DRIVE=1`, a tenant also has files. Each person with a role reads them, and an owner or an
editor changes them. Nobody else gets in, also with public comments.

The server keeps a role for 10 minutes, then checks it again. The team menu of the app lists the
tenants of the user, with the role in each, and the link **Add a team**.

An `owner` also opens **Storage** in the team menu, and changes the storage of the tenant.
