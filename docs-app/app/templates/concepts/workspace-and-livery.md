# Workspace and livery

The workspace is the layout of the app: a sidebar, the page, and an inspector. The team livery gives
the workspace and the pages the name, the colours and the logo of a team. Two flags turn them on:
`kb.viewer-v2` for the workspace, and `kb.team-livery` for the livery. The livery needs the
workspace.

## The workspace

| Part      | What it has                                                                                                                                                                                                                                                                 |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sidebar   | The name of the app and the team (the team menu), the search and the links: Pages with the count of the pages, Comments with the count of the open threads, Notes and Inbox. Below them: the page tree, the user, the sync state, the collapse button and the theme button. |
| Page      | The toolbar of the page (the path, the kind, the status and the link to the published page), and the page in a frame.                                                                                                                                                       |
| Inspector | Three tabs: Comments, Outline and Details.                                                                                                                                                                                                                                  |

- `⌘B` (`Ctrl+B` on Windows and Linux) opens and closes the sidebar. A closed sidebar is a rail of
  icons.
- The sync state is one word: **Saved**. When the app is offline, it says so, with the count of the
  changes that wait.
- `⌘.` (`Ctrl+.`) opens and closes the inspector.
- Less than 768 px wide, a bar at the top has the name, the search and the menu. The sidebar and the
  inspector are drawers over the page: the menu opens the sidebar. `Esc` closes a drawer, and the
  focus goes back to the button that opened it.
- A date is relative up to a week, for example `3 h ago`. Then it is the day, for example `Nov 20`.
- The app follows the theme of the system. The theme button at the bottom of the sidebar changes
  it, and the app keeps the choice for the next visit. The page in the frame takes the same theme.

## Where the livery comes from

The server gives each team one livery, from the first source that has one:

1. The team livery: an owner saves it in the settings of the team.
2. The repo livery: the `livery` block of `.skillsaw/config.json` of the first repo of the team, by
   name, that has one.
3. The Lumberyard default.

The settings screen says which source the team uses now.

## The settings of an owner

Open the team menu, then **Team livery**. The URL is `/<team>/settings/livery`. Only an owner
of the team can change the livery. A member sees the new livery at the next page load.

| Field              | Rule                                                                     |
| ------------------ | ------------------------------------------------------------------------ |
| Team name          | 1 to 40 characters.                                                      |
| Mark               | 1 to 3 letters or digits. It shows when the team has no logo.            |
| Paper              | `#rrggbb`. The muted text `#5b5b5b` must have 4.5:1 or more on it.       |
| Accent             | `#rrggbb`, with 4.5:1 or more on white.                                  |
| Accent, dark theme | `#rrggbb`, with 4.5:1 or more on the dark surface `#1f1f23`.             |
| Logo               | A PNG or an SVG of 256 KB or less. **Remove logo** shows the mark again. |

- **Use the repo livery** deletes the team livery. The repo livery or the default comes back.
- The preview shows the draft before you save it.

## The logo

The server checks each logo before it keeps it (ADR-0009):

- A PNG must start with the PNG bytes.
- An SVG must be strict XML, and each element, attribute and CSS function must be on a list of safe
  parts. A script, an event attribute, a link to an outside file or an embedded image is refused.
  The message says what to remove. The server does not change the file.
- The server keeps the logo in Postgres, in the row of the team. It serves the logo with a CSP that
  stops scripts, and the app shows it only in an `img` element.

## The livery of a repo

A repo can give the livery of a team with a `livery` block in `.skillsaw/config.json`:

```json
{
  "livery": {
    "name": "Acme Labs",
    "accent": "#2f5bd3",
    "accentDark": "#8fb0ff",
    "logo": "docs/brand/logo.svg"
  }
}
```

- A colour that is not `#rrggbb`, or that has too little contrast, gives the default colour.
- `logo` is a path in the repo. The server reads the file when it reads the repo, and checks it as
  an uploaded logo. A file that the check refuses gives the mark.
- The paper of a repo livery is the Lumberyard default.

## The pages in the frame

The app gives the accent, the paper and the colours of the highlights to the page in the frame. The
page file and the published copy do not change. The page in the frame also takes the theme of the
workspace.
