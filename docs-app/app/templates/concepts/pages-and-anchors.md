# Pages and anchors

## The index

The server reads `index.json` (version 1). `workbench-tree build` writes it. The index lists the
projects, their groups and their pages. Each page has these fields, among others:

- `id`: `<project slug>/<skillsaw key>`, for example `millwork/prd/2026-11-20-codegen`.
- `kind`: `one-pager`, `prd`, `design-review`, `adr`, `walkthrough`, `quality`, `triage` or
  `note`.
- `sections`: each `main section[id]` of the page, with its heading.
- `sha256`: the hash of the page file. The anchors use it.

The server loads the index again each `KB_INDEX_RELOAD_SECONDS` (default 300), or when it gets
`SIGHUP`.

## A page in the app

The route `/<slug>/p/<page id>` shows the page in a frame, with its comment margin.
`GET /api/pages/<page id>` gives the HTML of the page with one change: a `<base href="…">` as
the first child of `<head>`, so the relative files of the page load.

## Anchors

A comment thread has an anchor: the place of the selected text on the page.

```ts
interface Anchor {
  section: string | null // the id of the main section[id], or null for the whole page
  exact: string // the selected text, at most 1000 characters
  prefix: string // the 32 characters before the text, in the section
  suffix: string // the 32 characters after the text, in the section
  pageHash: string // the sha256 of the page when the thread was made
}
```

A page runs in a sandbox with an origin of its own, so its scripts cannot use the app as the reader. A
script of Lumberyard in the page tells the app about the selection, and paints the highlights.

The app makes the anchor from the HTML that `/api/pages` sends, before a script of the page
changes it. The client and the server use the same text rule, so the server finds an anchor that
the client made:

1. Look for `prefix + exact + suffix` in the section text.
2. If it is not there, look for `exact` alone.
3. When `exact` occurs more than once, take the occurrence whose prefix and suffix match the most
   characters.

When the `sha256` of a page changes and the text of a thread is not in its section any more, the
thread gets the state `outdated`. It stays in the margin, under its section.
