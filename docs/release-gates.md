# CI and release gates

What GitHub Actions run on a pull request, on `main` and in a release. The rules of use are in
[AGENTS.md](../AGENTS.md) (Testing and releases); how a change gets to main is in
[landing.md](landing.md); the release run's steps after the gates (draft, files, images, publish, migrations) are
in [deploy/README.md](../deploy/README.md#releases). The workflows are in
`.github/workflows/`: `ci.yml`, `nightly.yml`, `release.yml` and `android-unit.yml`; each one's
header says what it runs and why. `image.yml` (by hand) builds the app image of a branch without a
pull request, as CI's `image` job does, for running that branch's server elsewhere.

## Pull requests and the merge queue

`ci.yml` runs on every pull request, on its merge-queue group (the PR rebased onto main) and on
main's pushes. Main's ruleset requires one check, `gate`, which is red when any part it waits for
is (`packages/release/src/pr-gates.ts` `verdict`). Its `plan` job decides from the diff alone
(`pr-gates.ts`, which writes its reasons into the run's summary):

- **A draft pull request runs nothing** (stacked pull requests open as drafts until their base lands): CI, rust.yml, api.yml and android-unit.yml skip their jobs on a draft, and `gate` is red ("draft: mark ready to run CI"). Marking it ready (`ready_for_review`) starts the run. A newer push to a pull request stops its older run; main's runs finish.
- **Always:** the commit messages, the public-tree guard (`dev/public-check`), `pnpm check`, the
  unit and server tests with coverage, `pnpm audit`, the Rust server's tests, clippy and
  `cargo deny` (`test-rust-server`), the site, the images, the self-hosting check
  (`dev/selfhost-smoke.sh`) and the desktop app's e2e.
- **The e2e specs the diff can break** ([which](landing.md#which-e2e-specs-a-pull-request-runs)),
  in 1, 2, 4 or 8 shards; the whole suite when the diff reaches everything (dependencies, build
  setup, ci.yml itself).
- **The screenshots** (every main screen, `clippedEdges`, axe-core) when something they see
  changed; **motion:check**'s push set (the smoke scenarios and conformance specs, or one surface's
  scenarios; `motion-gating.ts`); **the Android emulator's** layer checks (`dev/android-smoke.sh`)
  when the motion runtime or the check's own harness changed
  (`ANDROID_SEES`); **the kernel's tests** (`kernel-tests`: `pnpm --filter @ensydo/kernel test`
  on a build of the kernel's WASM, [crates/docs/wasm-shim.md](../crates/docs/wasm-shim.md)) when
  `packages/kernel`, `packages/test-support` or `crates/` (but the Rust server) changed
  (`KERNEL_TESTS_SEE`), and with them the native screens' scale check (`screens-scale`); **the Rust workspace's** rustfmt, clippy and tests
  (`rust-lint`, `rust-test`; the server's are `test-rust-server`'s) when `crates/` or the
  migrations changed (`RUST_SEES`), so the merge queue checks them on the group's commit; **the native Android app's** unit tests, APK and emulator smoke
  (`native-app.yml`, called by ci.yml's `native`: `core` makes the Rust core's Kotlin bindings and
  its library for the tests' machine first; then `unit` (three test processes) and `apk` side by
  side, `apk` building the Rust core for Android beside R8; and `smoke`, `smoke-attachments` and
  `smoke-words`, each on an emulator of its own, once the APK is there) when what they build from changed (`NATIVE_SEES`, derived from the build graphs
  in `native-sees.ts`: the crates the core, the server and the CLI's kernel build from in `cargo
metadata`, kept current by `rust-lint`'s `native-sees --check`; the Gradle build; the CLI's
  packages). What each check can't see is listed in `UNSEEN` (`unseen.ts`); a path not on
  that list counts, so a new folder is checked until it's added there.
- **The e2e suite runs on the kernel:** the app image (`Dockerfile`: the Rust server and the web
  app, which always builds on the Rust kernel's WASM since eZLsZ4zG) is what `e2e` tests, so a
  change to the kernel or the Rust server runs the whole suite there (`SHIPPED_CRATES` in
  `affected.ts`). The Android, desktop and extension apps ship the same build (there's no other: their
  release jobs take release.yml's `kernel` WASM); the desktop
  e2e runs on it (ci.yml's `kernel` job builds its WASM). When the crates changed and in full
  runs, `e2e`'s shard 1 also restarts the servers between the two halves of
  `server-restart.spec.ts` (the data written before is there after, rNnIhgCz). Locally: the Rust
  server with `ENSYDO_STATIC_DIR` at the build, the compose file's settings, and `E2E_BASE_URL`
  (crates/AGENTS.md).
- **main's pushes check nothing the merge queue already passed.** The queue merges its group's
  commit as it is, so main's new head is the commit a merge-group run checked: when that run (or,
  with the queue bypassed, a pull request's run of the same tree) passed, `reuse` skips every job
  and `gate` passes on it. Only the `warm` jobs run, side by side: they write the caches
  pull requests read from main (theirs and the queue's stay under their own refs), and only those main doesn't have yet
  (`packages/release/src/cache-warm.ts`): the pnpm stores by the lockfile, the app image's build
  cache by the build's sources (`dev/build-sources.sh`), the Dockerfile and `crates/` (the web app's scope `image-web` reads, and `image-server`'s compiled dependencies: the image's Rust server and its web app build on runners of their own, the server outside Docker with CI's cargo profile ([decision](decisions/2026-12-16-ci-builds-the-server-with-its-own-profile.md)), and `image` puts them together; the release builds the server in Docker with the shipping profile), the site image's by its dependencies, and the native app's Gradle and Robolectric caches (`warm-native` runs native-app.yml's `core` and `unit` with `warm`, whose failure there only leaves them unsaved).
  Without such a run, the always-on part runs. A release doesn't
  wait for the `warm` jobs: a push run whose `gate` is green with only them left has passed
  (`onlyWarming` in `gh-release.ts`). For the checks of a given commit it waits up to 90 min.
- **`next`'s pushes get a fast run, never a gate** ([decision](decisions/2026-12-22-next-has-a-fast-run-of-its-own.md)).
  When several agents work at once they push to the branch `next`, and one of them lands it on main
  in batches, as pull requests with the full gate. A push to `next` runs the always-on part, the
  Rust workspace, `kernel-tests` (what the core hands the apps has size caps there), the native
  app's unit tests and its release APK on the emulator (R8 breaks things no unit test sees) and one shard of core e2e specs (`NEXT_SPECS` in
  `pr-gates.ts`), whatever it changed. One run at a time; pushes that
  wait collapse into the newest, so a green run stands for every commit before it. Its summary
  check is named `next`, not `gate`, and `gh-release.ts` counts only main's pushes. A commit that
  passed a full run started by hand on its branch, every job green at the first attempt, isn't run
  again when it's pushed to `next` as it is: `reuse` names that run in its log
  ([decision](decisions/next-trusts-a-full-run-of-the-same-commit.md)).
- **Run workflow on a branch** checks what the branch's whole diff can break, from where the branch
  left `next` (`packages/release/src/ci-mode.ts`); when that commit can't be told, everything. With
  `full` it checks everything, and it always does on `main`, `next` and a branch that gathers
  commits for main: one with `batch` or `landing` in its name (`cloud/<task>-batch9`), or `land` as
  a part of it (`cloud/<task>-land7`)
  ([decision](decisions/a-branch-runs-the-tests-its-changes-reach.md)).
- **The merge queue skips what the pull request already tested.** A green pull-request run ends its
  `gate` by uploading the artifact `ci-pass-<tree>` (the tree hash of what it tested). The merge
  group's `reuse` job (`packages/release/src/same-tree.ts`) looks for it: when the group's tree is
  the same and that marker's run is this pull request's latest head, from this repo, completed and
  green, every other job skips and `gate` passes on it. A different tree (main moved on), a fork,
  an older head or a run that went red afterwards runs the full plan. The commits themselves are
  never taken from that run: the queue's rebase gives them a new committer, so `reuse` always runs
  `public-check --commits` on the group's (and main's push's) range, and a hit fails `gate`.
- **Secrets** (`dev/public-check`, in the `pre-push` hook and CI's `Public tree` step): gitleaks
  scans the files and every commit of the range as that commit left them, since a secret that a
  later commit removes is still public. Its rules and exceptions are `.gitleaks.toml`: the default
  ones, our own keys and database URLs with a password. Tests are scanned too: a made-up secret in
  one is a counting sequence (`0123456789abcdef…`). A false find that is already pushed gets an
  exception there, as narrow as it can be (a value or a rule, not a folder). A new rule gets a case
  in `dev/public-check-selftest`, which CI runs first. The hook needs gitleaks on the PATH
  (`dev/install-gitleaks <dir>`) or Docker; without either only CI scans, after the push.
- **The e2e test image** (`dev/e2e.Dockerfile`) is built once per run by the `test-image` job and
  handed to the e2e, screenshots, motion, perf and coverage jobs as an artifact, without
  Playwright's base image, which each of them pulls from its registry while the artifacts download
  (`dev/test-image.sh`).
- **Shards split by measured time.** Every full run (`full`, the nightly) writes `e2e-timings.json`
  from its e2e and motion logs (the `timings` job, `packages/release/src/shards.ts`); later runs
  find it in main's cache or main's newest run and `dev/gate.sh` gives each shard an equal share
  of test time (`--test-list`) instead of Playwright's split by count. Tests without a timing
  count as the median; without a file the split is Playwright's own.

The emulator's checks run in 8 shards, a runner each. To chase one of them on a branch, Run
workflow on `ci.yml` with `only` = `android` (the image and the emulator alone, ~15 min), and
`android_grep` / `android_repeat` for one scenario several times; a shard with a red or flaky
test keeps its `motion-results` as the run's artifact (`android-results-<shard>`; what each failed
pass left, with the phone's log, is in its `failed/`). The e2e, motion and screenshot jobs do the same:
what failed before the rerun alone is in the artifact's `first-run/`.

`android-unit.yml` runs the watch app's and the shared module's Robolectric tests when `apps/android` changed
([apps/android/README.md](../apps/android/README.md)). A green pull-request run leaves
`android-unit-pass-<key>` (apps/android's tree, the workflow and the lockfile); main's push with the
same key skips the tests, once main has their Gradle and pnpm caches.

## Every night

- `ci.yml`'s schedule runs everything on main's newest commit: the whole e2e suite, all of
  motion:check (the bug guards too), the screenshots with axe on every screen, the emulator, the
  perf budgets, the update from the last two releases
  ([below](#updating-while-in-use)), the e2e coverage map that pull requests select their specs with and the shard
  timings. Pull requests take both from main's Actions cache, or else from the newest run on main
  that made them (a nightly started by hand counts too, `dev/ci-main-artifact.sh`).
- GitHub's cron is best effort: after the repo went public (2026-12-11) `ci.yml`'s and
  `nightly.yml`'s schedules didn't fire at all and `release.yml`'s about once a day (hBz906fJ).
  GitHub runs a schedule as whoever last changed its cron line; a person's commit that changes it
  restarts it. As a fallback a maintainer's scheduler outside GitHub dispatches both on main each
  morning when no night ran since the day before. A night dispatched on main counts like a
  scheduled one: for the coverage map, `dev/affected-specs` and `NIGHTLY_HOLDS` (which therefore
  names only workflows that run nothing but nights).
- `nightly.yml`: the fuzz (property) tests with thousands of cases, the sync simulation with many
  seeds, the real clients together ([development.md](development.md#the-real-clients-together)),
  a random user of the native Android app and the app killed at any moment
  ([apps/android/native/monkey/README.md](../apps/android/native/monkey/README.md)), a random user
  of the web app on a computer and on a phone, three devices at random in the same tasks
  ([how](development.md#a-random-user-of-the-web-app)), the browser extension in Chromium and Firefox
  ([apps/extension/README.md](../apps/extension/README.md#check)), and the Flatpak's check in GNOME and KDE
  ([apps/desktop/flatpak/README.md](../apps/desktop/flatpak/README.md)). A red run shows in
  Actions only; it opens no GitHub issue.
- A red nightly is a release blocker found early: fix it first. A red night (scheduled, or
  dispatched on main) of a workflow named in the repo variable `NIGHTLY_HOLDS` holds back every commit it ran on.

## The release run

`release.yml` (`packages/release/src/gh-release.ts`), on the clock (every 3 h while the repo
variable `RELEASE_SCHEDULE` is `on`) or by hand:

- **Which commit:** main's newest commit since the last release whose own runs (CI on its push and
  its merge-queue run: check, unit, the image, the affected e2e, screenshots, motion, desktop e2e)
  all passed and that no red nightly in `NIGHTLY_HOLDS` holds back. When none qualifies, the run
  ends there and releases nothing; main's tip is never released as a fallback. Run workflow with a
  commit releases that one once its CI is green. The iPhone app's run (`ios.yml`) neither holds a
  release up nor stops one while no release carries that app (`NOT_IN_RELEASE`); the log names it
  when it isn't green.
- **Its own gates:** the whole e2e suite on the commit's image except the tests tagged `@visual`,
  in 4 shards split by measured time, and the website's pictures (`pnpm marketing:shots`) on the
  same image; the test container's image is built once for all of them (`test-image`). The
  `@visual` tests, the screenshots, motion, the emulator and the desktop e2e come from the commit's
  pull-request and merge-queue runs and from the nightly.
- **Then**, once every gate is green: the GitHub release as a draft that nobody sees, the APK
  and App Bundles, the CLI, the extensions, the Flatpak and the Windows installer onto it, the
  tag `vX.Y.Z`, the images on ghcr.io, and last the release published (and GitHub's latest);
  after it the rolling `extension` and Google Play's internal tracks
  ([deploy/README.md](../deploy/README.md#releases)). A run red before the tag leaves no tag, no
  image and no release, and the next run releases the next unreleased version; one that stopped
  after the tag is finished by the next run: no version is ever skipped.
- **The Android app** is the native one (`apps/android/native`, built by `android-native`), signed
  and attached by `android-sign`: servers offer phones the first `.apk` of the `vX.Y.Z` release, and
  Google Play gets its bundle. The `android` job builds the watch app (`apps/android/android/wear`).

What failed in a Playwright gate runs again alone; only what fails there too makes the gate red
(the rest counts as flaky; `dev/gate.sh`).

## Updating while in use

Releases go out several times a day, under open tabs and installed apps. The nightly's `releases`
job (`dev/releases-e2e.sh`, the specs in `apps/web/e2e-releases`) checks that with real releases:
for each of the last two it takes the server and the web app out of the public image and swaps them
with the commit's own at one address and one database. It covers typing, two devices, an upload, an
install or a start that the release cuts in half, both versions answering for a moment, going back
to the release before after this one wrote data, and the older web app on this commit's server
(sign in, edit, sync, share, attach). What a page does about a new version of one build is in
`e2e/update.spec.ts`, on every pull request that touches it.

Locally: two directories with `ensydo-server` and `public` in them (as in the image) as
`RELEASE_OLD` and `RELEASE_NEW`, an empty database as `E2E_DATABASE_URL`, a mailpit
(`E2E_MAILPIT_URL`, `RELEASES_SMTP_PORT`), then
`pnpm exec playwright test -c playwright.releases.config.ts --trace off` in `apps/web`.

## Accessibility

`pnpm screenshots` runs axe-core (WCAG 2.2 A/AA rules, `apps/web/e2e-screenshots/axe.ts`) on the
main screens (sign-in, Today, a list, the board, the calendar, task details, search, habits,
settings), desktop and phone, light and dark (all rules in light, contrast in dark too). Serious
and critical findings fail it; minor and moderate ones are listed in the job log and on the contact
sheet. Every screen (`AXE=all`) runs nightly. A finding that can't be fixed at once goes into
`KNOWN` in axe.ts with its task.

## Versions and notes

The release's version comes from the conventional commits since the last tag: `feat` → minor,
otherwise patch; breaking → minor before 1.0, major after. When main was rewritten under that
tag (a force-push that kept its content), it counts from the commit with the tag's tree, author
date and subject in its place (`Git.standIn`), so no version is skipped or used twice; when main
has neither, the release is refused. Its text on GitHub
(`release-notes.ts`) is for people: first where to get it (the site's download page and a line of
install steps per app), then Breaking changes / Features / Fixes / Performance without task codes,
then what only the native Android app gets, in a section of its own while it is an app beside the
main one (told by the paths a commit changes, `nativeOnly`; Google Play's notes for the main app
leave that section out, the native app's start with it), then
the internal changes (internal types and the maintainers' tooling scopes, except breaking ones,
which self-hosters and forks need) folded under them, and
last, folded too, the build's data for tools (the commit, the image, the oldest Android
the app runs on once it's the native one, `ensydo-android: <n>`, and `ensydo-build: <n>`).

## Quarantine

`apps/web/e2e/quarantine.json`, `quarantine.ts`; `dev/gate.sh` and `dev/android-smoke.sh` judge
the Playwright gates with it.

- A test that keeps flaking goes on the list by hand, with the task (or issue) to fix it.
- It still runs and reports, but its failure (also alone) no longer makes a gate red; the gate's
  log says "QUARANTINED". Its fix's commit removes the entry.
- More than 10 entries and the gates ignore the list, so a quarantine can't hide a broken suite.
