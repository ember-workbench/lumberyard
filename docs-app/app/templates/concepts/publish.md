# Publish a note

**Publish** sends a note to git as a pull request. The state of the publish goes
`none` → `pending` → `open` → `merged`, or to `failed`. After a failure, **Retry** publishes
again.

## The steps

`POST /api/documents/<id>/publish` starts a publish. The server does these steps:

1. It loads the Yjs updates of the room `doc:<id>`, and makes HTML with the extensions of the
   editor.
2. It fills a Skillsaw `note` page: the title, the status, the owner, the date, the body as
   sections, and a changelog.
3. It writes `docs/notes/<yyyy-mm-dd>-<slug>/index.html` on a new branch of the repo of the
   project, and opens a pull request.

For the project `workbench`, the repo is `KB_WORKBENCH_REPO`, and `KB_WORKBENCH_DIR` goes before
`docs/`. While the pull request is open, the next publish writes to the same branch. After the
merge, the next publish opens a new pull request.

## Git wins

The server never writes over a change in git. A publish stops with the state `failed` in these
cases:

- The file on the base branch is not the file of the last merged publish.
- The file is on the base branch already at the first publish.
- The file on the branch of the open pull request changed after the last publish.

To continue, copy the change into the note, or remove the change in git. Then publish again.

## What a publish needs

The server writes with `GITHUB_TOKEN`. Without it, the server writes with a token of the GitHub
App, for one repo of the org or of the owner of the Workbench repo. With no token and no app, a
publish answers 503. See [GitHub App](../deploy/github-app.md).
