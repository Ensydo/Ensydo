/**
 * Search's text folded ahead of time (X5I8Y5Dw): core keeps each task's folded text while the
 * task object is the same, and folding all of a big account was most of the first letter's time
 * (the field held the letter until it was done). Done in idle moments, a few ms at a time, after
 * the view changes and when search opens; a later call takes over from an earlier one.
 */
import { prepareSearch, searchTasks, type Searchable } from '@ensydo/kernel';
import { INPUT_EVENTS } from './input-events';

/**
 * The longest a piece of the work takes before the page gets its turn again: under rule 2's
 * slack (5 ms, e2e-motion/first-frame.spec.ts), as a tap that comes during a piece waits for it
 */
const SLICE_MS = 4;

type Deadline = { timeRemaining(): number };
const idle = (fn: (d?: Deadline) => void) =>
  'requestIdleCallback' in window ? requestIdleCallback(fn) : setTimeout(fn, 1);

/** Chromium says when an input waits for the page (elsewhere: not known, the piece runs on) */
const inputWaiting = () =>
  (
    navigator as { scheduling?: { isInputPending?: () => boolean } }
  ).scheduling?.isInputPending?.() ?? false;

/**
 * Runs `each` over `items` (or what `items()` returns, built in a piece of its own: a big list is
 * work too) in idle moments, at most SLICE_MS at a time, while `want()` says so and until
 * cancelled (what it returns).
 *
 * Never between an input and its first frame (xFxHrKkQ): an idle moment can come right after a
 * tap or a key, before what it shows, so after any input the next piece waits for a frame first,
 * and a piece stops as soon as an input waits. At 20 000 tasks a pass is many pieces even with
 * every task folded already, and the warm-up two seconds after adding a task ran in the next
 * one's Enter (rule 2, docs/development.md#a-tap-does-only-its-first-frame; the nightly's
 * first-frame scale check: 0 → 6–14 ms at 20 000 tasks).
 *
 * `quiet`: work nothing waits for goes on only once there was no input for so long (ms). One frame
 * isn't what a tap shows: a task checked off on a phone keeps its tick for some 35 frames before
 * its row goes, and the pieces ran between them (33–47 ms of that second at 20 000 tasks on a busy
 * runner, the nightly's scale check of phone-check).
 */
export function inIdlePieces<T>(
  items: readonly T[] | (() => readonly T[]),
  each: (item: T) => void,
  want: () => boolean = () => true,
  /** Once every item has had its turn (not when cancelled or no longer wanted) */
  done?: () => void,
  quiet = 0,
): () => void {
  let at = 0;
  let list: readonly T[] | null = typeof items === 'function' ? null : items;
  let input = false;
  let cancelled = false;
  let frame = 0;
  let rest: ReturnType<typeof setTimeout> | undefined;
  const opts = { capture: true, passive: true };
  // (Not in a page: no inputs to wait for.)
  const page = typeof addEventListener === 'function';
  const onInput = () => (input = true);
  const stop = () => {
    cancelled = true;
    if (frame) cancelAnimationFrame(frame);
    clearTimeout(rest);
    if (page) for (const t of INPUT_EVENTS) removeEventListener(t, onInput, opts);
  };
  const piece = (deadline?: Deadline) => {
    if (cancelled) return;
    if (!want()) return stop();
    // An input since the last piece: its frame first, or all it shows (`quiet`, counted again from
    // each input meanwhile).
    if (input) {
      input = false;
      if (quiet) {
        rest = setTimeout(() => idle(piece), quiet);
        return;
      }
      frame = requestAnimationFrame(() => idle(piece));
      return;
    }
    if (!list) list = (items as () => readonly T[])();
    else if (at < list.length) {
      const until = performance.now() + Math.min(SLICE_MS, deadline?.timeRemaining() ?? SLICE_MS);
      do each(list[at++]!);
      while (at < list.length && performance.now() < until && !inputWaiting());
    }
    if (at < list.length) idle(piece);
    else {
      stop();
      done?.();
    }
  };
  if (page) for (const t of INPUT_EVENTS) addEventListener(t, onInput, opts);
  idle(piece);
  return stop;
}

let cancelLast = () => {};
/** The warm-up waiting for its time or under way (`searchWarming`) */
let current: object | null = null;

/**
 * The warm-up is waiting for its time or under way: the motion stage waits for it before it
 * measures a tap (fQ0FOJLl), as a 20 000-task account's first pass outlasted any fixed rest on a
 * busy runner and its pieces ran in the measured check.
 */
export const searchWarming = () => current !== null;

/** Folds the tasks' text for search in idle moments (already done ones cost nothing) */
export function prepareSearchIdle(
  tasks: readonly Searchable[] | (() => readonly Searchable[]),
): void {
  cancelLast();
  const job = {};
  current = job;
  cancelLast = inIdlePieces(tasks, prepareSearch, undefined, () => {
    if (current === job) current = null;
  });
}

/**
 * The lists' task arrays whose every task has been folded. A list none of whose tasks changed
 * keeps its array (the kernel's view, `patched`), so it isn't walked again.
 */
const foldedArrays = new WeakSet<readonly Searchable[]>();

/**
 * Folds the text of the tasks in `arrays` (each list's open and done ones), `after` ms from now
 * in idle moments: only the arrays not folded whole yet, so a change walks the lists it touched,
 * not the whole account (fQ0FOJLl: at 20 000 tasks every change went through all of them again).
 * `quiet`: only while the user does nothing (`inIdlePieces`). Returns what calls it off while it
 * waits.
 */
export function prepareListsLater(
  arrays: () => readonly (readonly Searchable[])[],
  after: number,
  quiet = 0,
): () => void {
  const job = {};
  current = job;
  const timer = setTimeout(() => {
    cancelLast();
    current = job;
    let left: (readonly Searchable[])[] = [];
    // (Where the pass is: the array, and the index in it.)
    let a = 0;
    let i = 0;
    cancelLast = inIdlePieces(
      () => {
        left = arrays().filter((x) => x.length > 0 && !foldedArrays.has(x));
        return left.flat();
      },
      (t) => {
        prepareSearch(t);
        if (++i < left[a]!.length) return;
        foldedArrays.add(left[a]!);
        a++;
        i = 0;
      },
      undefined,
      () => {
        if (current === job) current = null;
      },
      quiet,
    );
  }, after);
  return () => {
    clearTimeout(timer);
    if (current === job) current = null;
  };
}

/**
 * Lets go of the tasks search keeps between letters (the kernel keeps the last array searched,
 * with each task's folded text: eZLsZ4zG): called as search closes, so no task's text outlives
 * the search (a lock, a sign-out) until the next one.
 */
export function forgetSearch(): void {
  searchTasks([], '');
}
