# @lumberyard-ts/engine

[Lumberyard](https://ember-workbench.dev/lumberyard/), the live knowledge base, as a lazy Ember
engine. A host app shows it in a route of its own. The browser loads its code only when a person
opens it.

The engine is the client only. It needs a [Lumberyard server](../../server/README.md).

## What you need

- `ember-source` `>=7.4.0 <7.7.0`, with Vite and `@embroider/compat`. The limit comes from
  [`@veneer-ts/engines`](https://www.npmjs.com/package/@veneer-ts/engines).
- `@embroider/router` 4 and `ember-resolver` 13.3 or later.
- The peer packages: Joinery, Formwright, Lattice and WarpDrive.

## Mount it

Do these steps in the host.

1. Mount the engine in the router:

   ```js
   import EmberRouter from '@embroider/router'

   export default class Router extends EmberRouter {}

   Router.map(function () {
     this.mount('@lumberyard-ts/engine', { as: 'lumberyard', path: '/lumberyard' })
   })
   ```

2. Give it the service `lumberyard-host`, and import the styles of the components. The engine
   brings only its own styles:

   ```js
   import '@ember-joinery/ember/tokens.css'
   import '@ember-joinery/ember/themes/zinc.css'
   import '@ember-joinery/ember/joinery.css'
   import '@ember-formwright/ember/theme.css'
   import '@ember-lattice/theme/lattice.css'

   export default class App extends Application {
     engines = { lumberyard: { dependencies: { services: ['lumberyard-host'] } } }
   }
   ```

3. Write the service. `LumberyardHost` is its type:

   ```ts
   import Service from '@ember/service'
   import type { LumberyardHost } from '@lumberyard-ts/engine/host'

   export default class LumberyardHostService extends Service implements LumberyardHost {
     api = '/api/lumberyard'
     root = '/lumberyard/'
     signInUrl = '/sign-in'

     async signOut() {
       // Sign the person out of the host here. Then load a page of the host.
       location.assign('/')
     }
   }
   ```

4. Add the build macros of WarpDrive to `ember-cli-build.mjs`:

   ```js
   import { setConfig } from '@warp-drive/core/build-config'

   setConfig(app, import.meta.dirname, { compatWith: '5.9' })
   ```

| Field       | What it is                                                                                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api`       | The path before each path of the server. `''` when the server has the origin of the host with no prefix.                                                      |
| `root`      | The URL path of the engine, with an end slash.                                                                                                                |
| `signInUrl` | Where a person signs in.                                                                                                                                      |
| `team`      | Optional. The team that a guest sees at `root`: the `KB_TENANT` of the server.                                                                                |
| `database`  | Optional. The name of the IndexedDB database of the writes that wait. The default is `lumberyard`.                                                            |
| `signOut`   | Optional. It must end with a page load. With none, Lumberyard signs out on its own server and loads the page again.                                           |
| `devLogin`  | Optional. `true` shows the dev sign-in form. Use it only in development.                                                                                      |
| `observe`   | Optional. The settings of Benchdog Observe. With none, Lumberyard sends no RUM. RUM watches the full page, also the routes of the host after the first visit. |

## The server behind the host

The host must send each request under `api` to the Lumberyard server, and remove the prefix. With
`api = '/api/lumberyard'`, the server gets `/api/me` for `/api/lumberyard/api/me`.

- Send the WebSocket too: `/api/lumberyard/dovetail/ws` goes to `/dovetail/ws`.
- Keep the origin. The browser, the host and the prefix have one origin.
- Send a `GET` of `/api/lumberyard/api/orgs/<team>/files/~…` also with no session, and add
  `Cross-Origin-Resource-Policy: cross-origin` to its answer, with no `X-Frame-Options`. A page has an origin of its own, so its
  images and scripts come with no cookie. The path has a signed link, which the server checks
  ([CONTRACT.md](../../CONTRACT.md), "The page in the frame").
- Keep the `Content-Security-Policy` of each answer: it gives a page an origin of its own.
- Give the server the session of the person. It accepts its own cookie. With `KB_HOST_ISSUER`, it
  accepts the token of the host ([CONTRACT.md](../../CONTRACT.md), "A host app").

- Use the engine with a server of the same version. The server puts a script in each page, which
  gives the engine the selection. Engine 0.1.0 has no comments on the pages of a server from 0.2.0.

## A change of person

The live connection is of one person. When a different person, or nobody, is signed in at the next
visit to the engine, Lumberyard loads the page again at `root`. A sign-out of the host must also
load a page, because the records of the person are in memory until then.

## The styles

The theme and the tokens of Lumberyard go on the root element of the engine, `[data-kb-root]`. They
do not change the page of the host. While the workspace is open, its full-screen shell (Joinery) sets
the background of `<html>` to the `--background` of the host, and stops the overscroll. The workspace is as high as the window. When the host shows a
bar above it, give the height of the bar:

```css
[data-kb-root] {
  --kb-host-height: 48px;
}
```

## Limits

- One load of the page shows one team. A change of team loads the page again, at
  `<root><team>`.
- Use one copy of `yjs`, and one copy of Joinery. Dovetail 2.4 asks for Joinery
  1, so the host needs an override for `@ember-joinery/ember` and `@ember-joinery/primitives`. With
  two copies of Joinery, a toast does not show.
- The engine has its own theme: the choice of the person, or the theme of the system. In a host with
  the class `dark` on `<html>`, the tables of a light engine have dark controls.
- On a phone, the open sidebar covers the bar of the host.

## How it is built

The engine has no copy of the code. `rollup.config.mjs` builds it from the source of the app
(`app/app`), with the root element in `src/templates/application.gts`. `host/` is a host app that
mounts the engine behind a prefix. `pnpm --filter engine-host test` checks it on the real server.
