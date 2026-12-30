# Lumberyard

Contributor guide: [CONTRIBUTING.md](CONTRIBUTING.md). The gates are in its "The gate" section.
Run them. Do not assume them.

Releases use the Ember Workbench release kit. Do not edit `scripts/release-kit/` or
`.github/workflows/release.yml` by hand.

Write the docs, the site and the messages in ASD-STE100 (Simplified Technical English).

Before a change to the site, the guide or a demo, read https://ember-workbench.dev/BRAND.md.

## Access

The roles of the configured tenant come from the teams of the GitHub org `KB_GITHUB_ORG`
(default `Ember-Workbench`), through `githubOrgRoles` of `@benchdog-ts/authz` (ADR-0010). An org
owner is `owner`, the team `lumberyard-editors` gives `editor`, and `lumberyard-viewers` gives
`member`. To give access, add the person to a team of the org. Do not add a second list of roles:
`KB_EDITORS` is removed, and the server does not start with it. When GitHub fails, refuse (no
role). The code is in `server/src/org-roles.ts`; a dev run and the tests use `fixedRoles`.

With `KB_ROLES_URL`, Benchdog gives these roles in place of the teams
(`server/src/benchdog-roles.ts`). One source is on at a time: do not mix them.

## Observe

Benchdog Observe monitors the server and the app (`server/src/observe.ts`,
`app/app/lib/observe.ts`). Without `KB_OTLP_ENDPOINT`, the server sends no telemetry. A build of
the app with no RUM endpoint (a test, a dev run, the demo) sends nothing. Do not put a token, a
cookie, a secret or the text of a note or a comment in a span or a log line:
`server/test/observe.test.ts` checks this. The app has no consent banner, so RUM stays in the
cookieless mode, with no session replay. Do not add an id of the reader. `server/README.md` has
the details ("Benchdog Observe").

## Skillsaw

When working in this repository, use the Skillsaw skills that apply to your task.
