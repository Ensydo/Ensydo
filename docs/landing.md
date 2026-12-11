# Landing on main: dev/land, the land queue, remote checks

How a change gets from a worktree's branch to `main`, and how the checks around it work. The rules
of use are in [AGENTS.md](../AGENTS.md) (Testing and releases); this file has the internals. What
happens after the push (CI, e2e on main, the release) is in [release-gates.md](release-gates.md).

The code is `packages/release/src/`: `land.ts` (its header lists the steps), `land-logic.ts`,
`land-queue.ts`, `land-train.ts`, `land-bisect.ts`, `affected*.ts`, `remote-check.ts`,
`dev-check.ts`, `runners.ts`.

## dev/land

Run it from your worktree's branch, in the background: `dev/land > log 2>&1; echo "exit $?"`. Its
last line says what happened (`LAND <RESULT>: …`); `dev/land --help` lists the options and exits.

What it does, in order:

1. Checks the worktree: on a branch, clean, no rebase or merge going.
2. Rebases onto origin/main (a conflict stops it).
3. Checks the commit subjects: conventional, no merges, no WIP or fixup commits. Then that the
   branch doesn't undo commits already on main ([Stale copies](#stale-copies)).
4. Runs `pnpm check` (and `pnpm lint` when shared exports or the lint setup changed), the unit
   tests of the touched packages and their dependents (`test:coverage`), the desktop app's e2e
   (`desktop-e2e`, when the diff changes what the app ships: apps/desktop, the web app, core or
   client; `touchesDesktop` in `land-logic.ts`) and the e2e specs the diff can break
   ([Which specs](#which-specs-run)).
5. Waits for the release freeze to go (`--gate-fix` pushes through it: for a fix of a red main or
   the release's red gate).
6. Fast-forwards main. If main moved meanwhile: rebase, rerun what overlaps, try again.
7. Waits for main's CI on the pushed commit.
8. Files a task for a red `e2e` on main's newest commit if it has none yet
   (`ensydo-ship main-red`), with a note in the summary; a certain culprit gets reverted
   ([auto-revert](release-gates.md#auto-revert)). A `--gate-fix` landing marks its commits with
   the status `land/gate-fix`, so they're never auto-reverted.

**Where the checks run:** all on the CI runners in one dispatch while the large runner is online
(CI's check with the whole-repo lint, every package's unit tests; `runners.ts` tells from the
recent jobs' runners). While it's off, or with `--local`: check, lint and unit locally and only the
e2e on the runners.

**Fail fast:** before it takes a ticket in the land queue, dev/land runs the root `pnpm check`
(svelte-check in full, no `--incremental`) and the touched packages' unit tests locally, even
though the runners run them again: a check-red branch stops there and never holds the queue or
turns a batch red. `--no-precheck` skips it (workflow-only changes). On the runners, check and unit
run beside the e2e, and once one of them is red the e2e (and motion) checks stop as `stopped`
(`--fail-fast`, dev-check.yaml's `fail_fast`): a check-red landing or batch is red in a few
minutes instead of ~17, and a batch's bisect then probes only the red checks; what then lands as a
batch runs the stopped e2e first (red or untold: everyone lands alone).

**The whole suite in two shards:** a landing that runs the whole e2e suite (or 40+ spec files)
splits it over two runner jobs (`--shards 2`, dev-check.yaml's `e2e-2` job runs Playwright's shard
2/2); remote-check adds their results up into one `e2e` result.

**A red e2e test** runs again on the commit and on main's in one dispatch: green again it was
flaky and doesn't stop the landing (a note says so); red on main's commit too it's main's and
doesn't stop it either. **Red twice is ours:** a test green on the recheck that was red in an
earlier landing check of the same branch (or of a batch member's on this machine, within a day;
`~/.cache/land/reds.json`) stops the landing. **Why:** a change can break a test only under the
whole suite's load; green alone each time, the recheck would let it through and turn main red. In a
batch such a test can't be bisected (green alone on every prefix): everyone lands alone.

**Options:** `--gate-fix`, `--no-e2e`, `--no-queue` (don't wait in the land queue), `--local`,
`--no-precheck` (no local check and unit before the queue), `--no-ci` (don't wait for CI), `--dry`
(everything but the push to main), `--freeze-wait <min>` (default 180), `--park-after <min>`
(default 90; 0: wait in the queue as long as it takes), `--allow-revert <sha>` (the landing may undo
that commit on main; repeatable).

## The squash

The public history starts from one commit with main's exact tree: the history before it stays in
a private archive. Its message ends with a `Squashed-from: <old main>` trailer, and the commit after
it carries what the old history used to give:

- **Build numbers** (`dev/build-number`: the Android versionCode, the image's `BUILD`, the release's
  `ensydo-build:`) are the commit count plus `dev/build-offset`, so they keep going up and Play
  takes the next bundle.
- **The site's changelog** reads the releases before the squash from
  `apps/site/src/changelog-archive.json` (`withArchive` in `packages/release/src/changelog.ts`).
- **The land queue and the release hold** keep their state as statuses on the new root.

A branch cut from the old history shares no commit with the new main. dev/land's rebase sees the
trailer and runs `git rebase --onto origin/main <old main>`, the same rebase as before the squash
(`packages/release/src/squash.ts`). By hand: the same command, with the old main from
`git log -1 --format=%B $(git rev-list --max-parents=0 origin/main)`.

## Stale copies

A landing whose files are an older main's undoes everything main got since in those files, and
every check passes because the old code is self-consistent. It happens with a squash by
`git reset --soft origin/main` in a worktree cut from an older main: the commit sits on main's
newest commit, so its merge-base is main and nothing looks behind. dev/land stops such a branch
(`land-revert.ts`): for each commit on main of the last 14 days that touched a file the branch
changes, it checks whether the branch puts back what that commit changed, hunk by hunk: the
branch's version holds the commit's old lines (with their context) again, no longer its new ones,
and the branch itself removed at least 80% of the lines the commit added there (or deleted a file
it created, unless the branch moves it). A file back byte for byte as before the commit counts too.
The commit is reported when that's so in two files or more, for at least half of its hunks there,
and with a restored file, three hunks or half of its changed lines; or when a restored file alone
is half of its changed lines. The stop lists the commits and their files above the `LAND RED` line.

What still lands: rebased work (a rebase applies the branch's changes on top of main's), editing a
few lines of a block another commit added, deleting a function another commit added (one file),
moving its files, setting back one toggle of a big commit, cleaning up a few of its lines,
reformatting, a later step of the same task (the same task code in the subject), and a meant
revert: a commit message that names the commit (`git revert`'s "This reverts commit <sha>.", a
`Reverts: <sha>` line, any 7+ hex digits of it) or `dev/land --allow-revert <sha>`. Landing a
reverted commit again undoes its revert: name the commit it reverted ("Relands <sha>"). Checked on
main's 300 commits before it: the stale copy of 2026-11-30 (bfabbecb undoing 0dd39a15) is the only
stop. If the check can't run (a diff past git's output buffer), dev/land notes it and goes on.

**Exits** (`EXIT` in `land-logic.ts`):

| Exit | Meaning                                                                                       |
| ---- | --------------------------------------------------------------------------------------------- |
| 0    | On main (and CI green, unless `--no-ci`)                                                      |
| 1    | A check is red (subjects, `pnpm check`, lint, unit tests, e2e); main untouched                |
| 2    | The worktree isn't ready (not a branch, not clean, a rebase going, a conflict, nothing to do) |
| 3    | The e2e check couldn't run (refused, preempted every time, no results); main untouched        |
| 4    | main kept moving, or the push failed                                                          |
| 5    | On main, but its CI went red there: fix it now                                                |
| 6    | The release freeze didn't lift within `--freeze-wait`                                         |
| 7    | `LAND WAITING`: parked in the land queue before a 2 h command limit: run dev/land again now   |

## The land queue

dev/land's runner checks wait their turn: one landing's check on the runners at a time, across
all machines, first come first served (`land-queue.ts`).

- Tickets are commit statuses `land-queue/…` on the repo's first commit, with a heartbeat each
  minute. A dead dev/land drops out after 5 min.
- While waiting, dev/land prints its position and an ETA (~15 min per landing ahead), again every
  10 min.
- **Long waits park:** a dev/land still waiting for its turn `--park-after` min (90) after it
  started ends with `LAND WAITING: run dev/land again now (keeps your place)` and exit 7, so a
  2 h command limit doesn't kill it. Its ticket stays `pending` with a fresh row: run dev/land
  again right away (same worktree and branch) and it's back in its place.
- A dev/land re-run within 30 min of its earlier run's last beat (parked, or killed in the queue)
  keeps that run's place (same branch on the same host). It goes to the queue at once, without the
  local precheck (the earlier run passed it; the runners check everything), **as long as the
  branch's change is the one that passed it** (its patch-id, `~/.cache/land/prechecked/`): after a
  conflict resolved by hand or a new commit the precheck runs again. **Why:** a hand-resolved
  conflict can leave the branch red (unused imports) and would otherwise reach the runners
  unchecked. It never goes ahead of the queue's current head: if its old place is (its ticket went
  dead and the next one took the turn), it goes right behind the head and the gate fixes there. A
  batch that took the earlier run lands the re-run too. `MAX_HOLD` (6 h) counts from the re-run's
  own start (`came=`), so a landing restarted three times doesn't drop out.
- **Gate fixes go first:** a `dev/land --gate-fix` ticket takes the place right behind the queue's
  head (and behind gate fixes already there), so it checks as soon as the running check ends. It
  never preempts that check and is never batched (a batch's head takes nobody from behind it). It
  writes a `since=` just after the head's, so old `land.ts` copies see the same order
  (`gateSince`); a ticket that came in the same second as the head stays ahead of it. **Why:** a
  red main or a red release gate blocks everyone behind it.
- `--no-queue` skips the queue altogether (rarely needed: `--gate-fix` already goes first).
- **Landing checks first:** an ad-hoc `dev/remote-check` waits (before taking a slot, at most
  3 h) while the land queue has tickets; dev/land's own checks don't wait.
- Landings on old `land.ts` copies just land alone.

### The merge train

While the head's check runs, the landing second in line checks its own commits picked onto the
head's commit, on a free runner (`land-train.ts`). **Why:** one landing at a time would leave a
runner idle while the head's check runs.

- The head says which commit it checks in its ticket (`checking=<sha>`) and, when it leaves green,
  which commit it pushes next (`pushing=<sha>` in its done row).
- **Head green, its commit on main, ours green on top of it:** that was a check of exactly what we
  push (a fast-forward of main), so we push without another check (`checked on top of <head>
while it checked (merge train)` in the summary). At our turn we wait for the head's push to show
  on main (up to 10 min) and for our check ahead to end. Meanwhile our ticket says `checking=` our
  commit, so the next one checks on top of ours.
- **Red ahead, same tree at our turn:** when our check ahead came back red and, at our turn, the
  commit we'd check has the same tree with the same checks (the head landed as we assumed), that
  red is our check's result: no second full run, straight to the red tests' recheck (or the stop
  for a red check or unit).
- **A red head stops the train:** once the head's own check is red it clears `checking=` before
  its red tests' recheck, so the follower drops its check on top of the red commit and its runner
  is free for the recheck. The cost: when the head's red was flaky and it lands after all, the
  follower checks at its turn instead of pushing on its check ahead.
- **Anything else** (the head red or stopped, main at another commit, our check ahead not green, a
  batch took us, the branch got a commit or edits since, the release freeze holding the head's
  push: we don't hold the queue's head through a freeze, a gate fix may be waiting behind us): it's
  dropped (`merge train: dropped our check on top of …: <why>`), its run is cancelled, and we check
  at our turn as before (with the red-test recheck).
- Only the second in line checks ahead: at most one such check at a time. A head whose red cost
  us one (a gate fix coming back) gets no second one. Gate fixes and batches work as before: a
  gate fix that takes the place behind the head becomes the one that checks ahead.
- It needs the checks on the runners (large runner online) and isn't used for the re-check after
  main moved. Landings on old `land.ts` copies neither say what they check nor check ahead.
- **The off switch:** `TRAIN = false` in `land-train.ts`, or `LAND_TRAIN=0 dev/land` for one
  landing.
- Stopping `dev/remote-check` (SIGTERM, Ctrl-C) cancels its run on Gitea; that's how a dropped
  check ahead frees its runner.

### Batches

Waiting landings offer their commit. When a landing's turn comes it stacks the waiting ones behind
it on origin/main (queue order, up to `MAX_BATCH`) and checks the stack in one dispatch.

**One at a time for now:** `MAX_BATCH = 1` and `TINY_PAIR = true` in `land-queue.ts`, the one
place to change it (raise it to 3–4 once landing checks run mostly green). **Why:** while many
landing checks are red, bisecting big batches is slower than checking each landing alone. Every
landing is checked alone, except two tiny ones together: a tiny landing (`isTiny`: ≤ 50 changed
lines, or tests and docs only) says so in its ticket and offers its commit; a tiny head takes one
tiny ticket behind it.

- **Green:** it pushes the stack, and every member's dev/land ends `LAND OK: … in a batch (…)`.
- **Red** (`land-bisect.ts`): it runs only the red parts (red `check`/`unit`, the e2e tests red
  after the recheck) on the stack's prefixes (ours, ours + the first member, …), halving, one
  dispatch each (at most 2/3/4 for batches of 2/4/8).
  - The member that broke it checks alone, and the rest land as a batch without it.
  - If the head's own commits broke it, its dev/land ends red and the members go back to the
    queue, free to batch again.
  - Red on main's commit too, or green on the whole stack again (flaky): the batch lands.
  - When the bisect can't tell (a probe can't run, two broke it), everyone in it checks alone in
    queue order.
- A member that doesn't apply on the stack checks alone.

Tell-tale lines: `land queue: in the batch of …`, `bisect: <k> of <n> (…): red/green, <url>`,
`out of the batch, landing alone (…)`, `out of the batch, still offering to the next one (…)`.

## Which specs run

`dev/affected-specs --why` prints the selection dev/land uses:

- the specs that ran the changed lines (the e2e coverage map, built nightly from the whole suite
  by `coverage-map.yaml` and published as the pre-release `e2e-coverage`),
- specs holding a string, test id or i18n message the diff changes,
- specs using a changed e2e helper,
- for global CSS: the specs that rendered what a changed rule's selector names, or a changed
  custom property's users (paint-only changes: those of them that look at pixels or styles;
  `affected-css.ts`),
- the whole suite for what the map can't place: dependencies, build and test setup, the page
  shell, CSS on html/body/bare elements or Tailwind's directives, the server, service-worker code.

## Remote checks

`dev/remote-check [--before base] [--repeat N] [--shards 2] [--fail-fast] <checks…>` runs checks
for your pushed branch commit on the CI runners (`.gitea/workflows/dev-check.yaml`,
`dev/dev-check.sh`), waits, prints each check's red and flaky tests and the before/after table,
and exits non-zero on red. `dev/remote-check --help` has the options and exits.

Checks:

- `check`, `unit`
- `e2e:<spec>,<spec>…`
- `motion[:<spec>,…]`
- `android` (the emulator gate)
- `android-unit` (Robolectric tests; CI runs them when apps/android changed,
  [apps/android/README.md](../apps/android/README.md))
- `desktop-e2e` (apps/desktop's Playwright tests on its build, in the e2e test image)

How it behaves:

- It writes no commit status.
- It refuses a release's commit: dispatch only your own branch's commit.
- It waits for running releases (not for `e2e-main.yaml`'s runs on main's tip) and, for a commit
  on main, for the release freeze (a branch commit such as a gate fix runs during the freeze).
- A release that starts meanwhile preempts it; it starts again after.
- It holds one of 4 slots across all machines while the large runner is online, 2 while it's off
  (`REMOTE_CHECK_SLOT_COUNT` overrides).
- It waits while the land queue has tickets (above).
