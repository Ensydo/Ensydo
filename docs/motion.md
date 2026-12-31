# Motion

How everything that moves in the app is built, and how it should look. It applies to the web app and to
what ships its build (the desktop app, the extension). Read this, with its workflow (contract, playground, checks: [The workflow](#the-workflow)), before you
add or change an animation. Why it is built this way:
[One motion runtime](decisions/one-motion-runtime.md).

## What it looks like

1. **A layout change never jumps.** Whatever appears, goes, folds, changes size or moves other content
   animates; the content around it moves with it.
2. **What the user does animates, navigation stays instant:** another view, tab, calendar week, or task in
   the panel shows at once. Exceptions: another list (sidebar, drawer, Go to, search, a link) is a soft
   fade of the new list over 300 ms (`SWITCH_MS`, `lib/list-switch.ts`), and Back
   and Forward between views nudge (`historyNudge`). Tools (Habits, Calendar, Reminders) and the
   Archive's tabs stay instant. A task link the app starts with arrives with the task open where it
   ends up (`arriveAt`).
3. **One curve per kind of motion** (tokens below).
4. **Floating things leave quicker than they came** (sheets, menus, pops); folds take as long both ways.
5. **Things that belong together share one duration** (a chevron turns as long as its fold).
6. **A row that lands where the eye must find it is lit once it's there** (`flashTask`).
7. **Reduced motion keeps only fades** (`reducedMotion()`): floating things fade in and out; a layout change
   happens at once, with no slide or clip.
8. **Interruptible.** Every motion can be interrupted (a tap mid-animation, Back, a sync landing) and the
   next one goes on from where things are drawn, never from the end state of the one before.
9. **Only what's on the screen animates.** A list of thousands of tasks animates as fast as one of ten.

## The rule: everything that moves goes through `play()`

`lib/motion/runtime/play.ts` is the one primitive that calls `.animate()` for the app's motion. Its
guarantees are the rules that bugs taught; a call site doesn't have to remember them:

- **One owner per element** (`ownerOf(el)`). A second `play()` on an element cancels the first and goes on
  **from where it's drawn** (`takeOver`): a channel the new motion leaves alone (a fade, a clip, a glide)
  keeps where the old one had it. Never two systems on one element: a raw `.animate()`, a Svelte
  `transition:`, tw-animate classes or a library moving it too fight a frame apart (`two-systems`).
- **Only `transform`, opacity and a clip in px.** The clip is `clip-path: inset(…)` in px, with `round` in
  px; each of transform, opacity and clip is its own animation, all `composite: 'replace'`. Chrome plays
  clips in `%` or with `background-color`/`left` in one animation on the main thread, and then they wait
  for it while the transforms go on. Nothing lays the page out per frame (no height, width, margin,
  padding, top/left, font-size). A scroll is the one exception, in whole device pixels.
- **The end state is written under the animation** before it starts, so its end changes nothing on screen.
- **Never a stacking change:** z-index is layout, never the motion's.
- **Layers are opt-in** (`keep: true`, for good until `release(el)`): only where a layer folding back at the
  end shows a blank frame on phones (the card's ride). A layer per fade for life costs a phone memory.
- **A group on one clock** (`startTime`, `timelineNow()`): what plays together starts together, and a
  takeover starts at once from the frame it happens in.
- **Slow motion:** times go through `slowed()` (`lib/animation-speed.ts`), as does any timer that waits for
  a motion. Judge at 1x; slow motion shows jumps that aren't there at full speed.

### A track

A `Track` (`plan.ts`) is one element's motion: `key`, `kind`, `from` and `to` (a `Frame`: `tx`, `ty`,
`sx`, `sy`, `opacity`, `clip`), `duration`, `delay`, `curve`, optionally `fade`, `cut` (opacity and clip on
curves of their own) and `opacityStops`. `REST` is the frame at rest. The `kind` says where it ends:

| kind    | ends                                                                                   |
| ------- | -------------------------------------------------------------------------------------- |
| `move`  | at rest, where the layout has it (an element in both states)                           |
| `enter` | at rest (what comes: uncovered by a clip, fading in)                                   |
| `leave` | removed; its last frame is never seen at rest                                          |
| `pose`  | stays drawn at `to` (the card's morph, a ride opening onto a card that isn't its rest) |

`play(el, track, { keep, name, drawn, via, onto, held, startTime })` returns a `Playing`: `finished`,
`cancel()`, `time()` and `drawn()` (where it's drawn now, as a frame; scaled by the playground's speed).
Around it: `stop(el)` (freezes it where it's drawn, for a finger that grabs it), `settle(el)` (back at
rest), `release(el)`, and `hold(p, progress)` / `letGo(p, forward)` for a motion the finger holds (a card
pulled closed: a time is set only when it changes, or Chrome repaints it every frame).

### Layout changes are FLIP

A layout change is made at once (no height or margin animates), and `planLayout(before, after, opts)`
(`plan.ts`, pure) gives each tracked element a track: what's in both moves from where it was (a translate
back to its old place, played to rest), what came is **uncovered** from its top edge by a clip, what went is
**covered** from its bottom edge up. What appears isn't scaled, so its text never stretches. `interrupt()`
re-plans from what is drawn, `carry(track, old, t)` makes a move set off at the speed the old one had, and
`checkPlan`/`jumps` are the plan's rules as tests (no jump, nothing turns back, ends at rest, no
turn-around past a spring's own).

"Before" is where things are drawn before the data changes, so a path that changes layout tells the motion
code first: the `mark*` intent flags (`markMoving`: this row was moved by the user, slide it) with
`flipRows(update)` (`lib/flip.ts`), the one transaction every data read runs through. A path that forgets
changes the layout in one frame; the row watchdog (`watchRows`, rule `outside`) reports exactly that.

### Holds are `translate`, glides are `transform`

Two motions on one element meet by takeover, not by stacking (`composite: 'add'` plays on the main thread;
`stackOn` and `addOnto` are gone). So the property says what a motion is:

- A **hold** (something keeps an element out of its place: the room under a card or the + drag, the rows
  held by a new task's card) is the CSS **`translate`** property, written inline by its owner.
- A **glide** (the runtime moves it) is **`transform`**. CSS composes the two.
- Where an element's own CSS transform must stay (a centring `translate(-50%)`), the runtime moves it by
  `translate`: `via: 'translate'`. With `onto: true` the move is relative to the element's own inline
  `translate` (a hold), gliding to that, not to 0.
- `glideToRest(el, prop, by, _kf, duration)` (`lib/composite.ts`) glides an element from `by` px to rest
  through `play()`: one already gliding it is taken over, starting where it is plus `by`, at its speed.
  This is what the + drag's room uses on every frame a finger sweeps over rows.

### The card's ride, morph and surfaces

The task card over its row (`FloatTaskCard`) is pure data: `ride.ts`'s `planRide(geometry)` gives a track
per part (`card`, `surface`, `shadow`, `title`, `check`, `meta`, `rest:*`) so that "it starts on its row and
lands on it" is a unit test (`ride.test.ts`); `morph.ts`'s `planMorph`/`morphAt` does the card to full screen
the same way. Both use `pose` tracks. A surface that has states (the card: closed, opening, open, closing)
uses `machine(initial, states)` (`machine.ts`): side effects (light a row, scroll into view, focus, keep a
draft) run on **entering a state**, never on an animation's end or `outroend`, so an animation that doesn't
play (reduced motion, hidden tab, taken over) can't skip them; reduced motion is the same path with duration 0.

## Svelte transitions: `motionIn` and `motionOut`

For what comes and goes on its own outside a list (menus, popovers, tooltips, dialogs, toasts, sheets, a
dock), `lib/motion/runtime/transitions.ts`:

```svelte
<div in:motionIn={{ preset: preset('pop', { side }) }} out:motionOut={{ preset: preset('pop', { side }) }}>
```

Svelte only waits the duration before removing the element; the motion is `play()`'s, so an `out` while
the `in` plays goes on from where it's drawn. Going content is marked `data-state="closed"` from its first
frame, so `overlayOpen()` and focus handling don't count what is leaving. Params: `preset`, `reduced`,
`keep`, `delay`. `preset(name, { side, by })`:

| preset  | in / out                                                                                                            |
| ------- | ------------------------------------------------------------------------------------------------------------------- |
| `fade`  | opacity, linear (toasts, a dock's parts)                                                                            |
| `pop`   | menus, popovers, selects, tooltips, dialogs: from 96 % and 0.25 rem from the trigger's side; **out as a fade only** |
| `sheet` | 2.5 rem from its `side` with a fade (`by` px: by its own size, no fade, `sheet` curve)                              |
| `scrim` | a fade over `pop`'s times (overlays, the file viewer)                                                               |
| `rise`  | a dock or bar up from 12 px                                                                                         |
| `step`  | the next step of a dialog in place of the last: in from its `side`, nothing goes out (`/dev/two-step`)              |

Reduced motion turns every preset into a fade. Other helpers on the runtime that a Svelte transition or a
call site can build on: `uncover`/`coverRow`/`revealRow`/`coverOut` (a clip uncovering or covering),
`clipFade` (`lib/clip-fade.ts`: a clip that fades is two animations), `foldAround` (folds).
A file's own transition built on these is listed in `RUNTIME_WRAPPERS` in the migration map test.

## CSS state transitions stay CSS

A compositor-only transition of an element itself (a chevron turning, a switch's thumb, a swipe snapping
back, a hover fade; `transition-transform`, `-opacity`, `-colors`) isn't choreography and clashes with
nothing: it stays CSS, at the tokens (`--motion-fade`; the `motion-chevron` utility). What doesn't:
`transition-all`, `transition: all`, and a transition of a size or a place (height, width, top, left, inset,
margin) are debt: the migration map counts them. Colour-only `transition-all` in the UI kit is narrowed to
the colours it changes.

## Declared exceptions

Some looks can't be had with transform, opacity and clip. They say so, with why, and the migration map
counts each as a `layoutException` so a new one shows in review:

- **`animateLayout(el, keyframes, options, why)`** (`self-check.ts`): a raw animation that lays the page out
  on purpose; the self-check doesn't report it. Today: the phone bar's shadow following its card (a clip cuts
  no shadow, a scale stretches its blur), the list's margin making room for the side panel, the list's sheet's edges as the sidebar folds (`glideSheet`: a clip can't grow it past its box or keep its ring), the calendar's To schedule room (its width, as the
  sidebar's), and the
  phone card's stand-in rounding its corners to full screen's as it grows (no frame has a radius), the
  sign-in card's height between screens (a centred card with a shadow: a clip can't grow it or cut its
  shadow; its content is held level against it by a second `animateLayout`, on the same thread and clock: a transform would run on the compositor and drift from the card while the main thread stalls).
- **`// motion-exception: <why>`** on the line or the line before: for what isn't an `animateLayout` call (a
  CSS transition that has to lay out: the sidebar's width; a progress bar filling by its width; an animation of
  a pseudo-element or of nothing but a clock, which `play()` can't own).
- **`DECLARED_TRANSITIONS`** (`migration-map.test.ts`): per file, a Svelte transition directive that
  stays on its own, with why (a directive can't carry a comment). Today MobileNav's `ghostIn`/`ghostOut`.

If a declared exception is the only way, add it with a real reason; if it's only the first way you tried,
it isn't.

## The migration map (a ratchet)

`lib/motion/runtime/migration-map.test.ts` counts, per file, every animation outside the runtime:
`.animate(`, Svelte `transition:`/`in:`/`out:`/`animate:` directives, tw-animate classes, stacked
animations (`composite: add`, `stackOn`), `transition-all` and layout CSS transitions, plus the declared
`layoutException`s. `migration-map.json` holds the counts. The test fails when a count **goes up** (a new
animation outside the runtime: put it on `play()`, or declare it) and asks for the file to be rewritten
when one goes **down** (the ratchet tightens):

```
UPDATE_MOTION_MAP=1 npx vitest run --project node src/lib/motion/runtime/migration-map.test.ts
```

It skips the runtime itself, the motion lab, tests and `routes/dev`. It also checks that every
`RUNTIME_WRAPPERS` entry still calls into the runtime, so the list can't go stale. The goal is an empty
map apart from the declared exceptions.

## The self-check

In dev builds, under vitest and wherever a page asks (`window.__motionChecks = 'report' | 'strict'`, or
`<html data-motion-checks>`), `play()` and the watchers report what breaks a rule into
`window.__motionViolations` (and `console.error('motion-violation …')`; `strict` throws). A production build
checks nothing. The rules (`self-check.ts`, `Rule`):

| rule              | means                                                                                                                |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| `start`           | the first frame isn't where the element was drawn before the change (pass `drawn`)                                   |
| `end`             | the last frame isn't where the layout has it                                                                         |
| `plan`            | the plan broke a rule of `checkPlan` (a jump, a turn back, a stop short), or the element moved a frame after the end |
| `stacking`        | a z-index written during a play                                                                                      |
| `detached`        | a motion played on an element no longer on the page                                                                  |
| `layout-property` | a raw `.animate()` changes a property the compositor can't play (`watchAnimate`)                                     |
| `two-systems`     | another system animates an element the runtime moves                                                                 |
| `outside`         | a row moved in the layout with nothing animating it or around it (`watchRows`)                                       |

**`KEPT_RULES` fail tests:** `start`, `end`, `stacking`, `plan`, `detached`, `layout-property`. `outside`
and `two-systems` are reported only, and join `KEPT_RULES` when no call site breaks them any more.
A report means the code is wrong; don't relax the rule, fix the call site (or declare an exception).

## On the compositor, checked

What Chrome can't hand to the compositor plays on the main thread: it paints every frame and waits for
whatever else runs there (a phone drew the card's morph in 2 frames over 390 ms).
Traced on Chromium 159, these go to the main thread even though they look composited:

- **A clip whose ends aren't the same shape:** round corners at one end, none (or `round 0`) at the other.
  `play()` gives the square end 0.01 px corners (`clipKeyframes`).
- **A clip with an empty end** (covered all the way: a row uncovered from nothing, a leave covered to
  nothing). Stop half a px short with `shut(h)` (`plan.ts`), only at an end at opacity 0.
- **A drop-shadow's strength** (a `filter`): fade the layer it's cast on by opacity instead
  (`grow-shadow.ts` `standIn(…, { fade: true })`). Where a ride rests (the open's end, the close's
  start) the stand-in's shadow and the card's own aren't drawn alike: a copy of the card's own on a box
  at rest cross-fades with it while the card is within half a px of rest (ride.ts `restWindow`), so
  the card's own takes over pixel for pixel (swapped at the end, the dark card's top row popped 6/255
  brighter; `card-shadow-ends.spec.ts`).
- **Anything of an element that starts unseen** (`visibility: hidden`, or a `visibility` transition in the
  same change): hide it only once it has faded out (`visibility 0s <its duration>` on the hidden state), show
  it at once.
- **A custom property** (`@property`), and one that inherits restyles everything under it every frame.

On the compositor isn't free either: **a clip-path animation draws its mask again on every frame**, and
a filter (a drop-shadow) blurs again whenever what's under it moves. On a full-screen layer a phone's
GPU can't keep up: the card's grow to full screen and back dropped a third to half of a 120 Hz
phone's frames (jlmcOMlQ). There the phone card is cut by moves alone (morph.ts `moves`,
`morph-surface.ts`): the card clips what it holds at its own edge (`overflow: clip`), moved, its
content moved back; its surface two clipping boxes moved to its top and bottom edges; its shadow a
box-shadow on a box moved and stretched as it fades. Every layer is drawn once and moved.
`card-morph-cost.spec.ts` holds it: no tile drawn more than twice under the finger or after it
(`frame-cost.ts` `redrawn`).

`e2e-motion/motion-cost.spec.ts` (motion:check's full run: nightly and releases, on the built image)
traces every `SMOKE` scenario at 4× CPU and fails on an animation the main thread plays (not one of an
element that starts unseen: the cases above with "unseen" are rules, not checked), apart from those `frame-cost.ts` `drawnOnMain` lets through (unseen
elements, colours, strokes drawn on, declared layout exceptions) and those listed in
`e2e-motion/on-main.json` (today's, to be moved: a ratchet; `UPDATE_ON_MAIN=1` after moving one).
`MOTION_COST=1` surveys any scenarios' cost per action instead (main thread by kind, longest tasks,
restyles, paints).

## The motion-on e2e smoke suite

The e2e suite runs with reduced motion, where plays are fades and the row watchdog is off, so it sees no
motion. `pnpm test:e2e:motion` (in `apps/web`, `E2E_MOTION=1`) runs the smoke specs with motion on, one
per surface: rows coming, checking off, moving, filtering, drag, the card on desktop and phone, a card
closed while it opens, a new task, menus, sheets, Undo, keys. After each test the fixture reads
`window.__motionViolations` (`e2e/helpers.ts`); a report of a `KEPT_RULES` rule fails the test. New motion
on a surface gets a spec there that drives it with real input.

## How to debug a report

1. **Read the violation:** rule, `what` (a motion key, test id or selector) and detail. In a spec it's attached
   to the test; in the app, open the console or read `window.__motionViolations`.
2. **`two-systems` or `layout-property`:** find who else animates the element (`el.getAnimations()`: the id of
   ours is `motion-runtime`, others show their name or properties). Move it onto `play()`, or declare it.
3. **`start`/`end`:** the layout changed before the motion noted where things were (a path without `mark*`
   or `flipRows`), or the plan's end isn't where the layout settles (the layout changed again meanwhile).
4. **`plan`:** the same checks run in unit tests: reproduce with `planLayout`/`interrupt` and `checkPlan(plan)`
   in a `*.test.ts` first (red before), fix, then the browser.
5. **A jump the checks don't catch** (a handoff, a compositor flicker): see it in the playground at 1x, with
   a CDP screencast, not `page.screenshot` loops; reproduce flakes on a production build with several workers.
   Unit tests prove the planners' math, not compositor behaviour: one browser spec per primitive guards that.
6. A fix for a reported jump gets a test that fails before and passes after; a second failed fix for the
   same animation means the structure is wrong (two nodes where one could persist): stop and rethink.

## Tokens

Durations (ms), `MOTION` in `lib/motion/tokens.ts`: fade 120, pop 160 in / `popOut` 120, move 240, sheet 260 /
`sheetOut` 220, morph 380, panel 320. Curves: `out` (cubicOut, entering and moving), `inOut` (morphs
between two shapes on the screen), `sheet` (sheets and drill-ins), `in` (what leaves quickly), `ease` (CSS
`ease`, the UI kit's menus and dialogs) and the + button's spring. TS: `EASE` (`tokens.ts`) as CSS strings,
`CURVES` (`plan.ts`) as functions for planning; CSS: `--motion-*` and the Tailwind `ease-*` theme in
`layout.css`. New animations use these, never literal numbers. Exempt (approved designs of their own): the
check-off sequence (`DONE_MS`), the flash, the + button family; they follow every other rule.

## Rules that hold for every motion

- **Rest on whole pixels.** Things that hand over (a row's title and its card's) are lined up by what's
  drawn, so letters land on the same pixel rows. Tailwind's spacing steps are rounded at build time
  (`lib/whole-pixels.ts`); other rem lengths that set a box's height go through `round(…, 1px)`. The root
  font is 17 px.
- **A scale carries size, nothing else.** Text scaled from one element's size to another's (a row's title
  into its card's) looks like each only at its own size: letter spacing set in em, a font's optical size
  (opsz cut per size), weight, features and line breaks don't scale, and the compositor draws a layer
  whose scale animates from one raster at its largest scale without its sub-pixel place (2–9 % heavier
  or lighter, up to half a pixel off). Where scaled text hands over to text at rest, the frames near
  that end show a twin of the text at rest there instead: a still copy in a layer of its own that only
  shows or not (ride.ts `handover`, FloatTaskCard `rowTwin`/`cardTwin`). Never two copies of a text
  faded over each other: they draw it heavier, dimmer or twice; they swap on one frame. Never carry the
  twin on a moving parent: its letters' line went a device pixel off at 1.5x. Where the row draws
  its title otherwise than its style says, no twin can be drawn as it: the scaled title lands on
  the size and baseline it's drawn at (FloatTaskCard `drawnLine`), not the style's (6 % too big
  and 2 px off in Brave on Linux at 1.25x, card-title-jump). `title-ends.spec.ts`
  compares the ride's ends with the text at rest, `title-frames.spec.ts` every frame's brightness on an
  LCD screen and its way, never back or past where it lands (card-title-jump, card-title-raster,
  card-title-flash). Judge such frames running (`playbackRate` near 0), never paused: a paused
  animation is drawn by the main thread as at rest.
- **Text lands on device pixels.** Text at rest stands on whole device px; a moving or scaled layer is
  drawn where it is, to a part of one. A ride starts and lands its text on the device pixel row text at
  rest stands on (FloatTaskCard `onPixel`), and what rests in a layer of its own (the card: kept closing,
  on phones always) rests on whole device px (`devicePx`): kept on a part of one, its text was drawn a
  device px off (the card's title rode a pixel low closing at 1.5x).
- **A scale across is measured, not the sizes' ratio.** Text isn't drawn as wide as its size says
  where letters stand on whole device px (Linux without subpixel positioning: Brave, Chrome's
  headless shell): each size rounds its advances its own way, up to 2.6 % off the ratio. The card's
  title scales across by its row's first line's measured width (ride.ts `across`, FloatTaskCard
  `rowAcross`), up and down by the sizes' ratio: by the ratio it landed 0.4 % narrower than its row's
  closing and "grew" to it as the row showed (card-title-jump). `title-path.spec.ts`' `wide row` and
  `narrow row` types and its step check guard it.
- **Text that grows as it moves goes in a straight line.** Its move and its size go on one progress, so
  every letter goes straight from where it starts to where it lands. Never a size on a stretch of its
  own: its first line went on its way, its other letters bent (a phone's last letter went 4.6 px back
  and then out, card-title-jump). A still copy (a twin) only takes over where the scaled text is
  drawn at its size already, half a device px at most from its letters (ride.ts `rideWindow`,
  `MATCH`), following the line's middle (`twinPoint`). `title-path.spec.ts` follows its first and
  last letters on every frame.
- **Measure at the screen's own density.** A context's `deviceScaleFactor` lays the page out in whole
  CSS px and scales it after: text at 1.25x a device px off where Chrome draws it, a translate moved by
  whole CSS px. Pixel specs at 1.25x, 1.5x or a phone's density use `e2e-motion/screen.ts` (a real
  `--force-device-scale-factor` screen).
- **LCD letters at rest, grey-scale ones moving.** A screen with ClearType-like text (Windows, most Linux
  desktops under 2x) draws LCD letters only on still, opaque layers, a little heavier and brighter than
  the grey-scale ones of every layer that moves or fades. LCD letters at rest were chosen over the
  same letters all the way (a row layer made them grey-scale): the step the frame a copy takes over is
  accepted, and `title-frames.spec.ts` compares the moving title with the rest drawn in grey-scale.
- **Following the finger:** what a finger holds is where the finger is on every frame, no transition on it;
  only when let go does it animate, from where it's drawn (`hold`/`letGo`).
- **Never a frame of nothing:** when one panel takes the place of another, the old one fades out over the new
  one coming in; a layer that folds back at a motion's end can draw one frame empty (`keep`).
- **A clip waits for the main thread, a transform doesn't:** where the main thread may be busy at the first
  frame (a sheet's calendar panel), slide the sheet and counter-slide its content instead of clipping.
- **An element's edges move by its clip or by its translate, not both at once:** Chrome can draw the clip
  a frame behind the translate, and the surface shows past where it's going for a frame or two (the
  phone card shrinking from a full screen pulled down showed a band of its colour over the rows above,
  hBvJP1vi). Put the move into the clip and move the content inside (`morph.ts` `morphAt`): content a frame
  ahead of the clip is cut at the edge, never drawn past it.
- **A clipped surface gets at most one `drop-shadow()`:** each more cost a phone a lot; draw a hairline or a
  near shadow as a layer clipped along (`.pill-rim`), a far shadow as a layer moved with the shape.
- **Sticky headings** stay where they're stuck while the rows around them move; they move only when they
  really move.
- **No View Transitions inside a list:** they turn the page into pictures (taps and scrolling blocked, scaled
  text blurred). Page changes only (Back and Forward's nudge).
- **What can wait waits for the motion:** while a `play()` runs, work that isn't the user's
  input holds for it, at most `HOLD_MAX_MS` (600 ms, the longest motion) each time (one merge in all, however many steps): a sync's merge (the engine's
  `beforeMerge`) and the read that shows what changed elsewhere (`lib/workspace/data.svelte.ts`) wait in
  `holdForMotion` (`lib/calm.ts`, on `afterPlays` in `runtime/play.ts`); a read someone waits for (an
  edit's) lets it go at once. Anything new of that kind awaits `holdForMotion()` too, outside any storage
  transaction. Guarded by `e2e-motion/sync-hold.spec.ts`.
- **The tap's own work** that its first frame doesn't need goes after it (`afterFirstFrame`, `afterTap`),
  and nothing that walks every task runs in it (`coldPath`, the hot-path guard):
  [development.md](development.md#a-tap-does-only-its-first-frame).
- **Smooth scroll** only where nothing else moves with the scroll; wait for `scrollend`, never a timer.

## The first frame: a budget per interaction

A tap, a key or Back that starts a motion does its work before the motion's first frame; all of it is a
frame the user waits for (a phone's open of a long task: 300–1500 ms at 4× CPU). What it costs
there is counted, not timed (`e2e-motion/first-frame.ts`): from the input to the end of the frame the
motion begins in, the **elements restyled** (each restyle counted, so the same card restyled three times
is three cards) and the **elements built**, from a Chrome trace at 4× CPU. Counts don't depend on the
machine's speed, so a budget holds on a loaded runner.

`e2e-motion/first-frame.spec.ts` (motion:check) holds each interaction in its `BUDGETS` to its counts, and
to its motion beginning in the first frame, on what it moves (the card by default: `within`), drawn. On a
dev build (a local `pnpm motion:check` without `MOTION_BASE_URL`) it skips: the self-checks restyle more. A new interaction to guard is one line there (scenario,
action, the counts as measured on a production build, about a tenth on top). Over budget, survey it:

    MOTION_FIRST_FRAME=1 FIRST_FRAME_WHY=1 MOTION_ONLY=<ids> pnpm motion:check first-frame --workers 1

`FIRST_FRAME_WHY` names the script that forced each restyle of many (on `vite dev` with function names;
`MOTION_BASE_URL` on a production build for the real counts: the dev build's self-checks restyle more).
What made a tap restyle more than it builds:

- **A read right after a write** restyles everything the write touched, again at the frame: read first.
- **An inherited property on a root** (`visibility`, a custom property) marks all under it: hiding a card
  while it's placed in the same task hides nothing (no frame is drawn) and restyled all of it twice.
- **`bind:offsetHeight` / `bind:clientWidth`** read the size as the element is built: in a tap, use
  `offsetHeight` from `lib/observed-size.ts` (`{@attach …}`), whose first value comes after the frame's
  layout and before its paint.
- **`window.innerWidth` lays the page out on a phone** (Chrome, with a viewport meta): in a tap, size by
  `screen.width` until a ResizeObserver says (`clientWidth` in `lib/observed-size.ts`).
- **An attribute a descendant selector uses, flipped on a root** (`[data-sheet][data-half] [data-sheet-scroll]`)
  restyled all under it: give it in the markup what it starts with, not in the tap.
- **Reads first, then writes** (BottomSheet's `show`): the first read styles what was just built, once;
  a flush after writing to a few elements (a transition's start) restyles only those.

## The workflow

Most animation bugs were at the frame where one element hands over to another (a row to its card), on
a trigger nobody checked (Escape works, Back on a board doesn't), or a scroll nobody set (a measurement
shrank the list for a frame and the browser clamped its scroll). Screenshots and e2e don't see a
one-frame jump, and reading the code isn't a check.

1. **Write the motion contract** first: what moves, which element is there from start to end and where
   elements hand over; durations and curves from the tokens; every trigger (Escape, Back, a tap outside,
   another row) and layout (list, board; phone, desktop) it runs in.
2. **Add or extend a scenario** in `lib/motion-lab/scenarios.ts` (`DEMO_LISTS` is the demo data; new
   actions go into `MotionAction` and `stage.ts`'s `gesture()`). Add it to `SMOKE` only for a surface
   with none, or for a bug the self-checks can't see.
3. **Build it in the app, looking at it in the playground** (`/dev/motion?scenario=<id>`), not in a
   separate mockup.
4. **Run `pnpm motion:check -g <scenario>`** until it passes (`MOTION_VIDEO=1` records videos into
   `apps/web/motion-results/`); full passes run in CI. For text that should stand still, also
   `apps/web/dev/pixel-check.ts`.
5. **Stop rule:** when the second fix for the same animation fails, stop patching and look at the
   structure (two nodes where one could persist, two systems moving one element).

Slow motion slows CSS and Web Animations, but not `setTimeout`, smooth scrolling or dropped frames:
judge at 1x. After changing the stage, the playground or how the app is served, also open `/dev/motion`
on the production build: `vite dev` sends none of the server's headers.

## Looking at it

The playground `/dev/motion` (the real app on demo data, slowed down, paused, recorded) and the labs
(`/dev/<name>`), at 1x, on a 1x desktop screen and on a phone. `pnpm motion:check` plays the
motion lab's smoke scenarios (`SMOKE` in `lib/motion-lab/scenarios.ts`: about one per surface and device, and
those that guard a bug the self-checks can't see) with real input and reads the probe's findings (jumps,
handoffs, pops, flashes, jitter, fractions); the other scenarios stay in the playground's list; `apps/web/dev/pixel-check.ts` screenshots a title on every frame
at 1x, 1.25x and 1.5x. The frame telemetry (`lib/telemetry-frames.ts`, when telemetry is on) shows dropped frames on
real phones and laptops.

On a push, `motion:check` plays at most those smoke scenarios and `e2e-motion/conform.spec.ts`, narrowed to
what the change can reach (`packages/release/src/motion-gating.ts`). The bug guards (every other e2e-motion
spec) run in the nightly full run (ci.yml) and in a release's own run.
