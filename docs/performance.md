# Performance

How to measure the app's speed and what holds it: the nightly budgets, the scripts for large
accounts, server load, animation frames and the app's start. The rule behind it is
[As little as possible on the main thread](decisions/as-little-as-possible-on-the-main-thread.md)
([how](development.md#keeping-the-main-thread-free)).

Measure on a production build, with the CPU slowed down 4× as a rough stand-in for a phone, and
compare against a build of `main` measured at the same time (on a busy machine, compare minimums
or element counts, not single runs).

## Budgets on a large account

`apps/web/e2e-perf/large-account.spec.ts` holds a list of 10,000 tasks (a third done, a quarter
dated, a third with a description) to budgets every night (ci.yml's `perf` job,
on main's newest image; never in a pull request), against a reference list of 100 such tasks measured
in the same run, on the same server and browser. Five rounds, alternating which account goes
first; a budget holds the 10k median to `ratio` × the reference's median + `slack` ms, so a slow
or busy runner moves both. No retries: a budget that fails only some nights is a cost users pay
some of the time, not noise.

```sh
# Against a running e2e server (or without E2E_BASE_URL: the config's webServer builds and starts one)
cd apps/web && TEST_INSTANCE=auto pnpm exec playwright test -c playwright.perf.config.ts --trace off
# PERF_TASKS=n (default 10000), PERF_ROUNDS=n (default 5), PERF_ONLY=desktop|phone
```

Each action is timed in the page, by its own clock: `open` and `complete` from the click to the
later of the frame their result showed in (the list's first row; the box checked) and the end of
the last frame longer than 40 ms (70 at 4×) before 10 quiet ones; `search` from the key to the
frame a found task shows the letter marked; `push` is the request's own timing. The account not
being timed is frozen (CDP `Page.setWebLifecycleState`) meanwhile.

Budgets (`BUDGETS` in the spec): 3× + 150 ms (desktop) or + 400 ms (phone, 412×915 at 4× CPU)
for open and check-off, 3× + 100 / + 300 for search, 3× + 50 for the push. Opening is windowed
(the rows past the screen aren't built), so it doesn't grow with the list; search is the one that
does (it folds every task's text). Lower a budget when a change brings its action down; a red
names the budget and every round's numbers (`perf …`).

## Large accounts by hand (1k to 100k tasks)

```sh
# A server that keeps its data between restarts (TEST_KEEP_DB), on test instance 9
pnpm --filter @ensydo/web build
TEST_INSTANCE=9 TEST_KEEP_DB=1 pnpm --filter @ensydo/server exec tsx dev/e2e-server.ts
# An account with N tasks (signs up, writes them, pushes them; LISTS=n, SECTIONS=n, BOARD=1 shape it)
pnpm --filter @ensydo/cli exec tsx dev/seed.ts http://127.0.0.1:8880 l10k@example.test 10000
# What the server stores per user
pnpm --filter @ensydo/server exec tsx dev/bench-db.ts postgres://ensydo:ensydo@127.0.0.1:55432/ensydo_e2e_9
# The web app: first sync, memory, storage, opening the list, reload, the page filter
pnpm --filter @ensydo/web exec tsx dev/bench.ts http://127.0.0.1:8880 l10k@example.test "Load 10000"
# Where the time goes when the list opens (build with `vite build --minify false` first);
# PROFILE=sync: the first sync, PROFILE=reload: a warm start, PROFILE=edit: checking off a task
pnpm --filter @ensydo/web exec tsx dev/profile.ts http://127.0.0.1:8880 l10k@example.test "Load 10000"
# The long list rendered in chunks: jumps through it, opens a task far down, a Shift range
pnpm --filter @ensydo/web exec tsx dev/window-check.ts http://127.0.0.1:8880 l10k@example.test "Load 10000"
# The view and what's derived from it, in Node, per change
pnpm --filter @ensydo/core exec tsx dev/bench-view.ts
pnpm --filter @ensydo/core exec tsx dev/bench-derived.ts
```

More scripts in `apps/web/dev/`: `scroll-check.ts` (a long list or board scrolled down and back at
4× CPU, with layout counts from CDP), `hang-check.ts` (the phone drawer and the Archive's tabs),
`click-check.ts` (desktop clicks that switch views: the tools, the sidebar's lists, a board's
filter Reset; Event Timing, long frames and their forced layout, optionally a trace or CPU profile
per click) and `frames-check.ts` ([below](#animation-frames)).

The server checks the build's inline scripts at start (CSP): restart it after a new build. It
also limits password logins (10 per email in 15 minutes, in memory): restart it after a few
benchmark runs. Don't run `pnpm test:e2e` on the same `TEST_INSTANCE`: it starts from a fresh
database.

**What keeps large accounts fast** (keep these when changing the code around them):

- **Long lists render only the rows near the screen** (`WindowedRows.svelte`): chunks of about a
  screen's rows (`screenRows`), rendered within a screen of the visible part, empty boxes of
  their measured height otherwise; rows of a chunk that came in out of sight are measured once
  the browser draws them (`whenNear`, `lib/near.ts`). The rows past the first screen come in
  batches, a frame each (`restBatch`, `lib/first-rows.ts`). `e2e/windowed-rows.spec.ts` and
  `e2e/rest-rows.spec.ts` guard it.
- **dnd-kit's Accessibility plugin is off** for the list's and board's drag area (`lightPlugins`
  and `draggableAttrs` in `lib/dnd.ts`): it goes over every registered draggable each time one more
  registers, quadratic in the rows. The rows set `role`, `tabindex` and `aria-*` themselves.
- **The view is kept up to date change by change** (core's `ViewBuilder`), and what's derived from
  it (reminders, the link index, tags, Today) is recomputed only when its inputs changed.
- **Records are small** (record format 3: one timestamp per record, defaults left out, deflate
  with a dictionary of the shared JSON skeleton): a typical task is 110–145 bytes of ciphertext.
- **Pulls come in pages of up to 2,000 records** (`PULL_PAGE_SIZE`) and 4 MiB of ciphertext. The
  first sync decrypts in a worker and handles the pages one after another; overlapping fetch,
  decrypt and store is the biggest win left for a new device.
- **The page filter** folds plain-ASCII text with `toLowerCase` alone, folds every task's text in
  idle moments as soon as the field opens, and from 5,000 tasks on matches after a 150 ms pause in
  typing.
- **Everything is in memory** (roughly 110–160 MB of heap at 100k tasks), and a warm start reads
  all records from IndexedDB. Keeping only what's shown would need the views to query IndexedDB, a
  large change.

## Restyles and selectors

On a phone, much of a tap's cost is style recalculation, mostly selector matching (Chrome's
selector stats: trace category `disabled-by-default-blink.debug`, `SelectorStats` events). See
[Selectors Chrome can skip](decisions/selectors-chrome-can-skip.md).

- Chrome files a rule under the rightmost part of its selector and skips one whose ancestors can't
  match with a bloom filter; neither works for a selector that ends in `:is(…)` or `:where(…)`.
  Tailwind 4 wraps variants like `focus:**:` that way: `src/lib/style-cost.test.ts` bans them.
  Vite's default `build.cssTarget` made lightningcss wrap selector lists with `:has()` in `:is()`:
  `cssTarget` is Tailwind's own baseline (`vite.config.ts`).
- `:has()` on the page itself searches the whole app on each restyle it touches: put an attribute
  on `<html>` instead (`lib/typing-card.ts`).
- Broad attribute selectors (`[data-testid='task'][data-near]`, `[data-section-heading] > *`) make
  Chrome invalidate far more than they match: match by element and attribute together
  (`li[data-near]`), pass an inherited custom property to children.
- What a tap does before its motion's first frame is counted by `e2e-motion/first-frame.spec.ts`
  ([motion.md](motion.md#the-first-frame-a-budget-per-interaction)).

To find a script position from the field (`<chunk>.js:26135`) without source maps, build the same
commit with `vite build --sourcemap`, or take the release's own chunk from its image
(`docker create ensydo:<version>`, `docker cp` the chunk out of
`/app/public/_app/immutable/chunks/`) and read the code at that offset. The web app's
`service.version` is its build time in ms.

## Concurrent users and shared lists

`apps/server/dev/load.ts` against the e2e server. The clients skip all crypto and push random
bytes, so this is the server's and Postgres's limit, not the apps'.

```sh
TEST_INSTANCE=19 pnpm --filter @ensydo/server exec tsx dev/e2e-server.ts   # fresh database
# Every user pushes one record and pulls, nonstop
pnpm --filter @ensydo/server exec tsx dev/load.ts http://127.0.0.1:8980 users 100 20
# All members edit the same 50 tasks and listen on /api/sync/events
pnpm --filter @ensydo/server exec tsx dev/load.ts http://127.0.0.1:8980 shared 30 20
```

What it showed:

- **The ceiling is one Node process: about 2,000 sync requests a second.** At saturation its main
  thread is at 100 % of a core while Postgres uses about 1.6 cores. Past that, more users only add
  latency (they queue), nothing fails. A real user edits a few times a minute, so one process
  serves thousands of active users. For more: several server processes behind the proxy (the SSE
  feed goes across processes through Postgres `LISTEN/NOTIFY`; the rest of the per-process state is
  in [the server's architecture](architecture/server.md#deployment)).
- **Conflicts are handled as designed:** a stale `base_seq` gets the current version back, and a
  real client merges per field and pushes again. 100 members on 50 tasks lose nothing; it costs a
  round trip for about 13 % of the edits.
- **Fan-out grows with members squared:** every push wakes every member's other devices (one
  `sync` event per change, coalesced per stream), and each of them pulls. Lists with a hundred
  members writing at once would need events coalesced over ~250 ms, or the changed space and seq
  in the event so idle devices can skip the pull. Event delivery stays in single-digit ms.

## Animation frames

With telemetry on, the web app reports how smooth its animations are (`src/lib/telemetry-frames.ts`)
as `ensydo-web` spans:

- **`motion <name>`**: everything that animated together, from the first frame to the last. `<name>`
  is the animation whose per-frame code took longest (names: the motion runtime's `play(…, { name })`
  or its track's key, `src/lib/motion-label.ts` and its callers; unnamed ones are
  `animate|transition|animation <what> <element>`).
  `ensydo.motion.frames`/`dropped`/`smooth` (share of refreshes that got a frame), `frame_budget_ms` (the
  display's frame time: 16.7 at 60 Hz, 8.3 at 120), `frame_p95_ms`/`frame_max_ms`,
  `frames_over_50ms`/`frames_over_100ms` (hitches anyone sees, at any refresh rate: at 144 Hz a 17 ms
  frame is a dropped refresh already),
  `ensydo.motion.names` (per animation: frames, dropped, slowest), `tick_ms`/`tick_max_ms` (our JS in
  the transitions' `tick`, all frames/the slowest), `ensydo.motion.long_frames.*` (Chromium's Long
  Animation Frames meanwhile: `forced_layout_ms` = layout scripts forced, `scripts` = the slowest
  scripts with their bundle position), `ensydo.page.rows`/`elements`/`phone`/`board`/`focused`
  (the window had the focus).
- **`long frame`**: a frame of 100 ms or more with nothing animating (at most 20 a minute),
  `ensydo.long_frame.*` as above.
- Not sent (since xa2buxQK, v0.678+): long frames with no script that blocked nothing (a window the
  system throttles, Electron behind other windows at ~1 fps), script entries longer than their
  frame blocked + 50 ms (ran across a sleep), motions whose median frame is over 100 ms (drawn by
  such a window). Compare with earlier versions with that in mind. The page's counts and the spans
  are made when the page is idle (and the counts left out when the page changed meanwhile); CSS
  transitions and animations are followed by their events, without `getAnimations()`. A pulse
  running alongside a motion no longer adds its frames to it.
- Resource attributes `device.cpu_cores`, `device.memory_gb`, `device.pixel_ratio`, `device.screen`.
- **Without Long Animation Frames** (Safari, iOS above all, and Firefox; HZ2LTWiP): frames are
  timed for a second after each input (tap, key, wheel, scroll), from the input's time on. A gap of
  100 ms or more with nothing animating is a `long frame` span with
  `ensydo.long_frame.source` = `raf` (only `count` and `max_ms`: no scripts or blocking known);
  Chromium's are `loaf`. No frame loop runs otherwise (it would keep the page awake).
- **`page sample`** (every 10 minutes while telemetry runs, `lib/telemetry-session.ts`), over those
  10 minutes: `ensydo.sample.page_minutes` (how long the page has been open), `hidden_ms` (in the
  background meanwhile), `ensydo.page.elements`/`rows`/`board`/`hidden`, the JS heap where the
  browser tells (`ensydo.memory.heap_used_mb`/`heap_total_mb`/`heap_limit_mb`: Chromium, the
  Android WebView, Electron), what sync pulled (`ensydo.sync.pulls` = pages pulled, `pulls_empty`
  = those that brought nothing, `records`, `apply_ms`/`apply_max_ms` = storing and merging them,
  without the waits for a motion; `SyncEngine.pulled`; no times when the page was out of sight or
  frozen in that sample: a frozen merge counts the freeze), and the frames timed after input above
  (`ensydo.frames.timed`/`over_50ms`/`over_100ms`).
- **Desktop app**: its main process tells the page its window's state (`apps/desktop/src/
window-state.ts`): `ensydo.window.shown`/`focused`/`minimized` on `motion`, `long frame` and
  `page sample` spans (a window behind others is drawn at ~1 fps with `document.hidden` false).
  After a time out of sight (in the tray or minimized) of a minute or more, a **`desktop hidden`**
  span: `ensydo.hidden.ms`, `cpu_ms` and `cpu_percent` (all the app's processes, of one core),
  `cpu_tab_ms`/`cpu_gpu_ms`/`cpu_browser_ms`/`cpu_other_ms` by process.

`apps/web/dev/frames-check.ts` plays the main animations on a phone with the CPU 4× slower and
prints these spans (no telemetry backend needed; `LOGIN=<email> LIST=<name>` for a seeded account's
list or board).

```sql
-- How smooth each animation is, per device (OpenTelemetry traces in ClickHouse)
SELECT SpanAttributes['ensydo.motion.name'] AS name, ResourceAttributes['ensydo.platform'] AS platform,
       SpanAttributes['ensydo.page.phone'] AS phone, count() AS n,
       round(avg(toFloat64OrZero(SpanAttributes['ensydo.motion.smooth'])), 2) AS smooth,
       round(avg(toFloat64OrZero(SpanAttributes['ensydo.motion.tick_ms'])), 1) AS tick_ms,
       max(toFloat64OrZero(SpanAttributes['ensydo.motion.frame_max_ms'])) AS worst_ms
FROM otel_traces WHERE ServiceName = 'ensydo-web' AND SpanName LIKE 'motion %'
GROUP BY name, platform, phone ORDER BY n DESC LIMIT 50
```

## Interactions, scrolls and drags

With telemetry on, the web app also reports how long the user waited for what they did
(`src/lib/telemetry-interactions.ts`, LRngvoPK; Event Timing, observed from 16 ms so an
interaction's quick entries are seen too: Chromium, the Android WebView, Electron) as `ensydo-web` spans, each with the long frames meanwhile (`…long_frames.*`, as for
motions) and the page's attributes (`ensydo.page.*`, `url.path`):

- **`interaction <action>`**: a tap, click or key press whose next frame came 40 ms or more after
  it. `<action>` is what the app ran, labelled by `actionLabel()` (`src/lib/telemetry-span.ts`)
  at the start of its handler; the names are the motion e2e's action ids where there is one
  (`MotionAction` in `src/lib/motion-lab/scenarios.ts`: `open`, `switch`, `close-escape`,
  `close-outside`, `check`, `complete-key`, `new`, `add-enter`, `fold-section`, `menu-go`, …; the
  others are listed in `ActionName`), so real users' times line up with the first-frame budgets' cases
  (`e2e-motion/first-frame.spec.ts`). Back (a `popstate`) isn't an input Event Timing sees. A label
  belongs to the interaction whose handlers ran as it was set (the first: what a handler calls may
  label too); the span is its slowest entry, from input to the frame that showed it. Unlabelled: the event's type (`click`,
  `keydown`) and `ensydo.interaction.target` (where it was, by `data-testid`).
  `ensydo.interaction.duration_ms` (input to the frame that showed it, as INP counts it),
  `input_delay_ms` (waiting for the main thread), `processing_ms` (our handlers),
  `presentation_ms` (style, layout and paint after them), `events`. At most 30 a minute. Never the
  key or what was typed.
- **`scroll <where>`**: from a scroll's first scroll event to its last (`<where>`: the scroller's
  `data-testid`, or `page`); **`drag <name>`**: from a drag's start to its drop (`dragLabel()`;
  the drop's own interaction is `interaction drop`, or `drag-cancel`; dnd-kit's scrolling during
  a drag is the drag's). `ensydo.gesture.frames`,
  `frames_over_50ms`/`frames_over_100ms`, `frame_p50_ms`/`frame_p95_ms`/`frame_max_ms`,
  `ensydo.gesture.input` (`wheel`, `touch`, `key`, `pointer` within the second before; empty: the
  app scrolled), `capped` (cut off at 8 s). A scroll: `ensydo.scroll.distance_px`,
  `rows_into_view` (its distance in rows), `rows_built` (net rows added meanwhile). At most 12 a
  minute; throttled windows and sleeps are left out as for motions. The frames are the main
  thread's: a scroll the compositor runs can stay smooth while they're long, so they show when our
  code held the page up, not every dropped scroll frame.

```sql
-- Slowest actions, per device (OpenTelemetry traces in ClickHouse)
SELECT SpanAttributes['ensydo.interaction.action'] AS action,
       ResourceAttributes['ensydo.platform'] AS platform, SpanAttributes['ensydo.page.phone'] AS phone,
       count() AS n,
       quantile(0.5)(toFloat64OrZero(SpanAttributes['ensydo.interaction.duration_ms'])) AS p50,
       quantile(0.95)(toFloat64OrZero(SpanAttributes['ensydo.interaction.duration_ms'])) AS p95,
       avg(toFloat64OrZero(SpanAttributes['ensydo.interaction.processing_ms'])) AS handlers
FROM otel_traces WHERE ServiceName = 'ensydo-web' AND SpanName LIKE 'interaction %'
GROUP BY action, platform, phone ORDER BY n DESC LIMIT 50
```

In a TraceQL search (Grafana Tempo): `{ resource.service.name = "ensydo-web" && name =~ "interaction .*" }`, or
`{ span.ensydo.gesture.frames_over_50ms > 0 }` for janky scrolls and drags.

## App start

The `app start` span (service `ensydo-web`, built in `lib/telemetry-start.ts`) runs from the
navigation to the first tasks painted, with the steps as events named after the marks without
`ensydo:`: `js` (the app's code runs), `boot` (`app.boot` begins: in the Android app after the
native setup), `token` (the token is loaded, from the Keystore in the app), `db` (the local
database open, its upgrades included), `me`, `unlocked`, and inside `unlocked`→`ready` `kept` (the
local key checked against the master key), `keyring` and `engine` (`SyncEngine.create`), up to
`painted`. The local key's own steps (`lib/local-key.ts`) show where `unlocked`→`kept` goes: begun
by the early record read, often before `unlocked`, its value read (`key-read`), unwrapped by the
vault (`key-vault`, the Keystore in the app), libsodium there for it (`key-sodium`); and in `kept`'s
check the master key's copy read and opened (`key-copy`) beside the key's load, that load awaited
(`key-loaded`), then any sealing or wrapping anew up to `kept`. On the emulator the key is loaded
long before `unlocked`, so `unlocked`→`kept` is ~1 ms there. Starts in the background are sent too (`ensydo.start.hidden`, a `shown` event when it
came to the front before `painted`), but only foreground starts go into the `app.start.painted`
histogram. `ensydo.start.new_version` is the first start of a build on the device,
`ensydo.start.nav` the navigation type (`reload` after an update).

In the Android app the span also says where the Keystore's time goes (`lib/native/vault-timing.ts`,
content free, NyeOW4tD): each `vaultOpen`/`vaultSeal` answered before `painted` as a `vault open` /
`vault open done` event pair (`vault seal` likewise), and `ensydo.start.vault.*`: `calls`, `total_ms` (round trips),
`wait_ms` (until Capacitor's plugin thread took it), `pool_ms` (then until
Vault's threads ran it), `op_ms` (in the Keystore), `max_ms`, `first_op_ms`,
`first_warm_ms` (-1: the warm-up still ran at the first call), `warm_ms` (Vault.warm at launch). The
native part before the navigation, asked once painted (NativePlugin.startTimes): on a cold start
`ensydo.start.native.nav_ms` (process start → the WebView's navigation) and `activity_ms` (process
start → MainActivity). The Keystore calls run on their own threads (Vault.calls), not Capacitor's
one plugin thread, and MainActivity warms the key up while the WebView loads: a hardware Keystore
(the S23's TEE) takes far longer per call than the emulator's software one.

```sh
# Production build against an e2e server; prints the median steps of 8 reloads, in two setups:
# `phone app` (CPU 4× slower, 30 ms per request, no service worker: about the Android app, whose
# files come from the APK through Capacitor at ~30 ms each) and `desktop web`
pnpm --filter @ensydo/web build
TEST_INSTANCE=13 pnpm --filter @ensydo/server exec tsx dev/e2e-server.ts
cd apps/web && E2E_BASE_URL=http://127.0.0.1:8920 pnpm exec playwright test -c dev/start-bench.config.ts
# -g "long list": 1280×800, motion on, a list of 160 tasks in 4 sections plus 2,500 records,
# started at the list and at a task near its end (/t/…)
# START_PROFILE=<prefix>: a CPU profile of one more start; START_FILES=<file>: the files it fetched
# START_TRACE=<prefix>: a Chrome trace of one more start, V8 samples included (source-map them with
# a `vite build --sourcemap`); START_INVALIDATIONS=1 adds Chrome's invalidation tracking,
# START_SELECTORS=1 its selector stats; START_MANY=<n> the extra records
```

- **`app.prepare()`** runs as soon as the app's code does: libsodium starts loading, and in the
  Android app the Keystore's token, then /api/me and the session key (`api.askEarly`, the app's
  version of app.html's early requests on the web) and the local data read, while the native setup
  runs. `boot` takes the answers if they went with the same token.
- **The early record read is the critical path** of unlocked → loaded; `ready` waits for it
  (`Boot.earlyRead`), so the shell never draws a frame without the Inbox and the lists.
- **Tried and dropped: fewer, bigger chunks.** rolldown's `codeSplitting` groups broke module order
  at runtime ("is not a constructor"), and `strictExecutionOrder` made the start slower.
- **What's left:** each start restyles the whole page (several thousand elements) two or three
  times before painted. Whoever reads layout first pays it, so moving one reader moves the cost.

The start's size is held by the start budget (`apps/web/start-budget.json`, `dev/start-budget.ts`,
enforced in the image build).

## Data reads

Every read of the local data that took a frame or more of work (16 ms, the motion wait left out;
at most 20 a minute) is a **`data read`** span (`src/lib/workspace/read-span.ts`, from the read
loop in `workspace/data.svelte.ts`): counts and timings only, never IDs or content. Its code
loads once diagnostics are on, so the first read of a start has none (the `app start` span covers
it).

- `ensydo.read.reason`: `boot` (the first), `storagemutated` (changes from elsewhere: a sync,
  another tab), `later` (what the later pass read), `awaited` (background work waits for it),
  `wanted` (an edit's read-back, older tasks, a link), `retry` (after a failed read, or an edit's overlay that failed), `bfcache` (right after the page
  came back from the back/forward cache); `pass` (0, or more when asked again during a read),
  `whole` (everything read again).
- Counts: `ids` asked for, `records` read, `unchanged` (read back as the view had them: same
  `seq`, `rev` and `dirty`), `changed`/`removed` (what the view builder got), `total`,
  `view_changed`.
- ms: `idb_ms` (the database), `decrypt_ms` (opening the records),
  `held_ms` (waiting for a motion or, in a paged read, for the page: not counted as work), `merge_ms`, `build_ms` (the view
  builder), `flip_measure_ms`, `show_ms` (setting the state), `render_ms` (to the next tick:
  Svelte drawing it), `flip_play_ms`, `work_ms` (all but `held_ms`).
- `cold_by`: what asked for older tasks (completed before the cutoff), when the read brought them:
  `search`, `calendar`, `older` (a list's "Show older"), `tag-rename`, `tag-remove`, `link` (a
  link to a task not read yet), `done-view` (Completed, Won't do, Trash, Archive, a filter of done
  tasks). All of them is the costliest read there is.
- `steps`: how often a read in steps gave the page its turn (thousands of records are opened and
  taken into the view builder a few hundred at a time; the later pass's records too, drawn once
  at the end).
- A read during which the page was out of sight or frozen isn't sent (its times include the
  freeze).
- The page it was read for, counted when sent: `url.path`, `ensydo.page.rows`,
  `ensydo.page.elements`, `ensydo.page.board`.

A long frame credits a read's work to Dexie's IndexedDB callback that runs it
(`IDBRequest.onsuccess` in a chunk of Dexie's): the long frame's and the interaction's, gesture's
and motion's `*.long_frames.reads` name the reads that worked in those frames instead (a read
under way too, its pauses left out; costliest first, at most 3): `<reason>[/<cold_by>] <work>ms: <records> read, <changed> changed, idb …
decrypt … build … render …[, <steps> steps]`.
