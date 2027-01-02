# Contributing to Lumberyard

## The gate

Run all of these before you push. CI runs the same checks.

```bash
pnpm install
pnpm format:check
pnpm build
pnpm typecheck       # the server and the app
pnpm lint            # ESLint: the server, the app, the guide, the engine and the scripts
pnpm test            # node:test: the release kit is current, and the server tests
pnpm test:ember      # the app tests, in headless Chrome
```

The smoke test is not in CI. Run it for a change of the rooms, the sign-in or the live views:
`pnpm build:app`, then `pnpm dev`, then `node e2e/smoke.cjs` (it needs Playwright and Chromium).
To run it on a deploy, see "The load test" in `server/README.md`.

The demo test is not in CI either. Run it for a change of the demo (`app/demo`, `app/fake`) or of
the demo section of the landing page: `pnpm site:gate`, then `node e2e/demo-two-frames.cjs`. It
serves `docs/site` at `/lumberyard/`, and checks that a comment of Ana shows in the frame of Ben.

## Release

The [release kit](https://github.com/ember-workbench/release-kit) manages releases through `.github/workflows/release.yml`.
Each push to `main` starts Changesets and CI in parallel.
Changesets opens a draft version PR when changesets are pending. Updates preserve its draft or ready state.

1. Add a changeset with `pnpm changeset` for each change to a published package.
2. Review the proposed versions and changelogs in the version PR.
3. Select **Ready for review** to run product tests. All draft PRs skip these tests.
4. Merge the version PR after the checks pass.

After CI passes on the merge commit, the release App verifies the version changes and creates the tag.
The tag starts automatic publication. You can ignore the generic Changesets suggestion to publish manually.
The npm job uses trusted publishing with provenance and skips published versions.
The optional `NPM_TOKEN` supports packages without trusted publishing.

For the local tools, install dependencies in an adjacent `release-kit` checkout with `npm ci`.

### A new package

npm cannot set trust on a name that does not exist. For each new `@lumberyard-ts/*` name, run
on your laptop (npm 11.15.0 or later, your npm login and 2FA):

```bash
node ../release-kit/tools/claim.mjs @lumberyard-ts/<name>         # dry run
node ../release-kit/tools/claim.mjs @lumberyard-ts/<name> --yes   # claim the name, set trust
```

The trusted publisher is the repository `ember-workbench/lumberyard` and the workflow `release.yml`.
To add PyPI or RubyGems.org, add the build and upload jobs to `.github/workflows/release.yml`, and add a pending
trusted publisher on the registry with the same repository and workflow.
