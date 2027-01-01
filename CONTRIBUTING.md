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

`release.yml` comes from the Ember Workbench release kit. Do not edit it. Change
`release-kit.json`, then run `node scripts/release-kit/release-kit.mjs`.

1. Add a changeset to each PR that changes a package: `pnpm changeset`.
2. A push to `main` opens or updates the "chore: version packages" PR. Merge it to bump the
   versions.
3. Push a tag of the new version. `release.yml` publishes each version that npm does not have,
   through OIDC, and makes the GitHub release:

   ```bash
   git tag -a v1.2.3 -m v1.2.3 && git push origin v1.2.3
   ```

### A new package

npm cannot set trust on a name that does not exist. For each new `@lumberyard-ts/*` name, run
on your laptop (npm 11.15.0 or later, your npm login and 2FA):

```bash
node scripts/release-kit/claim.mjs @lumberyard-ts/<name>         # dry run
node scripts/release-kit/claim.mjs @lumberyard-ts/<name> --yes   # claim the name, set trust
```

The trusted publisher is the repository `ember-workbench/lumberyard` and the workflow `release.yml`.
To add PyPI or RubyGems.org, add `pypi` or `rubygems` to `release-kit.json`, and add a pending
trusted publisher on the registry with the same repository and workflow.
