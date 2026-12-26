# Run locally

You need Node 22.18 or later and pnpm. You do not need Postgres: a local run uses PGlite
(Postgres in WebAssembly).

## Start the server

```sh
pnpm install
pnpm dev
```

`pnpm dev` starts the server on `http://127.0.0.1:8787`, with these defaults:

- The index is the test fixture (`server/test/fixtures/index.json`), with two pages.
- The database is PGlite in memory. Set `KB_DATA_DIR` to keep the data between runs.
- The dev sign-in is on (`KB_DEV_LOGIN=1`). The roles are fixed: `ana` and `bo` are editors,
  and `cy` is a member. A dev run does not read GitHub.
- The flag `kb.editing` is on for the editors, so they can write notes.
- A publish answers 503. To publish from a dev run, set `KB_DEV_GITHUB_TOKEN`.
- The server restarts when you change a file.

Each variable that you set wins over these defaults.

## Start the app

In a second terminal:

```sh
pnpm --filter kb start
```

Vite serves the app, and sends `/api`, `/auth` and `/dovetail` (with the WebSocket) to the
server. Open the URL that Vite prints. Use **Dev sign-in** in the sidebar, and sign in as `ana`.
The stories of the app are at `/jig/` on the same server.

To use another server, set `KB_SERVER`, for example `KB_SERVER=http://localhost:5000`.

## Sign in without the app

```sh
curl -c jar -H 'origin: http://127.0.0.1:8787' -H 'content-type: application/json' \
  -d '{"login":"ana"}' http://127.0.0.1:8787/auth/dev
curl -b jar http://127.0.0.1:8787/api/me
```

## The gate

Run these commands before you push. CI runs the same checks.

```sh
pnpm format:check
pnpm build
pnpm typecheck
pnpm lint
pnpm test
pnpm test:ember
```
