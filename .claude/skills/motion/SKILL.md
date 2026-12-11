---
name: motion
description: How to build and change animations in the Ensydo app so they come out smooth: the motion contract, the /dev/motion playground (the real app on demo data, slowed down, paused, recorded frame by frame) and `pnpm motion:check`, which fails on jumps. Use before adding or changing any animation or transition (opening/closing a task in place, sheets, rows folding, morphs, FLIP), when turning a mockup or artifact's animation into app code, and when the user reports a jump, flicker or janky animation.
---

# Motion in the Ensydo app

**The standard is `docs/motion.md`** (FLIP for layout changes, only transform/opacity/clip per frame, one
system per element, interruptible, whole pixels at rest, the checks). This skill is the workflow around it.

## Why animations went wrong before

Read this first: it's what the steps below guard against.

- **A mockup animates a toy, the app animates a handoff.** In an artifact one element moves from A to
  B. In the app the card and its row are different nodes, appearing and disappearing in `{#if}` and
  keyed eaches, data is re-read mid-motion, and Svelte transitions, Web Animations, vaul and the FLIP
  layer all move things. Nearly every bug was at the frame where one element hands over to another
  ("no jump at the end" was fixed four times).
- **Screenshots and e2e can't see motion.** A one-frame 30 px jump passes both. "Looks like it
  should work" from reading the code isn't a check.
- **Fixing one trigger.** Escape, Back, a tap outside, another row; list, board; phone, desktop: each
  takes another code path to the same animation. A fix checked only Escape in a list, and Back on a
  board was still broken.
- **A scroll nobody set.** The list jumped 14 px in one frame and no code scrolled it: a measurement
  laid the card out at its row's height for a moment, the list got shorter than its scroll, and the
  browser clamped the scroll. Keep an element's outer size while measuring it in another
  state, and when hunting such a jump, wrap `getBoundingClientRect`/`offset*` reads and `scrollBy` in
  the stage to log a stack trace when the list's `scrollTop` changes.
- **Several callers easing one scroll.** A per-frame ease ("30% of what's left") called from the frame
  loop, a ResizeObserver and a focus handler steps three times a frame: one step per frame
  (`document.timeline.currentTime`).
- **Slow motion lies when code waits on plain timers.** The debug speed slows CSS and Web Animations;
  `setTimeout`, smooth scrolling and dropped frames aren't slowed with them, so a slowed recording
  can show jumps that don't exist at full speed. Judge at 1×, use slow motion to look.

## The workflow

1. **Write the motion contract** before code (in the task, or the mockup's notes):
   - what moves, which element is there from start to end, and where elements hand over;
   - durations and curves from the tokens (`MOTION`/`EASE` in `src/lib/motion/tokens.ts`, the
     `--motion-*` CSS variables) and the seven rules in `docs/decisions/` ("One motion system");
   - every way it's triggered and every layout it runs in (the matrix the check must cover).
2. **Add or extend a scenario** in `apps/web/src/lib/motion-lab/scenarios.ts`: which list (demo data
   is `DEMO_LISTS` there), which task, viewport, device prefs, and the `sequence` of actions. New
   kinds of action go into `MotionAction` and `stage.ts`'s `gesture()`. `motion:check` plays only the
   ids in `SMOKE` there: add yours only for a surface with none, or for a bug the runtime's
   self-checks can't see (cite its task); otherwise it's for the playground and your own runs
   (`MOTION_ONLY=<id>` plays any scenario on the stage, `-g` only those in `SMOKE`).
3. **Build it in the app, looking at it in the playground**, not in a separate artifact: there's
   nothing to translate afterwards. Artifacts stay for exploring how something should look.
4. **Run the motion check** until it passes, then the normal checks: while iterating, locally only
   the scenario you're changing (`AGENTBOX_KEEP=1 pnpm motion:check -g <scenario>`); every full pass
   (all scenarios, or several) goes to the runners: push your branch, then
   `dev/remote-check motion` or `dev/remote-check motion:<spec>,<spec>` (a production build, on the
   fastest runner that's online; VE13XBUi). For text that hands over or
   should stand still (a task's title), also `dev/pixel-check.ts` (the letters' pixel rows per frame at
   1x, 1.25x, 1.5x).
5. **Show the user a recording before it ships** for anything they'll notice:
   `MOTION_VIDEO=1 pnpm motion:check -g <scenario>`, or the playground link.
6. **Stop rule:** when the second fix for the same animation fails, stop patching. Look at the
   structure (two nodes where one could persist, two systems moving one element) and talk it through
   with the user.

Design rules that keep handoffs clean (in full: `docs/motion.md`): the layout changes at once and FLIP
covers it (never animate height, margins or paddings); one element persists through an animation where possible;
where two must swap, they swap at identical geometry (the probe checks it); never let two systems
(a Svelte transition, a WAAPI animation, vaul, FLIP) move the same element at once; timers that wait
for an animation use `slowed()` from `src/lib/animation-speed.ts`.

## The playground: /motion

`http://<dev server>/dev/motion?scenario=<id>` (e.g. on a `vite dev`). The stage in the frame is the real app (`window.name ===
"motion-stage"` boots `src/lib/motion-lab/stage.ts` instead of logging in): its own IndexedDB with the
demo lists, no server and no sync, device settings in memory (`src/hooks.client.ts`). It never
touches the viewer's own data or settings, and needs no API server.

- Scenario picker, viewport (desktop 1280×800 or phone 390×844, scaled to fit), Dark.
- Speed 1× to 1/50, Pause, Step (16 ms of animation time), Reset (fresh demo data).
- The scenario's actions as buttons, and Run the sequence.
- Record: each action is recorded by the probe and shown with its findings, a timeline of every
  element's top edge (the scenario's task in colour) and a wireframe of any frame to step through.
  Copy as JSON for a bug report.

## The check: `pnpm motion:check`

Full passes run on the runners (`dev/remote-check motion[:<spec>,…]`, step 4); on the box only
one scenario (`-g`) while you iterate. Plays every scenario with real input (mouse, touch, keys, Back) at 1×, twice, and fails on what
both runs find. Needs no API server: it starts `vite dev` on 8797 + 10·TEST_INSTANCE (or set
`MOTION_BASE_URL`). About 1.5 minutes. Results in `apps/web/motion-results/`: `report.html`, a JSON
recording per action, and videos with `MOTION_VIDEO=1`. Options: `-g <scenario>` or
`MOTION_ONLY=a,b`, `MOTION_RUNS`, `MOTION_SPEED`, `MOTION_WORKERS`.

`vite dev` sends none of the deployed server's headers and has no service worker. After changing
the stage, the playground or anything about how the app is served, also open `/dev/motion` on the
production build (`pnpm --filter @ensydo/web build`, then `TEST_INSTANCE=n tsx dev/e2e-server.ts` in
`apps/server`). The server only lets this origin frame `/?motion-stage`; every other page refuses
frames (otherwise the playground shows a blank, broken frame on a deployed server).

What the probe (`src/lib/motion-lab/probe.ts`) reports, from every row, the card open in place and
their titles on every frame:

- **jump**: something moves far faster in one frame than on the frames around it (by px per ms).
- **handoff**: the card takes over from its row (or back) somewhere else: titles compared by where
  their letters are, a row and its card by top and height.
- **pop**: something appears or disappears at full opacity in the middle of the list.
- **flash**: opacity changes by more than half in one frame.
- **jank**: any of these on a frame that took over 50 ms (dropped frames). Listed, doesn't fail.

What only one run found is listed faded: timing on a busy box, or a race worth a look. To see a
finding, open the scenario in the playground, record the action and click the finding: the wireframe
shows that frame. For how smooth animations are on real devices, see the frame telemetry
(`src/lib/telemetry-frames.ts`, `apps/web/dev/frames-check.ts`) and HyperDX.

**What a tap costs before its motion moves** is held to a budget too (`e2e-motion/first-frame.spec.ts`,
docs/motion.md "The first frame: a budget per interaction"): elements restyled and built from the
input to the motion's first frame, counted from a trace at 4× CPU, and the motion beginning in the
first frame. A new or changed interaction that starts a motion (opening, closing, a sheet, a menu)
gets a line in its `BUDGETS`; over budget, `MOTION_FIRST_FRAME=1 FIRST_FRAME_WHY=1` names the reads
that forced each restyle.
