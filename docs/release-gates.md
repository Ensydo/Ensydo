# After the push: CI, e2e on main, release gates

What runs on `main` after a landing and what a release checks. The rules of use are in
[AGENTS.md](../AGENTS.md) (Testing and releases); how a change gets to main is in
[landing.md](landing.md); the release run's steps after the gates (tag, images, deploy,
migrations) are in [deploy/README.md](../deploy/README.md#releases). The workflows are in
`.gitea/workflows/`.

The code is `packages/release/src/`: `ship.ts`, `release-pick.ts`, `steps.ts`, `main-e2e.ts`,
`main-e2e-logic.ts`, `main-red.ts`, `auto-revert.ts`, `quarantine.ts`, `release-hold.ts`.

## Every push to main

- CI (`ci.yaml`) runs `pnpm check`, `pnpm test:coverage`, `pnpm audit` and builds the images
  `ensydo:sha-<commit>` / `ensydo-backup:sha-<commit>` once; a dev instance can run them (bleeding
  edge, may break).
- CI's image job also starts `motion.yaml` (commit status `motion`) and `e2e-main.yaml` (commit
  status `e2e`). Neither gates anything at push time, but a red one on main is a release blocker
  found early: fix it first.
- The push's `motion` runs only what the push can reach since the last pass (the scenarios of a
  surface only it touched, the e2e-motion specs it changed or that name that surface; anything
  shared runs it all: `motion-gating.ts`). The whole motion:check runs every night on main's newest
  commit with an image (`motion-nightly.yaml`, status `motion-nightly`): while that's red, no commit
  from the red one on is released.

## e2e on main's newest commit

`e2e-main.yaml`, `main-e2e.ts`. CI's image job starts it after every push, release.yaml's last job
once more after a release. It runs the whole suite on the commit's image, as the gate runs it
(`dev/gate.sh`), and writes the commit status `e2e`. A release of a commit that passed skips its
e2e gate; `ensydo-ship next` doesn't release a red commit.

**When it runs:**

- One run at a time. Pushes during a run get one run, on the newest commit, after it (the ones in
  between are skipped).
- Not for a commit with an `e2e` result already (passed, carried over from an unchanged commit
  like the gate's, or red).
- Not while a release run is queued or running, and a release that starts meanwhile stops it (no
  status; the release's last job starts it again). During a release freeze it runs on the gate
  fixes (that tells whether a fix made e2e green, and the next release skips e2e then).
- Dev checks (dev/land's, remote-check's, the nightly coverage map) don't stop for it, nor it for
  them once it runs. Before it takes a runner it waits while dev/land's queue has a live ticket (at
  most 30 min, then it goes anyway; not on a one-slot runner), and so does motion.yaml's push-time
  run.
- Never beside an Android emulator on one host: it waits for one before starting
  (`dev/e2e-main.sh host-wait`), and an emulator that comes after waits for it (visual's android,
  dev-check's android: `e2e-wait`).

**On red** (red in the full run and again alone):

- It runs the red tests' specs on the CI images (`ensydo:sha-<commit>`) of the commits since the
  last green `e2e`: the tip again (green there: flaky, no commit named), the last green (red there
  too: not a commit since), then halves of the pushes between.
- Only a push's last commit has an image, so a push of several commits is named as a whole,
  without those that change nothing e2e sees.
- The status says it (`e2e red on the image: 1 test since <commit> (<subject>)`), the `e2e` job's
  log has the result line `E2E-MAIN-RESULT {json}`, the run's artifact the logs.
- `ensydo-ship main-red` (`main-red.ts`) turns the result into a task in the project's task list
  ("e2e red on main: <tests> since <commit>", with the commit, its subject's tasks and the tries),
  since the runners can't write to the encrypted list. One task per red; later runs comment on it.
  A certain culprit is reverted ([Auto-revert](#auto-revert)).
- Couldn't test (no image, the stack, out of memory, a timeout, no emulator slot for 40 min):
  status `error`, which doesn't block a release (it runs e2e itself then).

### Auto-revert

The commit that turns main red is reverted instead of fixed forward. `ensydo-ship main-red` hands
each red result to `auto-revert.ts` after it filed or updated the main-red task. It reverts the
culprit only when all of these hold (`auto-revert-logic.ts` `decide`, `main-e2e-logic.ts`
`certain`; unit tested in `auto-revert.test.ts`):

- **Certain:** a `break` naming one commit, red on its own image twice (the suite's run counts once
  when it's the tip; below the tip the bisect tries it once more after it named it, `main-e2e.ts`),
  never green there, and its first parent tried green and never red. A flake, an `old` red, a
  bisect that stopped or a push of several commits is never reverted.
- **Not a gate fix:** no `land/gate-fix` status on it (dev/land `--gate-fix` sets it on what it
  lands, so the reverts themselves are never reverted either), not a revert, no "gate fix" in its
  message, and none of its tasks is a main-red task.
- **Once per task without a person:** its subject names a task, and that task has no earlier
  auto-revert comment ("Auto-reverted by ensydo-ship main-red") without a comment by a person
  after it.
- **No migration:** a commit that changes `apps/server/migrations/` is never reverted (a dev
  instance may have run it: a revert could lose data).
- Still on main, nothing on main since names the main-red task or reverts it, no `auto-revert`
  status on it (pending within 3 h: its landing refreshes it before every dev/land try; success; or
  failure: a failed one isn't tried again), no landing of it running on this machine (its pid in
  `~/ensydo-revert-logs/<sha>.json`), and `ENSYDO_AUTO_REVERT` isn't `off`. It claims the culprit
  with a `pending` status naming its run and goes on only if that's still the newest one, so two
  runs (several machines, several dev/lands ending together) never both revert.

Then it commits `revert: <subject> (<tasks>, <main-red task>)` in a worktree of origin/main, sets
`auto-revert` pending on the culprit, comments on the main-red task and lands in the background
(`auto-revert.ts land`, log `~/ensydo-revert-logs/<sha>.log`): `dev/land --gate-fix`, again after
`LAND WAITING` or a moving main, and once more after a red check (load or another landing's red).
Landed: status success, each task reopened and told what broke and how to bring the change back;
the main-red task gets a comment and is done once e2e on main is green on a commit with the revert.
Not landed (a red check, a conflict): status failure, a comment on the main-red task, the worktree
kept; a person fixes it forward. Every "not reverted" says why once on the main-red task
(`Auto-revert of <sha>: not done, …`).

**Proof and tests:** `plan`, `Bisect` and the words are unit tested (`main-e2e.test.ts`). A
throwaway branch named `test-e2e-main-…` runs through the whole path as if it were main (CI
dispatched on it with `?ref=` the branch; input `preempt_on: dev-check` makes a dev check stand in
for a release); never a real break on main.

## Which commit `ensydo-ship next` releases

**Safe to land is not safe to release:** landing is fast, releases must be solid.

- Not main's tip, but the newest commit since the last release that passed everything main ran on
  it: `CI / …`, `e2e` from e2e-main.yaml, `motion`, and any `visual`, `android`, `motion-nightly`,
  `a11y-nightly` or `Android unit` status, all green (only a push's last commit gets these),
- not after a red `motion-nightly` or `a11y-nightly` that no newer night of it passed,
- with no open main-red task whose break it contains,
- and no open feedback item filed since it landed (not a design question; dated by its first
  comment, as the CLI gives no creation time).

It prints why each newer commit doesn't qualify. When none does it releases nothing (exit 0,
`nothing to release: no commit … qualifies yet`), never the tip as a fallback. `ensydo-ship
<commit>` is the override (only the release run's own checks). Logic and tests: `release-pick.ts`.

## The release run

`ensydo-ship next` starts one run of `release.yaml`: the CI check, then the gates on the commit's
image. Each gate is a commit status. A gate is skipped for a commit that already passed (or it
waits for the commit's push-time run), and for one that changed nothing the gate sees since a
commit that passed it: it takes that pass over (`carry` in `steps.ts`, also `motion` on push).
What a gate can't see is listed in `UNSEEN` there; everything else counts, so a new folder no gate
sees (another app, more tooling) goes on that list.

- **`e2e`**: the full suite (`e2e.yaml`, runners labelled `motion`), one worker per CPU of the
  job's own share (its container's CPU quota, `dev/job-cpus.sh`; 3-8, or the free cores on a runner
  without a quota), with the browsers' container capped at that share and the servers lower, so
  its speed hardly depends on what else the host runs.
- **`visual`** (`visual.yaml`), three jobs side by side: `pnpm motion:check` in 2 shards
  (`motion.yaml`, runners labelled `motion`), `pnpm screenshots` (clippedEdges and the
  accessibility check, below), and `e2e-motion/card-frames.spec.ts` in the Android emulator
  (`dev/android-smoke.sh`, runner labelled `emulator`). The emulator runs only when the motion
  runtime, the Android app's WebView setup or its own harness changed since its last pass (status
  `android`), after a red one, and weekly (`android-weekly.yaml`); otherwise it counts as passed
  (`motion-gating.ts` ANDROID_SEES).
- **`desktop-e2e`** (release.yaml's own job, every release, ~3 min): apps/desktop's Playwright
  tests on its build; red stops the release before the tag. **Why:** nothing else runs them, and
  they once went red unnoticed.
- **Accessibility:** `pnpm screenshots` runs axe-core (WCAG 2.2 A/AA rules,
  `apps/web/e2e-screenshots/axe.ts`) on the main screens (sign-in, Today, a list, the board, the
  calendar, task details, search, habits, settings), desktop and phone, light and dark (all rules
  in light, contrast in dark too). Serious and critical findings fail it, so `visual` is red;
  minor and moderate ones are listed in the job log and on the contact sheet. Every screen
  (`AXE=all`, ~9 min more) runs nightly on main's newest image (`a11y-nightly.yaml`, status
  `a11y-nightly`; a red one holds releases back like a red `motion-nightly`), not in `dev/land`. A
  finding that can't be fixed at once goes into `KNOWN` in axe.ts with its task.
- The Flatpak's check in GNOME and KDE ([apps/desktop/flatpak/README.md](../apps/desktop/flatpak/README.md))
  runs nightly instead (`flatpak.yaml`, ~20 min, `--privileged` on a `large` runner): the newest
  release's bundle updated to main's. It gates nothing.

What failed runs again alone; only what fails there too stops the release (the rest counts as
flaky). Then the tag `vX.Y.Z`, the image re-tag, the APK, extensions and CLI; deploying is
`ensydo-ship deploy` ([deploy/README.md](../deploy/README.md#releases)).

## Versions and notes

The release's version comes from the conventional commits since the last tag: `feat` → minor,
otherwise patch; breaking → minor before 1.0, major after. Its notes list Features / Fixes /
Performance, the rest as a count (`conventional.ts`).

## Quarantine

`apps/web/e2e/quarantine.json`, `quarantine.ts`; `dev/gate.sh` runs the Playwright gates.

- A test that flaked in the newest release run and in another within 7 days goes on the list.
  ensydo-ship adds it, with a task "Flaky test: …", in a `test(e2e): quarantine …` commit on main.
- It still runs and reports, but its failure (also alone) no longer stops a release; the status
  says "N quarantined red". Its fix's commit removes the entry.
- More than 10 entries and the gates ignore the list.
- `DRY=1 ensydo-ship next` prints the list and what it would add.
- Only release runs count, not main's tip runs. **Why:** those are 5–10× as many (a test flaking
  once in 30 runs would go in within a day, and past 10 entries the whole list is ignored), they
  run beside dev checks and CI's jobs (more load flakes than a release sees), and they gate
  nothing. A tip run's red that isn't one is named flaky by its bisect instead, in its task.

## Release hold

While releases are held, `ensydo-ship next`, `<commit>` and `deploy` refuse with exit 8 on every
machine. The hold is a commit status `release-hold` on the repo's first commit
(`release-hold.ts`); they also refuse when the Git host can't be read. `ensydo-ship hold <why>`
sets it, `ensydo-ship hold` shows it, `ensydo-ship resume` lifts it, and `--ignore-hold` overrides
it for one run.
