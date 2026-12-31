# Development: commands and tooling in depth

The details behind the Development section of [AGENTS.md](../AGENTS.md), which keeps the commands
and the rules. Landing is in [landing.md](landing.md), releases in
[release-gates.md](release-gates.md), the website in [site.md](site.md).

## Install

`pnpm install` installs everything (pnpm via corepack) and turns on the `commit-msg` hook
(`.githooks`). TypeScript is pinned to 6.0.x because SvelteKit 3, svelte-check and
typescript-eslint don't support 7 yet.

## pnpm dev, preview, build

- `pnpm db:up`: start the dev Postgres container (`dev/db.sh`).
- `pnpm dev`: Postgres, the API server (`dev/api.sh`: the Rust server through `cargo run`, env
  from `crates/ensydo-server/.env.development`, overridden by `crates/ensydo-server/.env`) and
  Vite together. Sign up with any email and password (no
  code needed: dev has no SMTP). Dev uses the `ensydo_dev` database at http://localhost:5173 (set `ENSYDO_APP_URL` in your
  environment to the address you open it at, e.g. a LAN address for a phone).
- `pnpm preview`: like `pnpm dev`, but port 5173 serves the production build (`vite preview`), so
  the service worker, offline mode and PWA install can be tested.
- `pnpm build`: SPA into `apps/web/build` (the server: `cargo build -p ensydo-server` in
  `crates/`).
- The web app runs on the Rust kernel's WASM (`crates/target/shim-pkg`, `@ensydo/kernel`'s
  `runtime-browser.ts`): `pnpm dev` and `pnpm build` build it first when the checkout has none
  (`crates/ensydo-wasm/shim/build.sh --app`, which needs the `wasm32-unknown-unknown` target and
  `wasm-bindgen-cli`: `crates/dev/wasm-bindgen-install.sh ~/.cargo/bin`). Rebuild it after a
  change in `crates/` (the same command). The web's unit tests and `pnpm check` read it too.
- The API runs migrations at startup (`crates/ensydo-server/migrations/`, built into the binary):
  `pnpm dev` applies a new migration file to `ensydo_dev` when it next starts the server; a
  release applies it to a server's database when the new version starts.

SvelteKit 3 notes: the Kit config lives in `apps/web/vite.config.ts` (no `svelte.config.js`), and
`$lib` is replaced by the `#lib` subpath import. shadcn-svelte components are added with
`npx shadcn-svelte@latest add <name>` in `apps/web` (it prompts; it needs a TTY).

### Dev ports

- **5173:** web dev server (`pnpm dev`/`pnpm preview`; `WEB_PORT` moves it; the API's
  `ENSYDO_APP_URL` must name the same address)
- **127.0.0.1:8787:** API dev server
- **127.0.0.1:55432:** Postgres (Docker container `ensydo-pg`)
- **4321:** the website (`pnpm --filter @ensydo/site dev`/`preview`; `ENSYDO_SITE_PORT` moves it)
- **127.0.0.1:4322:** the website's layout checks (`test:layout`; `SITE_TEST_PORT` moves it)

## pnpm check

Types (tsgo, svelte-check), ESLint, Prettier. `pnpm format` fixes formatting.

- **ESLint lints only the files changed against `origin/main`** (`dev/lint-changed.sh`, also
  `pnpm lint:changed`: committed on the branch, staged, unstaged, untracked; ~1 s and ~250 MB for
  a few files instead of ~20 s and ~1.1 GB, NTSfEEJm). CI lints the whole repo, and so does
  `pnpm lint` (also when the ESLint config, `package.json`, the lockfile or a tsconfig changed).
- A rule can fail on a file you didn't touch because of one you did (a changed type or export,
  e.g. `svelte/prefer-svelte-reactivity`): CI catches that on the push; run `pnpm lint` before
  landing a change to shared types or exports.
- ESLint, Prettier and svelte-check keep caches (`node_modules/.cache`, `.svelte-kit`), so the
  second run in a worktree takes ~12 s instead of ~35 s.
- The plain TypeScript checks use `tsgo` (`@typescript/native-preview`, the TypeScript 7 compiler,
  ~4× faster); svelte-check still uses TypeScript 6.
- Don't export types or functions from a `.svelte` file (`<script module>`) to import elsewhere:
  svelte-check's `--incremental` can't resolve named imports from `#lib/….svelte` and reports a
  false error. Put them in a `.ts` or `.svelte.ts` module (e.g. `#lib/new-task.ts`).

## Unit tests

`pnpm test`: unit and integration tests (Vitest). Server tests need Postgres running. The
server's own tests are Rust: `cargo test -p ensydo-server` in `crates/` (the integration tests
need Postgres); its TypeScript tests (`@ensydo/server-tests`, `crates/ensydo-server/ts-tests/`:
the migrations' data and the CLI against the server's binary, built first) run with
`pnpm --filter @ensydo/server-tests test`.
`pnpm test:coverage` is the same with the coverage floors (what CI runs).
In CI they run beside `pnpm check`, not after it (ci.yml): the server's in `test-rust-server`
(`cargo test`, clippy, the TS tests, cargo-deny), the web app's in two shards (`test-web`), every
other package's in `test-rest`. A shard's coverage is only part of the whole, so the shards write
vitest blob reports and `test-coverage` merges them and applies the floors.

- In the web app they run Svelte's server build, where `$effect`s don't run. A `*.client.test.ts`
  file runs the client build (vitest project `client`), for a rune module's effects
  (`$effect.root`, `flushSync`; e.g. `task-detail/edit-buffer.svelte.client.test.ts`).
- **Coverage floors:** the `thresholds` in each package's `vitest.config.ts`. Raise them to a whole
  point below what `test:coverage` prints (in CI, the web app's totals are in `test-coverage`,
  not the shards) when you've added tests.
  The web app's UI is covered mostly by e2e, so its floor counts the unit-test coverage of `.ts`
  modules only and is low (most of the rest needs a real DOM: drag, motion, navigation).
- **Property tests** (`*.property.test.ts`, [fast-check](https://fast-check.dev), u6vvre0Z):
  rules every input keeps, against random input, where hand-picked cases miss things: quick add's
  reading (`packages/kernel/test/quickadd.property.test.ts`), the merge laws of every record type and
  the text merge (`merge.property.test.ts`), markdown-lite, the editor's Markdown read back and the
  importers (`apps/web/src/lib/*.property.test.ts`). `fuzz()` from `@ensydo/test-support/fuzz` sets the
  runs: CI tries ~100 cases each on a fixed seed (milliseconds), `nightly.yml` thousands on
  a fresh seed every night (`FUZZ_RUNS=20000`). A red names its seed and path: replay it with
  `FUZZ_SEED=<seed> FUZZ_PATH=<path>`, fix, and add the case as an example to the file's own
  tests. Shapes a property leaves out for now say why and link their task. Whole sync runs have
  their own simulation (`packages/kernel/test/sync/simulation.test.ts`, nightly `sync-sim.yaml`).
- **Migrations keep the data:** `crates/ensydo-server/ts-tests/migration-data.test.ts` seeds real-shaped rows
  at version N-1, applies N and checks that every row and column value is still there, for every
  migration. A migration that adds a table or column also adds rows/values to its `SEED` (the
  coverage test fails otherwise); one that rewrites data on purpose asserts the result in
  `CHECKS`. Never add to `ACCEPTED_LOSS` (v0 resets only).
- **Every API route declares who may call it** in `crates/ensydo-server/fixtures/route-policies.json`
  (public with a reason, signed in, a person, an admin, the feedback readers; recent sign-in; a
  list's member or owner, the caller's own thing, a share's recipient). The server reads it
  (`src/policy.rs`): a route can only be added with a key that's in the table, and its gate comes
  from there (RtOuA4pZ).
- **The black-box API suite** (`crates/ensydo-server/ts-tests/api/`, uDAhEGfh): the server's HTTP API seen
  only from outside, against a base URL (`API_BASE_URL`): auth and passkeys, sync push, pull and
  events, sharing, attachments, billing webhooks, the `426` for old builds. It needs a running
  stack, so `pnpm test` leaves it out; `.github/workflows/api.yml` runs it against the image with
  `pnpm --filter @ensydo/server-tests test:api`, prints the pass share and the routes no test
  calls, and fails on a red test
  ([how to run it](../crates/ensydo-server/ts-tests/api/README.md)).

## e2e tests

`pnpm test:e2e`: Playwright end-to-end tests. It builds the web app (only when its sources changed
since `build/` was made: `dev/build-cached.sh`, `BUILD_FORCE=1` builds anyway) and serves it with
`dev/e2e-server.sh` (fresh `ensydo_e2e` database, Mailpit, the Rust server's release build on
8790, with paid sync on 8795 and invite-only sign-up on 8796; needs `mailpit` on the PATH). The
specs run the admin CLI as that binary (`ensydo-server <command>`, `serverCli` in
`e2e/helpers.ts`).
Use the `pnpm` scripts, not `npx playwright test`.

- 2 workers by default (`E2E_WORKERS`; CI picks what the runner's memory and CPUs allow, `dev/runner-cpus.sh`). The whole
  suite takes ~7 min at 6 workers and ~2.5 GB.
- The app runs **without motion** (`reducedMotion: 'reduce'`): animations are `motion:check`'s. A
  test of an animation opts in with `browser.newContext(withMotion)` (e2e/helpers.ts).
- Reduced motion in code: `reducedMotion()` (lib/motion) and
  `:where(html[data-motion='reduced'|'full'])` in CSS, never `prefers-reduced-motion` itself: the
  Animations setting (Appearance) must turn it on too.
- `setUp` makes its user over HTTP (auth.spec covers the sign-up screens), and a test's starting
  data comes from its `seed` callback (`e2e/seed.ts`, written by a sync engine in Node before the
  app opens). Click only what the test checks.
- Playwright is patched (`patches/playwright-core`) to re-check every 100 ms at most instead of
  backing off to 500 ms.
- Parallel sessions run tests with `TEST_INSTANCE=auto` (or `=<n>`): own test databases, ports
  moved by 10·n (`dev/test-instance.ts`). The run's first process (the vitest or
  Playwright config) leases the instance with a `flock` on
  `~/.cache/ensydo-test-instances/<n>.lock` until it exits; a second run on a leased n stops at
  once, naming the holder. `auto` takes the first free n from 11 and
  prints it (`dev/test-lease.ts`).
- Builds, `svelte-check`, ESLint and the Playwright scripts go through `dev/heavy`: on a machine
  with a `heavy` job queue on PATH it queues them by memory, elsewhere it just runs the command.

### What deserves an e2e test

- **Yes:** what a user can do (something opens, moves, stays where they can reach it, keeps their
  data; journeys across sync, offline, sharing, auth, storage, gestures) and bugs a user saw or
  that only show with everything running, each fixed with a test that's red before (name the
  task).
- **No specs that restate design values** (px gaps, font sizes, line heights, radii, colours,
  tints, shadows, widths someone picked; rows 34 px apart, line height 1.4×): they go red only
  when the value is changed on purpose, and cost a browser and runner time on every landing. Taste
  is shown with a lab or screenshots and guarded by the visual gate (`pnpm screenshots`,
  `clippedEdges`, motion:check).
- **Pixel checks** are for generic invariants run across many screens (nothing clipped, no
  overlap, whole pixels, no layout shift) or for a bug that really happened. An invariant that
  holds on every screen goes once into the screenshots run's shared checks (`clippedEdges`
  in e2e/helpers.ts) or `layout.spec`'s whole-pixel test, not into a spec per
  feature.
- **Fine:** relations (A below B, inside the screen, not covered, as wide as before, unlike the
  others), thumb-sized (44 px) tap targets and 16 px fields on phones (no zoom).
- Before adding one: would a user notice it break, can it break without anyone meaning to, and
  can't a unit test or a screenshot check it more cheaply?

### A random user of the web app

`apps/web/e2e/random-user.ts` (wfgdxuBA) uses the real app as a person does, on a computer and on a phone: lists, areas, sections, tasks and notes, adding, renaming, writing, commenting (with files, begun and left), dates, ticking, undoing, dragging, moving, searching, the board and the calendar, Back and Forward, keys, reloads (some right after a change), no connection, and a second device of the account. It keeps its own account of all that (`held.ts`). After every step there must be no error, something on the screen and nothing stuck, and the app's core must hold exactly what was done; every few steps the second device must too.

A pull request does the same 40 steps each time. Every night `nightly.yml`'s `web-user` does 25 minutes with a new seed. By hand:

```sh
RANDOM_SEED=4711 RANDOM_MINUTES=10 pnpm test:e2e random-user -g phone --retries=0
```

- **When it's red**, the error names the seed, the step and the last things done; `broken.png` beside the test's results shows the screen. The same seed makes the same choices while the screens are the same, but timing differs, so try it twice. Find the cause in the app and fix it with a test of its own that fails without the fix.
- **`missed`** in its log is a step the screen had nothing for, not an error. Many of them (over a fifth) fail the run: then a button was renamed or moved and the test needs the change too.
- A new thing people can do gets a step: a method, and its weight in `STEPS`. The step tells the model what must have changed (`#change`).

`random-together.ts` is several of them at once: two devices of one account and another member of the shared list, all in the same three tasks, with a connection or without. Nobody can say beforehand what those tasks look like then, so after every ten steps each, all devices sync and it checks what must hold in any order: they hold the same, every word anyone wrote is still somewhere a person finds it (a task, the trash, a draft, the history), and nothing is there twice. Every word is written once, so a red run names who wrote it, when and where. What each does is the seed's, which device is first isn't: try a red seed a few times.

- A pull request does one round. Every night `nightly.yml`'s `web-user` does 25 minutes. By hand: `RANDOM_SEED=4711 RANDOM_ROUNDS=5 pnpm test:e2e random-together --retries=0`.
- Left alone on purpose: two devices moving one task in the same round ([two copies are right then](decisions/two-copies-of-a-task-moved-to-one-list-at-once-become-one.md)), and a push cut off before its answer (Zyx6h8Tk).

`interrupted.spec.ts` is the strict half: the tab reloaded, closed or killed right after each kind of change, no connection, two tabs.

### Against the Docker image

`docker compose -f dev/compose.e2e.yaml run --build e2e` builds the image (the Rust server, `Dockerfile`) from the checkout and
runs the suite on it (`ENSYDO_IMAGE=<registry>/ensydo:sha-<commit>` tests CI's
image instead; Playwright arguments after `e2e`, e.g. `pnpm exec playwright test auth.spec.ts`),
then `docker compose -f dev/compose.e2e.yaml down -v`. Everything runs in containers on one
network over plain HTTP, nothing bind-mounted (a CI runner's Docker may not see the checkout):
the tests in `dev/e2e.Dockerfile`, emails in Mailpit (`mailTo` in `e2e/helpers.ts`), the admin commands (`/ensydo-server <command>`)
on the stack's database (`E2E_DATABASE_URL`). That's what CI and the release run.

### The real clients together

`pnpm test:real-clients` (`apps/web/e2e-real-clients`, xPVCgqqw): two people, each with a phone (the
native apps' core, without its screens), the CLI and a browser tab, work at random on one real
server at the same time: tasks, notes, checklists, routines, comments, attachments, lists, sections,
areas, sharing, removing, leaving, moving, trashing, restoring. Meanwhile connections are cut,
answers doubled or lost, devices go offline or are killed, the server restarts, and clocks are up to
an hour off. Once everybody has synced comes the last word: each writes twice in a few tasks,
shared ones and its own, while the server's answers are slow, and nobody touches them again (else a
later change of the same task would bring back what an app had dropped). Then everybody syncs, and it
checks that

- every device, and a fresh sign-in, holds the same;
- each value is the newest one any device had stored (the largest, where the merge keeps that), and
  nothing stored is gone;
- nobody holds what was never shared with them, or what was written after they were taken out;
- each person has one Inbox, the same on all their devices, also after a new sign-in, and what was
  quick-added is there, never in somebody else's list;
- the attachments open, and are what was attached;
- the server never had written text in its database, its log or its files, and never ended by itself;
- no app says or does what it shouldn't: a crash, an error on the page, a CLI command that fails with
  a message it isn't known to give.

After that backups are restored and Inboxes trashed and restored: again every device must show the
same, and what was there must be as it was.

What the devices are meant to hold comes from what each showed as stored, so an act that a lost
connection stopped can't turn a run red. For the same reason it doesn't count, for the rest of a
run: a change that hadn't left its device when its writer lost the right to write in that list, a
task somebody deleted for good, and the single values (not the lines and files) of a task that was
moved, which has another record since. The sync simulation (the core alone, thousands of cases)
and the web's random user (its UI alone) cover more of their own part; this is for what only shows
between them. nightly.yml runs new seeds every night.

It needs Postgres (`TEST_ADMIN_DATABASE_URL`, a user that may create databases) with `psql`, and these builds:

```sh
pnpm build && pnpm --filter @ensydo/cli build
(cd crates && cargo build -p ensydo-server && cargo build -p ensydo-core-uniffi --example core_device)
SEED=5 pnpm test:real-clients        # or SEED=5-9; without, a new one each time
WORK=20 HAS=phone,cli pnpm test:real-clients   # seconds of work; without the browser
```

`LOUD=1` prints what everybody does as it happens; it's also in the run's `log.txt`
(`apps/web/test-results/real-clients/`), the problems at its end (a run
that was over time has none there: its last lines say where it hung). A seed gives the same choices, not
the same timing: a find can need the same seed several times, or its last acts written as a test.

## Motion check and screenshots

- `pnpm motion:check`: plays the motion lab's scenarios (`apps/web/src/lib/motion-lab/`) with real
  input and fails on jumps (a scenario plays a second time only when its first run found something
  that fails). It needs no API server (the specs answer `/api/**` themselves); CI runs it
  in shards; the report is in `apps/web/motion-results/`. The playground is
  `/dev/motion` on any dev server. See [the workflow](motion.md#the-workflow).
- `pnpm screenshots` (in `apps/web`, same server and `TEST_INSTANCE` as `pnpm test:e2e`): signs up
  a demo user and photographs every main screen on a desktop and a phone, light and dark, into
  `apps/web/screenshots/` (gitignored, or `SCREENSHOTS_DIR`) with an `index.html` contact sheet
  (`e2e-screenshots/`). About 2 minutes; handy to review UI changes and to add a shot for a new
  screen. It runs `clippedEdges` on every screen, lists what it finds in red on the contact sheet
  and fails on it; and axe-core on the main screens (`e2e-screenshots/axe.ts`; `AXE=all` for
  every screen): serious and critical findings fail it unless `KNOWN` there names their task,
  the rest are listed in the log and on the contact sheet
  ([release gates](release-gates.md#the-release-run)).
- **A change that must look exactly as before** (a refactor, a cleanup): take the pictures of both
  builds with `LOOK_CHECK=1 SCREENSHOTS_DIR=<folder> pnpm screenshots`, then
  `node apps/web/dev/look-diff.ts <before> <after> [<folder for the diffs>]`. It fails on one
  differing pixel, on any element's box or computed style that differs (also where no pixel shows
  it), and on a screen only one run has. With `LOOK_CHECK` the phone has a notch and a home bar,
  so the safe-area paddings count too. `LOOK_CHECK=desktop` and
  `LOOK_CHECK=phone` take one layout each, to run side by side. Settings shows the build's version
  and a list's sheet the server's port: give both builds the same `VERSION` and both runs the same
  `TEST_INSTANCE`. It takes the pictures at the normal Text size only.

## Keeping the main thread free

The rule is in AGENTS.md (UI conventions) and its
[decision](decisions/as-little-as-possible-on-the-main-thread.md). Where work that
isn't needed for the next frame goes:

- heavy or pure computation into a Web Worker (like `kdf.worker.ts`, `calendar.worker.ts`),
- animations on the compositor (`transform`, `opacity`; [motion.md](motion.md)),
- updates scoped to what changed (no re-rendering a whole list after one record),
- big batches split so no task runs over ~50 ms,
- anything that can wait after the frame (`scheduler.yield`, idle time).
- anything that can wait while an animation plays after it (`holdForMotion` in `lib/calm.ts`,
  [motion.md](motion.md), "What can wait waits for the motion").

Check with a CPU-throttled trace or the `long frame` / `motion` spans in the telemetry backend, not by feel on a
fast desktop.

### A tap does only its first frame

A tap, a click, a key or Back is answered with a frame: the user waits for nothing else. Two rules
(1Fly4GcH):

1. **A tap only starts the visual change.** What its first frame doesn't need (the URL and history,
   saving, telemetry, lookups for later) runs after it: `afterFirstFrame(fn)` in `lib/calm.ts` (the
   next frame's callbacks, then a task after it, so the frame is drawn; at most 500 ms later in a tab
   that draws nothing), or `afterTap(fn)`, which with calm on also waits for the motion the tap
   started (`afterMotion`). Both return a promise too. `scheduler.yield()` alone isn't enough: it can
   run before the frame.
2. **Nothing that walks every task is built in response to a tap.** Indexes over the whole account
   are updated incrementally, built in a worker, ahead of time or in idle time (`whenIdle`); a
   builder that can't be is wrapped in `coldPath('<name>', () => …)` from `@ensydo/kernel` (the link
   codes' `LinkIndex` is), and says in a comment why it can't go elsewhere.

**The hot-path guard** (`lib/hot-path.ts`) watches rule 2: from an input (`pointerdown`, `click`,
`keydown`, `popstate`) to the first frame drawn after it, every `coldPath` that runs logs
`[hot-path] <name> ran in <interaction>` with its stack, and lands in `window.__hotPathReports`. It
runs in dev builds and where a page asks for it before the app loads (`window.__hotPath = 'report'`:
the motion stage and every e2e context do); production never loads it. **Each report fails the test
it happened in**, in e2e (`test` from `e2e/helpers.ts`) and e2e-motion (`test` from
`e2e-motion/fixtures.ts`; ESLint keeps specs from importing Playwright's own `test`).

**The scale budget** watches rule 2 by time: `first-frame.spec`'s `SCALE` interactions are measured
on an account of 300 and of 20,000 tasks in one test, alternating, three rounds each, at 4× CPU. On
the fastest rounds, the 20,000 side's script (what the page's thread worked, V8's collections
during a script included, `lib/motion-lab/script-time.ts`) may be at most 1.5× the 300 side's + 30 ms, and no
function (by the clock, with what it called) may take more than 1.5× its time at 300 + 5 ms in every round: a
walk over every task shows there long before it moves the whole tap. The browser runs without V8's
inlining there (a function inlined into its caller vanished from the profile in some rounds only),
and V8's JS↔WASM wrappers count as one function (their names change with how hot a call is,
`wasmWrapper`). Each tap starts from a heap just collected. That leaves out a real cost on purpose:
with a big account's heap full, the same DOM insertions take longer, which users do feel, but it
isn't a walk and its size changes from run to run. Part of the `motion` gate; a new interaction
that touches tasks gets a line in `SCALE`.

**Measuring a tap's script:** the first-frame survey (`e2e-motion/first-frame.spec.ts`) gives each
interaction's own script time from the input to its first frame, and the functions it went to, on an
account of 300 and of 20,000 tasks (the stage's `bulk` option, `lib/motion-lab/bulk.ts`), at 4× CPU:

    cd apps/web && MINIFY=0 pnpm build
    pnpm exec vite preview --port <p> &
    MOTION_BASE_URL=http://127.0.0.1:<p> MOTION_TAP_FIRST=1 pnpm motion:check first-frame --workers 2

`MINIFY=0` keeps our functions' names in the profile; `MOTION_ONLY=<scenarios>` and
`FIRST_FRAME_TASKS=<n,n>` narrow it; `FIRST_FRAME_OUT=<dir>` keeps the JSON of each. The CPU profile
slows script down a little, so compare the survey's ms with each other, not with other measurements.
Each line gives `script` without the style and layout it forced and without V8's collections, then
those two apart; the scale budget compares `script` and the collections together. Here too each tap
starts from a heap just collected.
What grows from 300 to 20,000 tasks breaks rule 2.

## Developer flags

A feature that takes more than one landing stays behind a developer flag (AGENTS.md, Workflow).
Add one line to `apps/web/src/lib/dev-flags.svelte.ts`
(`export const fooFlag = devFlag('foo', 'Foo', 'What it does.', '<task>')`) and check
`fooFlag.on()` where the UI branches. It shows as a switch in Settings › Developer, device-only,
stored as `ensydo:foo`; e2e turn it on with `localStorage.setItem('ensydo:foo', 'true')`.

## Docker images in CI

CI pulls every third-party image from our copies in `ghcr.io/ensydo/mirror/<registry>/<repository>`, pinned by digest, never from Docker Hub ([why](decisions/ci-pulls-third-party-images-from-our-ghcr-copies.md)). To add or change one, write the copy's name with the digest (`ghcr.io/ensydo/mirror/docker.io/library/node:24-alpine@sha256:…`) and push the branch: the `Mirror images` workflow (`.github/workflows/mirror.yml`) copies it from its source; open the pull request once that run is green. `dev/mirror-images list` shows every copy and its source.

## Dependency CVEs

CI runs `pnpm audit --prod --audit-level high`, and the same without `--prod` for `@ensydo/web`
and `@ensydo/desktop` (their builds ship devDependencies: svelte, kit, bits-ui, electron)
(`.github/workflows/ci.yml`, job `check`). A high or critical advisory in a shipped dependency turns the push
red, and a release won't go out with it.

- Fix it by upgrading: `pnpm up <pkg>`, or an `overrides` entry in `pnpm-workspace.yaml` for a
  transitive one.
- Only when it can't affect us (the vulnerable code path isn't used, or no fix exists and it's out
  of reach), waive it: add its GHSA ID to `auditConfig.ignoreGhsas` in `pnpm-workspace.yaml` with
  a comment saying why it doesn't apply and a task link to revisit it.
- Other packages' dev-only tools aren't checked (web-ext's node-forge has no fixed version);
  `pnpm audit` without `--prod` shows them. A dev-only tool of web or desktop with a high advisory
  (a build tool, never in the bundle) is waived by GHSA the same way.
- Docker images (base images, CI job and service images) are pinned by digest and bumped by
  Renovate (`renovate.json`, weekly, automerged after a green PR run; majors and the Playwright
  image by hand). npm dependencies are updated by hand.

## Dependency licenses

Ensydo is AGPL-3.0-only, so everything that ships with it must be compatible:
`packages/release/src/licenses-check.ts` (the end of `pnpm check`, `pnpm licenses:check` alone)
reads the licenses of the web, desktop and extension builds' packages (dev dependencies included:
the builds bundle them) and the CLI's and the shared packages' production dependencies. The Rust
server's crates are cargo-deny's (`crates/deny.toml`). Permissive licenses, MPL-2.0
and GPL-3.0-or-later pass; an `OR` passes when one side does. Anything else (GPL-2.0-only, SSPL,
"non-commercial", no license) fails the check: replace the package. A package whose metadata names
no license gets it in `KNOWN`, after reading its license file.

The Android app's Gradle libraries aren't in the check. Its Play flavour links Google's Play
Services, ML Kit and Play Core libraries (proprietary SDK terms). Settings › About lists every
package the web app ships with its license (`apps/web/dev/licenses.ts`); the Inter font is under
the OFL (`assets/`).

## Patched dependencies

`patches/`, listed under `patchedDependencies` in `pnpm-workspace.yaml`. When a patched package is
updated, pnpm stops on the patch: drop it if the new version has the fix, else move it over.

- **`svelte@5.57.3`** fixes keyed `{#each}` items never leaving the DOM when some outros take no
  time and others do (`pause_effects` in `each.js`; upstream issue
  https://github.com/sveltejs/svelte/issues/19041, fix PR
  https://github.com/sveltejs/svelte/pull/19042; we hit it with Completed rows).
- **`@dnd-kit/abstract@0.5.3`** keeps the draggables and droppables in one map changed in place,
  with a signal beside it that says so. Unpatched, every one registered or unregistered copies the
  whole map: a row is both, so building or dropping n rows cost n² (TvcCSzE8;
  `lib/dnd-registry.test.ts`). Drop the patch once `EntityRegistry` no longer copies its map.
- **`@dnd-kit/dom@0.5.3`** takes the `@layer dnd-kit {…}` block out of the styles dnd-kit injects
  on every drag; the rule is in `routes/layout.css` for good instead. Chrome rebuilds its
  `@font-face` set whenever a sheet with an `@layer` is added or removed, and for a frame every
  title was laid out in fallback metrics (motion:check `drag*`). **Never inject or
  remove a stylesheet with an `@layer` at runtime** (the one exception: `static/old-css.js`, only for
  Chrome 119 to 124, where the app was unusable without it). It also clears what its Accessibility
  plugin queued for the next frame when the plugin is destroyed: our lists go without that plugin
  (`lib/dnd.ts`), but `DragDropProvider` makes the manager with it first, and two hidden elements
  stayed in the page for a view left, so layout got slower the longer a tab was open
  (`lib/dnd-leftovers.test.ts`). Drop the patch once the injected styles lost their layer and
  `Accessibility`'s `destroy` clears its `mutations`.
  Its `* { cursor }` and `* { user-select }` sheets restyled the whole page at both ends of a drag:
  in Chromium our lists and the sidebar use `calmPlugins` (`lib/dnd.ts`) instead, which sets the
  cursor on `<body>` only (`lib/dnd-calm.test.ts`).
- **`bits-ui@2.21.0`** changes bits-ui's floating layer (every popover, dropdown, select,
  tooltip): `flip` first, with the sides as fallbacks (`fallbackAxisSideDirection`), then `shift`
  on both axes, so a menu that fits neither above nor below goes beside its trigger and, as a last
  resort, slides back inside the viewport (capped to its height) instead of running off screen or
  scrolling the page (LzhzdBEK, `e2e/fit-viewport.spec.ts`). It also keeps a FocusScope mounted
  when its watch runs again with the same element and still enabled: mounted again, it ran the
  close autofocus, and an open menu's focus jumped to its trigger now and then (VKap1GZ5,
  `e2e/row-meta.spec.ts` keyboard part). And a tooltip is no FocusScope: coming up as its button's
  menu opened, it paused the menu's, whose opening focus then never came, so no key reached the
  menu (xDzlhfj8, `e2e/menu-focus.spec.ts`).
- **`prosemirror-view@1.42.6`** keeps ProseMirror's focus timer (`handlers.focus`, 20 ms after an
  editor gets focus) from putting its old selection back over one the user made: the click that
  focused it, or keys since. Running late on a busy page it came before the browser's
  `selectionchange` and undid the caret's move (X6k6EYGa, `e2e/description.spec.ts` runs it at
  that moment). Drop it if upstream no longer restores over a
  user's selection.
- **`@tiptap/extension-list@3.34.0`** fixes how a numbered list is read from Markdown, where the
  next edit of a description then deleted or moved text (EAlziNGt, `markdown-schema.test.ts`):
  items further left than the first one were dropped, an item's lines were cut one column short,
  so code in it moved with every write, a numbered line in that code was the next item, a table
  right below was text, and a quote right below the last item went into it. "Dr. Who" and other
  words that are no numeral started a list too, and names under each other ("A. Smith", "M. Jones")
  were one, so the word or the initials were lost (6oMzaW6t); a letter or numeral now goes on a
  list only when it's the next one. The Rust port
  (`crates/ensydo-core/src/markdown/parse/lists.rs`) reads them the same way. Drop it if upstream's
  `ordered-list/utils.ts` does all of it (3.35.3 doesn't).
  Its numbered lists and checklists also ask the lexer before they read a list inside a list
  (`nested`), so `markdown-parser.ts` can stop at the depth where every other block stops, and they
  never pass a whole list as a call's arguments (a long item threw).
  A word with a full stop ("Nr. 5", "Dr. Smith", "ca. 5") starts no list: two letters are a marker
  only as a numeral, doubled ("aa") or from "a" on (6oMzaW6t; `is_word` in the Rust port).
- **`@tiptap/core@3.34.0`** and **`@tiptap/markdown@3.34.0`** keep reading Markdown in time with
  its length: a checklist looks for the next line with text once, not at each empty line, and the
  empty lines after a block are found without trying from every one of them. `@tiptap/markdown`
  also hands the lexer's `nested` on (above), looks for an HTML tag's end only when there is one,
  makes the schema HTML is read with once instead of for every tag, joins neighbouring texts in one
  pass, finds the spaces at the end of marked text without trying from every one, and never passes
  a whole list as a call's arguments (the stack holds only so many). `markdown-parser.test.ts`
  fails without them. It also writes what was typed so it reads the same (no backslash in a bare
  address, `**Note**:this` for bold up to a letter); `markdown-typed.test.ts` fails without that.
- **`playwright-core`**: see e2e tests above.
