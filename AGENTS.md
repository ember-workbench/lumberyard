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

## Skillsaw

When working in this repository, use the Skillsaw skills that apply to your task.
