# Lumberyard

A tool of the [Ember Workbench](https://ember-workbench.dev/).

The npm packages use the scope `@lumberyard-ts/*`. Each package goes in `packages/`.

Lumberyard is the live knowledge base of the Workbench: comment threads on each Skillsaw page,
and notes that many people edit at the same time. A note goes to git as a Skillsaw page through a
pull request. Each team (a GitHub organization or account) is a tenant. See
[CONTRACT.md](CONTRACT.md) and the plan in [docs/](docs/index.html).

## Layout

| Folder      | What it is                                                                     |
| ----------- | ------------------------------------------------------------------------------ |
| `server/`   | The server: Hono, `@dovetail-ts/server`, Postgres (PGlite in dev and tests).   |
| `app/`      | The Ember app (Vite, Embroider, TypeScript, `.gts`).                           |
| `contract/` | `openapi.json`: the JSON:API resources. Millwork codegen reads it.             |
| `e2e/`      | `smoke.cjs`: two people in two browsers, on the real server and the built app. |
| `docs/`     | The PRD and the ADRs (Skillsaw). `.skillsaw/config.json` points at them.       |

## Run it

```sh
pnpm install
pnpm dev                          # the server at http://127.0.0.1:8787: the fixture index, the dev sign-in
pnpm --filter kb start            # Vite, with the API sent to the server
```

The gate is in [CONTRIBUTING.md](CONTRIBUTING.md).

## History

Lumberyard was the folder `ember-workbench/_kb` of
[joegaudet.github.io](https://github.com/joegaudet/joegaudet.github.io) until 2026-12-06. Its
history came here with it.

## Release

Releases use the Ember Workbench release kit (`.github/workflows/release.yml`). Each publish uses
OIDC trusted publishing. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
