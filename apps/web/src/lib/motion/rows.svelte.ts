/**
 * Rows: moving between places and views, leaving, lifted out to cover, checked off, flashed.
 * Split out of motion.svelte.ts, which re-exports what the app uses.
 */
import type { TransitionConfig } from 'svelte/transition';
import { KeyedSet } from '#lib/keyed-set.svelte.js';
import { slowed } from '#lib/animation-speed.js';
import { labeled, labelMotion } from '#lib/motion-label.js';
import { reducedMotion, labMs, MOTION, DONE_MS } from './tokens';
import { positionHolds, holdPosition } from './layers.svelte';
import { appLeaves } from './runtime/app-leaves';
import { CURVES, REST, shut } from './runtime/plan';
import { play, settle, type Playing } from './runtime/play';
import { motionIn } from './runtime/transitions';

/** Tasks just checked off: shown checked for a moment before they move to Completed. */
export const checking = new KeyedSet<string>();
/** A task's box shows checked: done, or being checked off (from the tap on, before it's stored) */
export const ticked = (task: { id: string; completedAt: string | null }) =>
  !!task.completedAt || checking.has(task.id);

/**
 * Tasks checked off or moved to another section while open in place: their card closes first
 * (no scrolling to them after, no light: they go on elsewhere).
 */
export const closingFirst = new KeyedSet<string>();

/**
 * How long a checked task stays in place before it moves: an accent wash grows out of its checkbox,
 * waits and the row fades out (DONE_MS; layout.css [data-checking]). Without motion, a short look
 * at the tick.
 */
export const checkPauseMs = () =>
  reducedMotion()
    ? 350
    : slowed(
        labMs('--done-wash-ms', DONE_MS.wash) +
          labMs('--done-hold-ms', DONE_MS.hold) +
          labMs('--done-exit-ms', DONE_MS.exit),
      );

/**
 * Tasks that just changed between open and completed: their rows slide out of one place and into
 * the other. Every other row appears and goes instantly (switching views, syncing).
 */
/** What's shown (a view and its layout): rows only slide within the view they were moved in. */
let viewKey: () => string = () => '';
/** Dragging: rows come and go at once (the drag moves them) */
export let dragging: () => boolean = () => false;
export function setViewKey(fn: () => string, isDragging: () => boolean) {
  viewKey = fn;
  dragging = isDragging;
}

// Not reactive on purpose: only read when a transition starts. Task → the view it moved in.
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const moving = new Map<string, string>();
/**
 * `ms`: how long the mark lasts (checking off waits before the row moves; an edit that shows at
 * once needs only a moment, so later changes to the row don't slide by mistake).
 */
export function markMoving(id: string, ms = 1500) {
  const view = viewKey();
  moving.set(id, view);
  movedAt = performance.now();
  movedIn = view;
  afterShown(() => {
    if (moving.get(id) === view) moving.delete(id);
  }, ms);
}

/** Marks' ends waiting for an edit's read to show (`viewShown`) */
let waitingShown: (() => void)[] = [];
/** Local edits asked for and not shown yet (workspace/data's `edit`, its queue too) */
let editing = 0;
/** Longest a mark waits for an edit's read (a stuck edit) */
const SHOWN_WAIT_MS = 5000;
/**
 * Runs `end` `ms` from now; if an edit is still under way then, `ms` after its read is shown: the
 * change a mark is for shows with that read, and on a busy device the edit's queue, write and
 * read took longer than a mark lasts: the row came or went at once and the rows around it jumped
 * (yWoCS3eQ). (A mark no edit follows, a card opening, still lasts only its time.)
 */
function afterShown(end: () => void, ms: number) {
  setTimeout(() => {
    if (!editing) return end();
    let done = false;
    const later = () => {
      if (done) return;
      done = true;
      setTimeout(end, ms);
    };
    waitingShown.push(later);
    setTimeout(later, SHOWN_WAIT_MS);
  }, ms);
}
/** An edit is asked for (workspace/data); the returned function ends it, once its read is shown. */
export function editStarted() {
  editing++;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    // (A read that showed nothing new: the marks waiting go on now.)
    if (--editing === 0) viewShown();
  };
}
/** A read of the data was just shown (workspace/data): marks' time starts now. */
export function viewShown() {
  const starts = waitingShown;
  waitingShown = [];
  for (const start of starts) start();
}
// Not reactive, like `moving`.
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const regrouping = new Set<string>();
/**
 * A task moved to another section of the list shown (another column of a board): its row there is
 * a new element, which glides over from where the old one was (lib/flip.ts); the old one goes at
 * once.
 */
export function markRegrouping(id: string) {
  markMoving(id);
  regrouping.add(id);
  afterShown(() => regrouping.delete(id), 1500);
}
/** Moved to another section here: its row glides there as one */
export const regrouped = (id: string) => regrouping.has(id) && movedHere(id);
/** How long the mark of a row that comes or goes at once lasts (added, trashed, restored, moved) */
export const QUICK_MARK_MS = 600;
/** Moved in the view shown: it slides (another view now: its rows come and go at once) */
export const movedHere = (id: string) => moving.has(id) && moving.get(id) === viewKey();
// Not reactive, like `moving`.
// eslint-disable-next-line svelte/prefer-svelte-reactivity
export const leaving = new Set<string>();
/** Going for good (`markLeaving`) */
export const isLeaving = (id: string) => leaving.has(id);
/** A task going for good (trashed): its row folds away, and so does its card open in place. */
export function markLeaving(id: string) {
  markMoving(id, QUICK_MARK_MS);
  leaving.add(id);
  afterShown(() => leaving.delete(id), 1500);
}

/** When a row last left or came by an action (an empty list fades in after it, not under it) */
let movedAt = -Infinity;
let movedIn = '';
/** A row just slid away or in (within `ms`), in the view shown */
const movedRecently = (ms = 600) => performance.now() - movedAt < ms && movedIn === viewKey();

/**
 * The rows and cards of a view that's being left (ListColumn marks them before the DOM changes):
 * they go at once, no outro (a list switch just brings the new one in, lib/list-switch.ts; Back has
 * its View Transition), and Svelte keeps all of the old list's sections until the last outro in them
 * has ended: one that never did left them under the new list (z4Rz12VF).
 * (Marked, not timed: on Back the old rows' outros start an update later than the view changes.)
 */
let leftView = new WeakSet<Element>();
export function markViewLeaving(column: HTMLElement) {
  const nodes = column.querySelectorAll<HTMLElement>(
    '[data-testid=task][data-task-id], [data-place-card], [data-testid=subtasks-away]',
  );
  leftView = new WeakSet(nodes);
  // Going already (Svelte made it inert): its outro ends now. On Back a card open in place starts
  // closing an update before the view changes, and its outro alone held the old list's sections.
  for (const el of nodes) if (el.inert) endOutro(el);
}
/**
 * Ends the animations on `el` itself, Svelte's outro among them, on every frame until it's gone (a
 * second at most): Svelte starts its outro's animation late, after a stand-in for its delay.
 */
function endOutro(el: HTMLElement) {
  const until = performance.now() + 1000;
  const end = () => {
    if (!el.isConnected || performance.now() > until) return;
    for (const a of el.getAnimations())
      if ((a.effect as KeyframeEffect | null)?.target === el)
        try {
          a.finish();
        } catch {
          // (Endless: nothing to end it at.)
        }
    requestAnimationFrame(end);
  };
  end();
}
/** The view `node` was in is gone (an outro), or it's back in one (an intro: no longer marked) */
export function viewLeft(node: Element, options?: { direction?: 'in' | 'out' | 'both' }) {
  if (options?.direction === 'out') return appLeaves() || leftView.has(node);
  leftView.delete(node);
  return false;
}

/** When a section or group was last folded or unfolded: its rows slide away or in. */
let groupFoldAt = -Infinity;
/** A fold was marked in the task running now: the flush it causes is still under way */
let foldTask = false;
export function markGroupFold() {
  groupFoldAt = performance.now();
  if (!foldTask) {
    foldTask = true;
    setTimeout(() => (foldTask = false));
  }
  // What's on the screen is measured now, before the fold changes it (lib/flip.ts).
  beforeFold();
}
/**
 * Whether rows going or coming now go with a fold (markGroupFold): those of the flush it causes,
 * however long that takes, or within `ms` of it. Each row in sight takes ~10 ms to start its
 * cover, so a fold of a screenful used up 60 ms by its eighth row: those after it, out of sight,
 * got no motion and stayed in the layout, sliding up into sight under the rows covered
 * (akDukVij, red under load on the runners).
 */
export const foldsNow = (ms = 60) => foldTask || performance.now() - groupFoldAt < ms;

/**
 * The rows are about to move for something that isn't new data (a task held in place while open
 * goes where its sort puts it, as it closes): measured now, they glide there (lib/flip.ts).
 */
export function glideNext() {
  beforeFold();
}

/** lib/flip.ts's measure before a fold, set by flip.ts */
let beforeFold = () => {};
export function setBeforeFold(fn: () => void) {
  beforeFold = fn;
}

/**
 * A row (or a block) that just came, uncovered from its top by a clip as it fades
 * in, while what's below it glides down (lib/flip.ts, `foldAround`). `h`: its height, when it was
 * just measured (lib/flip.ts: read again after other rows' motions were written, each forced a
 * layout).
 */
export function revealRow(el: HTMLElement, h = el.getBoundingClientRect().height): Playing {
  labelMotion(el, 'row-reveal');
  return play(
    el,
    {
      key: 'row-reveal',
      kind: 'enter',
      from: { ...REST, opacity: 0, clip: { top: 0, right: 0, bottom: shut(h), left: 0, r: 0 } },
      to: REST,
      duration: MOTION.move,
      delay: 0,
      curve: CURVES.out,
      opacityStops: [[0.7, 1]],
    },
    { keep: false, name: 'row-reveal' },
  );
}

/** A row lifted out (`liftOut`) covered from below as it fades, where it was (motion runtime) */
export function coverRow(el: HTMLElement, height: number, name: string, opacity = 1): Playing {
  return play(
    el,
    {
      key: name,
      kind: 'leave',
      // (From what's seen of it: planned in the track, so a takeover samples what's drawn.)
      from: { ...REST, opacity },
      to: { ...REST, opacity: 0, clip: { top: 0, right: 0, bottom: shut(height), left: 0, r: 0 } },
      duration: MOTION.move,
      delay: 0,
      curve: CURVES.out,
      opacityStops: [[0.3, opacity]],
    },
    { keep: false, name },
  );
}
/** What lets go of each lifted row's parent (`holdPosition`) */
const rowHolds = new WeakMap<HTMLElement, () => void>();
/** What puts each lifted element back (`liftOut`), for `unlift` */
const restores = new WeakMap<HTMLElement, () => void>();

/**
 * A row (or a block) that goes is taken out of the layout at once, laid where it
 * was (its parent holds it), so what's below it can glide up (FLIP) while it's covered. Marked
 * `data-leaving-row`, so FLIP doesn't count it. Returns what puts it back (when it stays after all).
 */
export function liftOut(el: HTMLElement) {
  const parent = el.parentElement;
  if (!parent) return () => {};
  const undo = liftNow(el, parent);
  const restore = () => {
    if (restores.get(el) === restore) restores.delete(el);
    undo();
  };
  restores.set(el, restore);
  return restore;
}

/**
 * A row (or a line under one) that goes out of sight while others go in sight (a section folding,
 * rows moved away): out of the layout at once, with nothing to show. Svelte keeps an element whose
 * outro is over until every outro in its block is: in the layout meanwhile, it slid up into sight
 * under the rows going and popped away at the end (2l08o3rK). `unlift` puts it back.
 */
export function hideAway(el: HTMLElement) {
  // (Going already: once.)
  if (restores.has(el)) return;
  // Hidden with the rows lifted out (`flushLifts`), after all of them were read: hidden at once,
  // each moved the rows after it before they were read (rows above the view, a section folded
  // from its stuck heading, read as out of sight too).
  hides.push(el);
  if (hides.length === 1 && lifts.length === 0) queueMicrotask(flushLifts);
  const restore = () => {
    if (restores.get(el) === restore) restores.delete(el);
    const queued = hides.indexOf(el);
    if (queued >= 0) hides.splice(queued, 1);
    else el.style.removeProperty('display');
  };
  restores.set(el, restore);
}
/** Rows to hide (`hideAway`), not hidden yet (`flushLifts`) */
const hides: HTMLElement[] = [];

/**
 * Puts back an element lifted out (`liftOut`) that stays after all. Svelte ends no outro it
 * interrupts: a row that comes back while it goes (a section folded and unfolded at once, a task
 * gone and back in two syncs) gets no `outroend`, and stayed lifted, laid over what followed it
 * and taking no room (VKG1C5sL).
 */
export function unlift(el: Element) {
  covers.delete(el);
  restores.get(el as HTMLElement)?.();
  // (Its CSS animations stopped by `coverOut`: back, they play again.)
  if (stopped.delete(el)) (el as HTMLElement).style.animation = '';
}
/** Rows whose CSS animations `coverOut` stopped */
const stopped = new WeakSet<Element>();

function liftNow(el: HTMLElement, parent: HTMLElement) {
  // Read now, laid out later with the others that go in this update: one lifted at once would move
  // the next before it's read (they all go in the same frame).
  const r = el.getBoundingClientRect();
  const pr = parent.getBoundingClientRect();
  lifts.push({
    el,
    parent,
    parentTop: pr.top,
    parentLeft: pr.left,
    top: r.top - pr.top - parent.clientTop,
    left: r.left - pr.left - parent.clientLeft,
    width: r.width,
    height: r.height,
  });
  el.dataset.leavingRow = '';
  if (lifts.length === 1 && hides.length === 0) queueMicrotask(flushLifts);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const queued = lifts.findIndex((l) => l.el === el);
    if (queued >= 0) lifts.splice(queued, 1);
    delete el.dataset.leavingRow;
    if (!liftedNow.delete(el)) return;
    for (const prop of [
      'position',
      'top',
      'left',
      'width',
      'height',
      'margin',
      'pointer-events',
      'content-visibility',
    ])
      el.style.removeProperty(prop);
    rowHolds.get(el)?.();
    rowHolds.delete(el);
  };
}

/** Rows read for lifting, not laid out yet (`flushLifts`) */
const lifts: {
  el: HTMLElement;
  parent: HTMLElement;
  parentTop: number;
  parentLeft: number;
  top: number;
  left: number;
  width: number;
  height: number;
}[] = [];
/** Rows lifted out now */
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const liftedNow = new Set<HTMLElement>();

/** Lays out the rows read for lifting (`liftOut`), all at once; lib/flip.ts calls it before it measures. */
/**
 * A row's way of going decided once all the rows going in this update are marked: Svelte asks for
 * the deferred transition this returns in a microtask, all of them together (`taskMotion`). Or
 * sooner, all of them, when something measures the layout without the rows going first
 * (`flushLifts`: a block folding in the same update, `foldAround`).
 */
export function goingSoon(node: HTMLElement, decide: () => TransitionConfig) {
  decisions.set(node, decide);
  return (): TransitionConfig => {
    decideGoing();
    const config = decided.get(node) ?? { duration: 0 };
    decided.delete(node);
    return config;
  };
}
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not shown
const decisions = new Map<HTMLElement, () => TransitionConfig>();
const decided = new WeakMap<HTMLElement, TransitionConfig>();
function decideGoing() {
  for (const [node, decide] of decisions) {
    decisions.delete(node);
    // (Back before it was asked: Svelte took its outro back and made it interactive again.)
    if (node.inert) decided.set(node, decide());
  }
}

export function flushLifts() {
  // (Rows going whose way isn't decided yet: read and queued with the others first.)
  decideGoing();
  // Reads first (whether their parents are positioned), then the writes.
  const statics = lifts.map(
    ({ parent }) => !positionHolds.has(parent) && getComputedStyle(parent).position === 'static',
  );
  const lifted = [...lifts];
  lifts.length = 0;
  const hidden = hides.splice(0);
  lifted.forEach(({ el, parent, top, left, width, height }, i) => {
    rowHolds.set(el, holdPosition(parent, statics[i]));
    liftedNow.add(el);
    Object.assign(el.style, {
      position: 'absolute',
      top: `${top}px`,
      left: `${left}px`,
      width: `${width}px`,
      height: `${height}px`,
      margin: '0',
      pointerEvents: 'none',
      contentVisibility: 'visible',
    });
  });
  // What holds a row may itself have moved up as rows before it went (a subtask's list, after its
  // parent row): the row stays where it was on the screen. (Once more reads, then the writes.)
  const moved = lifted.map(({ parent, parentTop, parentLeft }) => {
    const r = parent.getBoundingClientRect();
    return [parentTop - r.top, parentLeft - r.left] as const;
  });
  lifted.forEach(({ el, top, left }, i) => {
    const [dy, dx] = moved[i]!;
    if (Math.abs(dy) >= 0.5) el.style.top = `${top + dy}px`;
    if (Math.abs(dx) >= 0.5) el.style.left = `${left + dx}px`;
  });
  for (const el of hidden) el.style.display = 'none';
  // The covers of the rows read (`coverOut`), last: writes too.
  const covering = [...covers.values()];
  covers.clear();
  for (const cover of covering) cover();
}
/** Rows' covers read (`coverOut`), not started yet (`flushLifts`) */
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const covers = new Map<Element, () => void>();

/** A Svelte outro covering a row lifted out (`liftOut`), putting it back when it's gone */
export function coverOut(node: HTMLElement, label: string): TransitionConfig {
  // Read now, started with the lifts (`flushLifts`): rows going in one update are all read before
  // any is written (each read after the one before had started its cover forced a layout,
  // lmpxz4Nw). They all start in this task still, before the frame.
  // (From what's seen of it: a row checked off has faded already. The runtime takes over a motion
  // of its own from where it's drawn; one of something else's, from its opacity.)
  const from = parseFloat(getComputedStyle(node).opacity) || 0;
  const height = node.getBoundingClientRect().height;
  const restore = liftOut(node);
  node.addEventListener('outroend', restore, { once: true });
  // (Started with the lifts; once more in case none was queued.)
  if (!covers.size) queueMicrotask(flushLifts);
  covers.set(node, () => {
    // (Its CSS fade, a row checked off, ends here: the cover goes on from where it had it.)
    node.style.animation = 'none';
    stopped.add(node);
    coverRow(node, height, label, Math.min(1, from));
  });
  return labeled(node, label, { duration: slowed(MOTION.move) });
}

/**
 * Whether a row that's there now and wasn't before came by something done here
 * (moved, a fold, a filter) or by a sync, so it's uncovered as it comes (lib/flip.ts)
 */
export const rowMayCome = (id: string) =>
  movedHere(id) || foldsNow(200) || performance.now() - dataChangedAt < 300;

/**
 * A row the page filter hides or shows again in place (the `hidden` attribute, WindowedRows'
 * short lists): it folds away or open with a filter change (markGroupFold), as rows that come and
 * go do, when it's in sight. `done` sets the attribute: at the end when hiding, at once when
 * showing. Returns the animation, or null when it's not animated (done was called already);
 * cancelled, it leaves the row as it is (done isn't called).
 */
export function foldHidden(el: HTMLElement, hide: boolean, done: () => void): Playing | null {
  if (reducedMotion() || !foldsNow()) {
    done();
    return null;
  }
  // Shown at once (lib/flip.ts uncovers it); hiding, lifted out and covered.
  const r = el.getBoundingClientRect();
  if (!hide || !r.height || r.bottom < 0 || r.top > innerHeight) {
    done();
    return null;
  }
  const restore = liftOut(el);
  labelMotion(el, 'row-cover');
  const a = coverRow(el, r.height, 'row-cover');
  void a.finished.then((ended) => {
    if (!ended) return restore();
    done();
    // (Hidden now: its place goes with it, and what the cover held under it.)
    queueMicrotask(() => {
      restore();
      settle(el);
    });
  });
  return a;
}

/** When the tasks last changed under the eye (synced, or from the CLI): rows come and go then. */
export let dataChangedAt = -Infinity;
export function markDataChange() {
  dataChangedAt = performance.now();
}

/**
 * Tasks whose row just came back where the eye has to find it again (its card in place closed, or
 * it was just added): lit for a moment, fading out.
 */
export const flashing = new KeyedSet<string>();
/** How long a row stays lit, in ms (the fade in layout.css takes as long) */
const FLASH_MS = 1000;
// Not reactive, like `moving`.
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const flashTimers = new Map<string, ReturnType<typeof setTimeout>>();
/** Rows whose light starts at full and only fades (their card landed lit: FloatTaskCard glowIn) */
export const flashLit = new KeyedSet<string>();
export function flashTask(id: string, lit = false) {
  clearTimeout(flashTimers.get(id));
  // Lit again: starts over (a new element, so its fade does too).
  flashing.delete(id);
  if (lit) flashLit.add(id);
  else flashLit.delete(id);
  queueMicrotask(() => flashing.add(id));
  flashTimers.set(
    id,
    setTimeout(
      () => {
        flashing.delete(id);
        flashLit.delete(id);
        flashTimers.delete(id);
      },
      slowed(labMs('--flash-ms', FLASH_MS)),
    ),
  );
}

/**
 * An empty list's hint coming in: after the last row has slid away (a fade and a small rise),
 * not under it. Opening an empty list shows it at once.
 */
export function emptyIn(node: Element) {
  if (!movedRecently()) return { duration: 0 };
  return motionIn(node, {
    preset: {
      away: { ...REST, opacity: 0, ty: 8 },
      inMs: MOTION.move,
      outMs: 0,
      curve: CURVES.out,
    },
    delay: reducedMotion() ? 0 : MOTION.move,
  });
}
