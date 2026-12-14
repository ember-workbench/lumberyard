# Finish plan: re-skin, team livery, storage modes and the sites (2026-12-09)

One plan for a remote Claude Code session. It joins the open work of two local sessions: the
re-skin and team livery (PRs #7 to #18), and the storage and hosting modes (PR #5, merged, and
PR #6). Do the phases in order. Each phase ends with a merge to `main`, so a later phase starts
from a green `main`.

> Note (2026-12-11): PR #21 is merged. Phase 1 item 2 is done.

## Rules

- Write all text in ASD-STE100 (see `CLAUDE.md`). Write the test first for each change of
  behavior (red, then green).
- The gate is the "The gate" section of `CONTRIBUTING.md`. Use Node 24. Run all of it before
  each push: `pnpm format:check`, `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm test`,
  `pnpm test:ember`. Add `pnpm test:guide` and `pnpm site:gate` when a PR changes `docs-app/` or
  `docs/site/`.
- The owner gave permission to merge. Merge a PR only when its CI is green and it is up to date
  with `main`. Use squash merge. Mark a draft PR ready before you merge it.
- Do not edit `scripts/release-kit/` or `.github/workflows/release.yml` by hand.
- Never use `--no-verify`, a skipped test or a widened type to make a gate pass.
- **Stop and report** when one of these occurs: the same gate fails two times for a reason that
  you cannot find; a rebase conflict changes behavior that you cannot test; a step needs a
  secret, a production setting or an owner decision that this plan does not give.

### How to merge a stacked PR

The re-skin and livery PRs are stacks: each branch has the commits of its parent. After the
parent is squash-merged, move only the child's own commits onto `main`:

```bash
git fetch origin
git switch <child-branch>
git rebase --onto origin/main origin/<parent-branch>   # the parent branch is still on GitHub
pnpm install --frozen-lockfile && <run the gate>
git push --force-with-lease
gh pr edit <N> --base main
gh pr ready <N>
gh pr checks <N> --watch
gh pr merge <N> --squash
```

Do not delete a parent branch before its children are moved. Delete the merged branches at
the end (phase 7).

## Decisions of the owner (2026-12-09)

1. The remote session can merge each PR when it is green, in stack order.
2. The team theme (light or dark) also applies inside the rendered pages. Write ADR-0009 for the
   logo storage and the SVG checks of the livery.
3. PR #19 is the sites reorganization. Merge it, then move and merge PR #6. The WI-13 guide page
   of the re-skin is approved.
4. ADR-0008 (storage modes) is accepted. The storage spikes on real Neon and Supabase projects
   stay for a local session (see "Not in this plan").

## Phase 0: check the environment

Do these checks before any change. Write the result of each in the final report.

1. `node -v` is 24 or later. If not, run `corepack enable` and use Node 24.
2. `pnpm install --frozen-lockfile` passes.
3. GitHub: you can push a branch and you can merge a PR on `ember-workbench/lumberyard` (with `gh` or
   the GitHub tools). If you can push but not merge, do phases 1 to 5 and leave each PR green and
   ready, then stop. The owner merges.
4. A browser for `pnpm test:ember`: `npx playwright install --with-deps chromium`.
5. Postgres for phase 2: `apt-get install -y postgresql` or a container. If neither works, skip
   the real-Postgres checks of phase 2 and report it.
6. Run the gate once on `main`. Record the counts. A failure here other than the two flaky tests
   of phase 1 is a stop.

## Phase 1: make `main` stable

1. **Flaky tests.** Fix the two acceptance tests that time out under load. They also fail on
   `main`:
   - `app/tests/acceptance/home-test.ts`: "the search finds a page by the title of one of its
     sections" waits 5 s for `[data-test-frame-page]`.
   - `app/tests/acceptance/demo-test.ts`: "a comment of Ana comes to the inbox of Ben, after the
     switch to Ben".

   Find why the frame or the inbox comes late (a wait on a fixed time, a fetch that the test
   does not wait for, a missing `settled()`), and fix the cause. Do not only make the timeout
   longer. Run each test 10 times on its own and pass 10 of 10. Open one PR on `main` and merge
   it.
2. **PR #21** (Workbench footer v8): its `format, build, test` job fails after 25 s. Read the log
   (`gh run view --log-failed`), fix it on its branch, and merge.
3. **PR #20** (release kit autopublish): its `format, build, test` job fails. Read the log. If the
   fix needs a hand edit of `scripts/release-kit/` or `release.yml`, stop this item and report it.
   Else fix and merge.

## Phase 2: the re-skin and the team livery (PRs #7 to #18)

`main` has #22 ("Serve the pages of a seeded tenant") since the stack was made. #22 changes the
server, so #8 to #10 can conflict. Merge in this order, with "How to merge a stacked PR":

| Step | PR | Branch | Parent |
| --- | --- | --- | --- |
| 1 | #7 PRD | `docs/joe/reskin-livery-prd` | `main` |
| 2 | #8 Livery WI-8 | `feat/joe/livery-wi-8` | `main` |
| 3 | #9 Livery WI-9 | `feat/joe/livery-wi-9` | `feat/joe/livery-wi-8` |
| 4 | #10 Livery WI-10 | `feat/joe/livery-wi-10` | `feat/joe/livery-wi-9` |
| 5 | #16 Re-skin WI-1 | `feat/joe/reskin-wi-1` | `main` |
| 6 | #11 to #15 Re-skin WI-2 to WI-6 | `feat/joe/reskin-wi-2` to `-wi-6` | the one before |
| 7 | #17 Livery WI-11 | `feat/joe/livery-wi-11` | `feat/joe/reskin-wi-6` and `feat/joe/livery-wi-10` |
| 8 | #18 Livery WI-12 | `feat/joe/livery-wi-12` | `feat/joe/livery-wi-11` |

#17 has two parents. Move only its own commits:

```bash
git switch feat/joe/livery-wi-11
git log --no-merges --reverse --format=%H origin/main..HEAD \
  --not origin/feat/joe/reskin-wi-6 origin/feat/joe/livery-wi-10 > /tmp/own.txt
git switch -c tmp/livery-wi-11 origin/main && xargs git cherry-pick < /tmp/own.txt
git branch -f feat/joe/livery-wi-11 tmp/livery-wi-11 && git switch feat/joe/livery-wi-11
```

Before step 1, do the two checks that nobody did yet:

- **The real server in a real browser.** Start Postgres (a container, or `apt-get install
  postgresql`), check out #18, and run `pnpm build:app` and `pnpm dev` with `DATABASE_URL` set
  and the flags `kb.viewer-v2` and `kb.team-livery` on in `KB_FLAGS`. With a short Playwright
  script, open the home page, a page, the sidebar, the inspector, the narrow-screen drawers and
  the livery settings. Save a screenshot of each. Also run `node e2e/smoke.cjs`. Put the
  screenshots in the PR #18 description. Fix each fault in the PR that owns the code.
- **The server tests on real Postgres.** If the server suite can run on `DATABASE_URL`, run it
  there. If it cannot, run `node e2e/docker.mjs` (it needs Docker) and the smoke test on
  Postgres, and report that the suite itself runs only on PGlite.

## Phase 3: the re-skin decisions

1. **The theme in the pages.** Make the rendered pages follow the workspace theme (light or
   dark). Change the PRD of #7 (now on `main`): set the decision card, and add a changelog row.
   Write the tests first. One PR, merged.
2. **ADR-0009.** Use the `skillsaw:adr` skill to write "Team Logos Are Stored in Postgres and
   SVGs Are Checked" (or the title that the code supports), linked to the re-skin PRD. Read
   `server/src/livery.ts` and the WI-10 code for the facts. Run `adr build` and `adr check`.
   Merge with phase 4 or alone.
3. **Small follow-ups** of the livery, one PR each, with tests: a "Remove logo" button in the
   livery settings; serve the logo file of a repo's own livery; a comments count in the sidebar.

## Phase 4: the sites (PR #19, then PR #6, then WI-13)

1. **PR #19** (Workbench site standard): bring it up to date with `main`, run the gate with
   `pnpm test:guide` and `pnpm site:gate`, mark it ready, and merge.
2. **PR #6** (storage modes in the guide and the site): rebase it on `main`. Both PRs change
   `docs/site/index.html`; keep the structure of #19 and put the storage text into it. Move the
   three new guide pages (`concepts/storage-modes.md`, `deploy/docker.md`,
   `deploy/own-postgres.md`) and the four changed ones to the places that #19 uses. Change the
   PR description: it no longer waits. Run the guide and site gates, and merge.
3. **WI-13** of the re-skin (the guide page): write it in the new guide structure, open a PR, and
   merge it. Do not remove the `kb.viewer-v2` flag here: phase 6 does that.

## Phase 5: storage modes

1. **ADR-0008 to Accepted.** In `docs/adr/0008-self-hosted-mode/index.html`, set `data-status`
   to `accepted`, the tag text to "Accepted" and *Updated*, and add a changelog row. Run
   `adr build` and `adr check`.
2. **FW-4, the desk research.** Find how a third-party app gets an OAuth client at Neon and at
   Supabase, the scopes, and the API call that gives the pooled connection URL of a project.
   Write the result and its sources into FW-4 of
   `docs/prd/2026-12-07-storage-and-hosting-modes/index.html`. Recommend OAuth or a pasted
   token for WI-12 and WI-13 of that PRD. Run `prd build` and `prd check`.
3. **WI-2, the Storage dialog**, now that the re-skin is on `main`:
   - The team menu gets a Storage item for owners only. It opens a dialog with the database
     choices Hosted and Postgres URL, and the record choices "Postgres keeps them" and "Claude
     keeps them". Neon and Supabase show as "Coming soon".
   - It calls `GET`, `PATCH /api/orgs/{org}/storage` and `PUT /api/orgs/{org}/storage/database`
     (in `server/src/app.ts`). While a move runs, it shows the state from `GET`.
   - Use the Joinery components that the re-skin uses, behind the flag
     `lumberyard.storage-modes`. Add a harness test and a Jig story (the Workbench standard).
   - Add the screenshots of the URL steps to `deploy/own-postgres.md`.
   - Change WI-2 and WI-11 of the storage PRD to say what is done.
   One PR with 1 and 3, or two PRs. Merge.

## Phase 6: after a release (prepare, do not merge)

The flags `kb.viewer-v2` and `kb.team-livery` must be on in production for one release before
these merge. The owner turns them on (see "Not in this plan").

1. **WI-7 of the re-skin:** remove the old layout and the `kb.viewer-v2` flag. Open the PR as a
   draft with the gate green.
2. Say in the final report that WI-7 waits for the owner.

## Phase 7: clean up and report

1. Delete each merged branch on GitHub (the repo does not delete them).
2. Write a final report: each phase, each PR with its number and state, the gate counts, each
   item that stopped and why, and the screenshots of phase 2.

## Not in this plan (local or owner)

- **The owner:** turn on `kb.viewer-v2`, then `kb.team-livery`, for the demo team first and then
  for everyone. Do a release. Then merge the WI-7 draft. Change the pitch deck artifact to
  recommend Option B. Share the handoff doc if needed.
- **A local session with the Neon MCP:** FW-5 (migration 2 on a managed Neon and Supabase role),
  the NFR-5 load test with 50 team databases, then WI-12 and WI-13 of the storage PRD (the Neon
  and Supabase logins) and WI-14 (their screenshots).
- **Kiln:** WI-4, WI-6, WI-7 and WI-10 of the storage PRD wait for the Kiln server.
- **Local clean-up:** remove the worktrees `~/dev/wt-lumberyard-storage` and
  `~/dev/wt-lumberyard-storage-guide`.
