# One motion runtime, proven by unit tests

The rules of [One motion system](one-motion-system.md) and
[Motion is built with FLIP transforms and clips](motion-is-built-with-flip-transforms-and-clips-docs-motion.md)
(tokens, curves, what animates) are enforced by one runtime instead of conventions every call site
has to remember, and checked by unit tests instead of replaying hundreds of scenarios in a browser.
How it works is in [motion.md](../motion.md).

**Why:** there was no motion engine. About 100 raw `.animate()` calls in 30 files, ~70 Svelte
transitions, ~110 CSS transitions, tw-animate, dnd-kit's own glides and `composite: 'add'`
stacking, with correctness depending on every layout path remembering its part. Of ~46 motion bugs
fixed before, most came from what the runtime now owns: a compositor layer's lifecycle (14), a
handoff between two nodes such as card ↔ row (11), a layout change with nothing measured first (9),
two systems on one element (4), timing races and reduced-motion paths (8). With nothing enforced by
construction, the only net was a browser replay of every scenario, which was a large share of CI's
runner time and often red after its retry.

- **One owner per element.** Every animated element is owned by one runtime motion; a second claim
  takes over from what is on screen, and a conflicting claim from another system fails in dev and
  test builds. Two motions of one element meet by takeover, never by stacking. The migration map
  (`lib/motion/runtime/migration-map.json` and its test) is a ratchet against raw animations
  outside the runtime.
- **One primitive, `play()`.** It animates only `transform`, `opacity` and px `clip-path` insets,
  writes the end state underneath before it starts, and lands on whole pixels; layers are opt-in.
  Every Chrome-compositor rule lives there once instead of at each call site.
- **Self-checks in `play()`** in dev and test builds: the plan starts where the element is drawn,
  ends where the layout has it, writes no z-index, and nothing moves a frame after the end; the row
  watchdog (`watchRows`) reports a row that moved with nothing animating it. A violation is a page
  error.
- **The `mark*` calls are intent flags** (moved by the user: slide it; trashed: fold it), needed
  because a local edit and the read that shows it are asynchronous. **Why:** a layout transaction
  that snapshots before and after was tried and dropped: nothing needed it once the self-checks
  caught the paths that forgot to measure.
- **Pure planning and a state machine per surface** (the card: closed → opening → open → closing).
  Side effects fire on state transitions, never on `finished`/`outroend`; reduced motion is the
  same path with duration 0. **Why:** the planners' math (no jump, no edge turning back, ends match
  the layout, continuity when interrupted) is then provable with unit and property tests and a fake
  clock.
- **CSS state transitions stay CSS:** a compositor-only transition of an element itself (a chevron
  turning, a switch's thumb, a hover fade) isn't choreography. Transitions of a size or place are
  debt. **Why:** they clash with nothing.
- **Declared exceptions:** what can't be had with transform, opacity and clip lays out on purpose
  through `animateLayout(el, keyframes, options, why)` or a `motion-exception: <why>` comment, and
  the migration map counts them, so a new one shows in review.
- **What stays in a browser:** one conformance spec per primitive (a layer survives the end, clips
  run on the compositor, text lands on the same pixels at 1× and 1.25×), a small motion-on e2e
  project with one smoke scenario per surface (`pnpm test:e2e:motion`; the main e2e suite runs with
  reduced motion and so doesn't exercise motion), and the emulator's layer check. **Why:** the unit
  tests prove the planners, not compositor and handoff bugs.
- **Gating** (`packages/release/src/motion-gating.ts`): a push plays at most the smoke scenarios
  and the conformance specs (`PUSH_SPECS`), limited to what the change can reach; the bug-guard
  specs run in the nightly full run (`motion-nightly.yaml`, a red nightly holds back releases from
  that commit on) and in every release's own run, and `dev/motion-bisect` names the commit that
  broke one. The emulator runs when the WebView-facing code changed since its last pass, and
  weekly (`android-weekly.yaml`). **Why:** a guard broken by a push still shows before a release,
  at a fraction of the runner time.
