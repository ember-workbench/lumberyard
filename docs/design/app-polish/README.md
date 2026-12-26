# Lumberyard: the polish of the app

This folder has the approved design and the plan of the work. It comes from the design audit of 2026-12-26. The owner approved the artboards. The plan of the four apps is the tab "App changes" of the Ember Workbench unslop plan.

This branch (`design/app-polish`) is for reading. Do not merge it, and do not base work on it.

The app is `app/`. The new layout is behind the flag `kb.viewer-v2`.

## Steps

| Step | Branch | Closes | What |
| --- | --- | --- | --- |
| 1 | `polish/1-home` | 2, 3, 5 | Home is the index of the pages. Recent changes go to the side. One search, in the sidebar. Two empty messages: nothing yet, with New note, and no match, with Clear the filter. |
| 2 | `polish/2-phone-and-sidebar` | 4, 6, 7, 8, 9, 10 | On a phone, the top bar has the name, the search and the menu. Inbox has an icon. One quiet word, Saved; the app speaks up only when it is offline. The selected row is inset 12 px at each side. PRD and ADR tags are 12 px. Dates: relative up to one week, then "Nov 20". |
| 3 | `polish/3-new-layout-for-all` | 1 | Remove the flag and the old layout. Draft #33 (`feat/claude/reskin-wi-7`) has this work from 2026-12-11. Do not push to that branch and do not close #33: take its commits into your branch, correct the conflicts, and say in the pull request that it replaces #33. |

## Notes

- Steps 1 and 2 change the new layout only, so a user of the old layout sees no change until step 3.
- The demo (`app/demo`, `app/fake`) shows the new layout after step 3. Check it on a phone.
- The guide has 4 pictures in `docs-app/public/screens`. Take again the ones that a step makes wrong. The pages `concepts/feature-flags.md` and `concepts/workspace-and-livery.md` name the flag.
- Do not change the access rules, the storage or the telemetry.

## Rules for each pull request

1. **Match the artboard.** The `.proposed.png` pictures show the target. The `.dc.html` file beside each picture has the exact sizes, colours and words: read the numbers from it. Use the tokens and the components of the repo. Do not paste the HTML.
2. **An icon goes beside its text.** In a tile, a row, an empty state or a card, the icon is at the left of the title and the description, and it spans the two lines. Never put the icon above the text. The owner gave this rule.
3. **Test first.** Write a test that fails for the finding, then write the code. Each High finding needs a test that measures it in a browser (a box, a computed colour, a count of controls in the window), not only a check of the markup. Do not weaken a test to make it pass. If a test expects an old name or an old size, correct the test and say why in the commit.
4. **Phone.** Check each changed screen at 390 x 844 CSS px. No control is cut, `document.documentElement.scrollWidth` is not more than 390, and each control is 44 px or more.
5. **Light and dark.** Check each changed screen in the two themes. Text has a contrast of 4.5:1 or more.
6. **The gate.** Run the full gate of the repo and the health gate (`npx -y @skillsaw/cli@0.26.0 quality gate`, after `pipx install lizard==1.26.2`). Do not lower a minimum of `.skillsaw/config.json`.
7. **Guide text.** When a change makes a sentence or a screenshot of the guide wrong, correct it in the same pull request. Do not change the landing page (`docs/site/index.html`, `docs/site/site.css`), the bar, the footer or the theme of the guide: a different session builds the new marketing sites (direction B).
8. **Changesets.** Add one for each published package that changes.
9. **Draft pull requests only.** Do not merge, release, publish, tag, close a pull request, or force-push a branch that you did not create. A merge to `main` deploys the live site.
10. **Stack.** One branch for each step, `polish/<n>-<short-name>`. The base of each pull request is the branch of the step before it; the first one is based on `main`. Title: what changes for the user. Body: the findings that it closes, before and after pictures (commit no pictures to the branch only for the body: describe them if you cannot attach them), the tests, the results of the gate with counts, and what is not checked.
11. All text is in ASD-STE100 Simplified Technical English.

## The findings

### `app`

| # | Priority | Finding | Change |
| --- | --- | --- | --- |
| 1 | High | The better workspace is off by default, and the public demo still shows the old bar. On a phone that bar is cut off after “Pages”, and three kinds of small text there fall below 4.5:1. kb.viewer-v2 | Turn it on in the demo first, then for everyone, then delete the old bar. |
| 2 | High | Home lost its index. It lists three “First version” changes, while the pages themselves exist only in the sidebar. | Make the index the page. Move recent changes to the side. |
| 3 | Medium | Home has two search fields, one above the other in reading order. | Keep the ⌘K one in the sidebar. |
| 4 | Medium | On a phone the top bar holds a single unlabelled icon: no name, no search. workspace-menu-bar.gts | Name, search and menu, each 44px. |
| 5 | Medium | “No note matches the filters” shows when there are no notes at all and no filter is set. | Two messages: nothing yet, with New note, and no match, with Clear the filter. |
| 6 | Medium | Inbox is the one nav row without an icon, so its label sits out of line. sidebar-nav.gts:62 | Give it an icon and the same row as the others. |
| 7 | Medium | “Online” and “Saved” say one thing with two green dots in two text sizes. | One quiet word: Saved. Speak up only when offline. |
| 8 | Low | The active row runs to the sidebar’s right edge but stops 12px short on the left. | Inset it 12px on both sides. |
| 9 | Low | PRD and ADR tags in the tree are 10px. | 12px mono, in one column. |
| 10 | Low | Dates read 2026-11-20 here, “1 w” in Benchdog and “4 h ago” in Kiln. | One format for the family: relative up to a week, then Nov 20. |
