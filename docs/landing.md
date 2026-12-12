# Pull requests

How a change gets from a branch to `main`, and how the checks around it work. The rules of use are
in [AGENTS.md](../AGENTS.md) (Workflow, Testing and releases); what CI and a release check is in
[release-gates.md](release-gates.md).

## Pull requests

A branch gets to main as a pull request: GitHub Actions run the checks
(the affected e2e specs, not the whole suite), and the merge queue merges it when they're green.
`dev/pr` (`packages/release/src/pr.ts`, its header lists the steps) does the local half in one
command: rebase onto the repo's main (across [the squash](#the-squash)), the commit-subject check,
push the branch, open its PR (or update the open one), turn auto-merge on. With `--wait` it watches
the PR to the end. The last line says what happened: `PR OPEN` (auto-merge on, without `--wait`),
`PR MERGED` (0), `PR RED` (a check is red, it left the merge queue unmerged, or it conflicts: 1),
`PR REFUSED` (not ready: 2), `PR FAILED` (the push or a GitHub call: 4), `PR HELD` (someone turned
auto-merge off, to review it: 6), `PR WAITING` (still open after `--wait-max`: 7). Only required
checks count as red where main requires some; a PR that shows no checks yet isn't green.

- **Merge method:** rebase by default, so main keeps the branch's commits and their conventional
  subjects (the release's version and notes come from them). The merge queue's own
  setting in the ruleset wins where there is one. The PR's title is conventional too (the weightiest
  commit's subject), so a squash merge would still give main a valid subject.
- **The token** is the Ensydo Bot App's (`packages/release/src/github-api.ts`): `ENSYDO_GH_TOKEN` if
  set, else an `ensydo-gh-token` helper on PATH, else the App key in `~/.config/github/ensydo-bot/`
  (`private-key.pem`, `app-id`) traded for an hour-long installation token, minted again before it
  runs out while `--wait` watches; `GH_TOKEN` only in CI. git gets it through `GIT_CONFIG_*`
  variables, never in a URL or a command line. A push that changes `.github/workflows` needs the
  App's Workflows permission.
- **A rebased branch** replaces its own earlier push with `--force-with-lease` on that branch only;
  main is protected by the ruleset.
- **Into the queue:** GitHub's auto-merge doesn't always take a green PR into the merge queue
  (checks green, auto-merge on, no queue entry for hours). `--wait` notices that state, says
  "checks green, auto-merge on, not in the merge queue", and after one more poll adds it with
  `enqueuePullRequest` (again after 20 polls if it still isn't in; never with `--no-auto`). A PR
  the queue took out stays red even while auto-merge is still on, so it isn't sent in again and
  again.
- **A hold stays a hold:** when someone turned auto-merge off, running dev/pr again updates the PR
  but leaves auto-merge off (`PR HELD`); `--resume` turns it on again. `--no-auto` opens the PR
  without auto-merge, and `--wait` then only watches.
- **Where auto-merge isn't available** (a private repo on GitHub Free, like a rehearsal repo),
  `--wait` merges the PR itself once its checks are green and it merges cleanly.
- `--repo owner/name` points it at another repo than `origin`'s (a rehearsal); `--dry` stops
  before the push and prints the PR it would open. A dry run needs no token.

## The squash

The public history starts from one commit with main's exact tree: the history before it stays in
a private archive. Its message ends with a `Squashed-from: <old main>` trailer, and the commit after
it carries what the old history used to give:

- **Build numbers** (`dev/build-number`: the Android versionCode, the image's `BUILD`, the release's
  `ensydo-build:`) are the commit count plus `dev/build-offset`, so they keep going up and Play
  takes the next bundle.
- **The site's changelog** reads the releases before the squash from
  `apps/site/src/changelog-archive.json` (`withArchive` in `packages/release/src/changelog.ts`).

A branch cut from the old history shares no commit with the new main. dev/pr's rebase sees the
trailer and runs `git rebase --onto origin/main <old main>`, the same rebase as before the squash
(`packages/release/src/squash.ts`). By hand: the same command, with the old main from
`git log -1 --format=%B $(git rev-list --max-parents=0 origin/main)`.

## Which e2e specs a pull request runs

CI's `plan` job (`packages/release/src/pr-gates.ts`) picks them from the diff;
`dev/affected-specs --why` prints the same selection for your branch:

- the specs that ran the changed lines (the e2e coverage map, built nightly from the whole suite
  by ci.yml's `coverage-map` job and kept in the Actions cache and as the run's artifact),
- specs holding a string, test id or i18n message the diff changes,
- specs using a changed e2e helper,
- for global CSS: the specs that rendered what a changed rule's selector names, or a changed
  custom property's users (paint-only changes: those of them that look at pixels or styles;
  `affected-css.ts`),
- the whole suite for what the map can't place: dependencies, build and test setup, the page
  shell, CSS on html/body/bare elements or Tailwind's directives, the server, service-worker code.
