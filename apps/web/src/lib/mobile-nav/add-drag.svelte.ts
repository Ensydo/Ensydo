import { reportDev, reportError } from '#lib/report.js';
import { primeKeyboard } from '#lib/keyboard.svelte.js';
import type { RoutineSpot } from '@ensydo/kernel';
import { dropRoom, type ListSpot } from '#lib/drop-room.svelte.js';
import { CURVES, REST, turnsOf, type Curve, type Frame } from '#lib/motion/runtime/plan.js';
import { play, type Playing } from '#lib/motion/runtime/play.js';
import { addStep, reportAddLoss } from '#lib/add-trail.js';
import { slowed } from '#lib/animation-speed.js';
import { MOTION, markFolding, reducedMotion } from '#lib/motion.svelte.js';
import { cubicOut } from 'svelte/easing';
import { fade } from 'svelte/transition';
import { tick } from '#lib/haptics.js';
import { tips } from '#lib/tips.svelte.js';
import { calendarDrop } from '#lib/calendar-range.svelte.js';
import type { BoardUi } from '#lib/workspace/board.svelte.js';
import type { Tool } from '#lib/workspace/navigation.svelte.js';
import { noteAt, SPOT_GAP, TASK_SHARE } from './add-spots.js';
import { demoDone, tappedAdd } from './add-demo.js';
import { plusTapped } from './plus-tap.js';
import { swallowTapClick } from './tap-click.js';

/** Where a task dragged in with + goes: next to a task, or at the top of a section (`null`: of
 * a list with no tasks and no sections); in the calendar, the spot it shows (`calendarDrop`). */
export type DropTarget =
  | ListSpot
  /** A new routine, where its outline is among them (YwdvASCZ) */
  | RoutineSpot
  | { inbox: true }
  | { calendar: string }
  /** A new habit: into the habits block above the tasks while it's folded (a list's, `null`: Today's) */
  | { habits: string | null };

/** How far a press has to move to be a drag */
export const DRAG_PX = 10;
/** A press on +: its pointer, where and when it began (the event's own time) */
interface Press {
  id: number;
  x: number;
  y: number;
  t: number;
}
/** Lifted before the hold and where it was pressed, by the events' own times: a tap, whenever the
 * page got to hear of it */
const liftedInTime = (down: Press, up: PointerEvent) =>
  up.timeStamp - down.t < HOLD_MS && Math.hypot(up.clientX - down.x, up.clientY - down.y) < DRAG_PX;

/** The rest of a press after + was held: the finger sliding over what the hold opened */
export interface HoldSlide {
  move(e: PointerEvent): void;
  /** Let go: picks what's under the finger, or leaves the menu open for a tap */
  up(e: PointerEvent): void;
  cancel(): void;
}

/** How long + is held without moving for its other kinds (Note, Habit; iDxDy60T), in ms */
export const HOLD_MS = 450;
/** + under a finger: this much bigger (and 3 px up, MobileNav's .pill-fab-pressed) */
const LIFT = 1.06;

/**
 * Phones: + dragged into the list (MobileNav): it follows the finger, the rows part where the new
 * task would go (its outline there), and letting go adds it there; the Inbox target by the other
 * corner, the Cancel target where + was. A tap adds the usual way.
 */
export function addDrag(p: {
  readonly tool: Tool;
  /** + can be dragged into the view shown (a list, or a view of tasks from several lists) */
  readonly droppable: boolean;
  /** Only notes are made here (a notebook, the Notes view): the outline is New note alone */
  readonly notesOnly?: boolean;
  /** The board shown, if any: + held at the screen's side turns it by a column */
  readonly board: Pick<BoardUi, 'boardEl' | 'edgeScroll'>;
  onadd: () => void;
  /** Let go in the list or on the Inbox: `note` when over the outline's New note spot */
  onaddat: (target: Exclude<DropTarget, { calendar: string }>, kind?: 'note') => void;
  /**
   * Held still for `HOLD_MS`: the other kinds to add (a note, a habit). What it returns, if
   * anything, follows the rest of the press (the finger sliding to one of them and letting go).
   */
  onhold?: () => HoldSlide | void;
}) {
  // +: a tap adds, a drag into the list adds where it's let go.
  let drag = $state<{ x: number; y: number } | null>(null);
  let addStart: Press | null = null;
  let target = $state<DropTarget | null>(null);
  /** Over the outline's New note spot: let go there, it's a note */
  let note = $state(false);
  /** What scrolls while + is held near its top or bottom edge */
  let scroller: HTMLElement | null = null;
  let scrollFrame = 0;
  /** After a hold: the menu that follows the rest of the press (`onhold`'s) */
  let slide: { id: number; to: HoldSlide; down: Press } | null = null;
  /** Fires the hold, unless the press moves or ends first */
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  const stopHold = () => {
    clearTimeout(holdTimer);
    holdTimer = undefined;
  };
  /** Held long enough: the press is over (nothing follows the finger), its kinds open. */
  function held() {
    holdTimer = undefined;
    if (!addStart || drag || !p.onhold) return;
    tick();
    addStep('+ held');
    const down = addStart;
    addStart = null;
    pressed = false;
    swallowClick();
    const to = p.onhold();
    if (to) slide = { id: down.id, to, down };
  }
  /**
   * The click that comes as the finger lifts after a hold: a touch's click goes to what's under
   * the finger then, the sheet that came up over + (it tapped its Habit), not to +. A browser may
   * send none; then the next press ends the wait, as its click is its own (it was lost, and the
   * menu stayed open: 12z7u6T7).
   */
  function swallowClick() {
    const swallow = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      stop();
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const lifted = () => {
      // None came soon after the finger lifted (a pointer that went away): later taps are taps.
      timer = setTimeout(stop, 500);
      addEventListener('pointerdown', stop, true);
    };
    const stop = () => {
      removeEventListener('click', swallow, true);
      removeEventListener('pointerdown', stop, true);
      removeEventListener('pointerup', lifted, true);
      removeEventListener('pointercancel', lifted, true);
      clearTimeout(timer);
    };
    addEventListener('click', swallow, true);
    addEventListener('pointerup', lifted, { capture: true, once: true });
    addEventListener('pointercancel', lifted, { capture: true, once: true });
  }
  let fabEl = $state<HTMLButtonElement>();
  /** Held down, not dragged yet: it lifts a little under the finger (Z7WmLOS6). */
  let pressed = $state(false);
  /** How far + has been moved from its place, following the finger (where it was taken stays under it) */
  let moved = { x: 0, y: 0 };
  /** Let go into the list: the outline turns into the card instead of fading. */
  let morphing = false;
  /**
   * Let go into the list: what the drag faded stays faded until the bar is out of the way of the
   * new card being typed in (layout.css). Back on at once, it came in as the bar went (a blip).
   */
  let landing = $state(false);
  /** A small overshoot, like a spring (+ going back to its place, coming back in) */
  const SPRING =
    'linear(0, 0.009, 0.035 2.1%, 0.141, 0.281 6.7%, 0.723 12.9%, 0.938 16.7%, 1.017, 1.077, 1.121, 1.149 24.3%, 1.159, 1.163, 1.161, 1.154 29.9%, 1.129 32.8%, 1.051 39.6%, 1.017 43.1%, 0.991, 0.977 51%, 0.974 53.8%, 0.975 57.1%, 0.997 69.8%, 1.003 76.9%, 1)';
  /** The spring as the runtime's curve: its CSS `linear()`, and its value at x for the self-checks */
  const SPRING_CURVE: Curve = (() => {
    const stops = [...SPRING.matchAll(/(-?[\d.]+)(?: ([\d.]+)%)?/g)].map((m) => ({
      v: +m[1]!,
      at: m[2] === undefined ? null : +m[2]! / 100,
    }));
    stops[0]!.at ??= 0;
    stops[stops.length - 1]!.at ??= 1;
    // (A stop with no position sits halfway between the ones around it.)
    for (let i = 0; i < stops.length; i++) {
      if (stops[i]!.at !== null) continue;
      let j = i;
      while (stops[j]!.at === null) j++;
      const a = stops[i - 1]!.at!;
      const step = (stops[j]!.at! - a) / (j - i + 1);
      for (let k = i; k < j; k++) stops[k]!.at = a + step * (k - i + 1);
    }
    const y = (x: number) => {
      if (x <= 0) return 0;
      for (let i = 1; i < stops.length; i++) {
        const [a, b] = [stops[i - 1]!, stops[i]!];
        if (x <= b.at!)
          return b.at! === a.at! ? b.v : a.v + ((b.v - a.v) * (x - a.at!)) / (b.at! - a.at!);
      }
      return 1;
    };
    return { css: SPRING, y, slope: (x) => (y(x + 0.001) - y(x - 0.001)) / 0.002 };
  })();
  /** + moved by a Web Animation: one owner, only transform and opacity (the runtime's play) */
  const fabPlay = (
    kind: 'move' | 'enter' | 'leave',
    from: Partial<Frame>,
    to: Partial<Frame>,
    duration: number,
    curve: Curve,
    extra: { delay?: number; turns?: boolean } = {},
  ): Playing | undefined =>
    fabEl &&
    play(
      fabEl,
      {
        key: 'add-fab',
        kind,
        from: { ...REST, ...from },
        to: { ...REST, ...to },
        duration,
        delay: extra.delay ?? 0,
        curve,
        // (A spring turns as often as its curve does.)
        turns: extra.turns ? Math.max(1, turnsOf(curve)) : undefined,
      },
      { name: 'add-fab' },
    );

  /**
   * A finger on +: it rises a little (3 px, a touch bigger, its shadow grows) before anything
   * moves, so it reads as something to pick up (Z7WmLOS6); dragged,
   * it lifts. By a Web Animation from the scale it has, to the one its class sets (no CSS
   * transition besides its own animations). The rise only between at rest and pressed: dragged,
   * its `translate` follows the finger (an animation of it would hold it back).
   */
  let fabScaleWas = 1;
  /** The rise playing: a drag that starts within it cancels it (it would hold + back) */
  let riseAnim: Playing | undefined;
  /** Let go from a tap that adds: its card may grow out of + (plus-grow.ts), which hides it */
  let tapUp = false;
  $effect(() => {
    const to = drag ? 1.08 : pressed ? LIFT : 1;
    const from = fabScaleWas;
    fabScaleWas = to;
    const tapped = tapUp;
    tapUp = false;
    // (Let go after a drag: fabHome, fabInto or fabPop bring it back.)
    if (!fabEl || from === to || from === 1.08 || reducedMotion()) return;
    // (What the class sets is the end: the animation starts as far from it as `from` was.)
    const lift = (s: number) => (s === LIFT ? -3 : 0);
    if (drag) riseAnim?.cancel();
    const el = fabEl;
    const dragged = drag;
    const held = pressed;
    const settle = () => {
      const anim = fabPlay(
        'enter',
        dragged
          ? { sx: from / to, sy: from / to }
          : { sx: from / to, sy: from / to, ty: lift(from) - lift(to) },
        {},
        held && !dragged ? 160 : MOTION.move,
        CURVES.out,
      );
      if (!dragged) riseAnim = anim;
    };
    if (!tapped) {
      settle();
      return;
    }
    // A tap that adds: its card opens in this task, and grows out of + as drawn at the tap (its
    // face is + then, + hidden). Its spring back would play unseen, in the same task as the
    // card's first frame (TcoZlWCe): only where + still shows once the card is in (its grow
    // waits for a frame, or there's none). (In a microtask: once the app's update is done.)
    queueMicrotask(() => {
      if (el.style.visibility === 'hidden') riseAnim?.cancel();
      else settle();
    });
  });

  /** + goes back to its place from where it was let go, with a small overshoot. */
  function fabHome() {
    if (!fabEl) return;
    const moved0 = moved;
    fabEl.style.removeProperty('translate');
    moved = { x: 0, y: 0 };
    if (reducedMotion()) return;
    // (A spring: it passes its place and comes back once, the one turn a plan allows.)
    fabPlay('move', { tx: moved0.x, ty: moved0.y, sx: 1.08, sy: 1.08 }, {}, 480, SPRING_CURVE, {
      turns: true,
    });
  }
  /** + comes back in at its place (it went into the new task, or to the Inbox). */
  function fabPop(delay = 0) {
    fabEl?.style.removeProperty('translate');
    moved = { x: 0, y: 0 };
    fabPlay(
      'enter',
      { sx: 0.6, sy: 0.6, opacity: 0 },
      {},
      reducedMotion() ? MOTION.fade : 360,
      SPRING_CURVE,
      { delay },
    );
  }
  /** + goes into the new task's checkbox, where it was let go, and comes back in at its place. */
  function fabInto(x: number, y: number) {
    if (!fabEl) return;
    const moved0 = moved;
    const r = fabEl.getBoundingClientRect();
    // Its place: where it is, less how far it was moved.
    const [hx, hy] = [r.left + r.width / 2 - moved.x, r.top + r.height / 2 - moved.y];
    fabEl.style.removeProperty('translate');
    moved = { x: 0, y: 0 };
    if (reducedMotion()) return fabPop();
    void fabPlay(
      'leave',
      { tx: moved0.x, ty: moved0.y, sx: 1.08, sy: 1.08 },
      { tx: x - hx, ty: y - hy, sx: 0.3, sy: 0.3, opacity: 0 },
      270,
      CURVES.out,
    )?.finished.then((done) => done && fabPop(180));
  }

  function addDown(e: PointerEvent) {
    if (e.button !== 0) return;
    // The demo playing: it stops (nothing added), and this press is a press.
    endDemo();
    // A drag still going is a press whose end never came: let go of it first (lJpkbOZ4).
    if (drag || addStart) {
      reportDev(
        'add drag',
        `a new press on + while one was still going (${drag ? 'dragged' : 'held'})`,
      );
      if (drag) endDrag(false);
      else addCancel();
    }
    tick();
    addStep('+ down', { tool: p.tool, droppable: p.droppable });
    pressed = true;
    addStart = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    stopHold();
    if (p.onhold) holdTimer = setTimeout(held, HOLD_MS);
  }
  function addMove(e: PointerEvent) {
    if (slide?.id === e.pointerId) return slide.to.move(e);
    if (addStart?.id !== e.pointerId) return;
    if (!drag && Math.hypot(e.clientX - addStart.x, e.clientY - addStart.y) < DRAG_PX) return;
    if (!drag) {
      stopHold();
      riseAnim?.cancel();
      tick();
      addStep('+ dragging');
      leftBottom = false;
      leftHome = false;
      // It starts over its place: no second tick for that.
      atHome = true;
    }
    drag = { x: e.clientX, y: e.clientY };
    // Only a transform: nothing is laid out again while it follows the finger.
    moved = { x: e.clientX - addStart.x, y: e.clientY - addStart.y };
    fabEl?.style.setProperty('translate', `${moved.x}px ${moved.y}px`);
    aim(e.clientX, e.clientY);
    if (!scrollFrame) scrollFrame = requestAnimationFrame(edgeScroll);
  }
  /** How far into the list's top or bottom edge + is held: it scrolls, faster further in. */
  const EDGE_PX = 80;
  /** This drag has been above the list's bottom edge (where + starts) */
  let leftBottom = false;
  /** How far the board was scrolled sideways when last aimed at */
  let boardAt = 0;
  /** At the screen's side: the board turns by a column, and what's under the finger with it. */
  function turnBoard(x: number, y: number) {
    const near = nearTargets(x, y) || !p.droppable;
    const all = columns();
    const shown = shownColumn(all);
    // (Not on to the last one, Completed's: + doesn't go in there.)
    const more = (x < innerWidth / 2 ? all.slice(0, shown) : all.slice(shown + 1)).some(
      (el) => !el.matches('[data-testid=board-end]'),
    );
    const held = p.board.edgeScroll(near || !more ? null : x, true);
    const left = p.board.boardEl?.scrollLeft ?? 0;
    const turned = left !== boardAt;
    boardAt = left;
    if (turned && !near) aim(x, y);
    if (held || turned) scrollFrame ||= requestAnimationFrame(edgeScroll);
  }
  function edgeScroll() {
    scrollFrame = 0;
    if (!drag) return;
    turnBoard(drag.x, drag.y);
    if (nearTargets(drag.x, drag.y)) return;
    const el = scroller ?? document.scrollingElement;
    if (!el) return;
    const r = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    // The bottom edge only once the finger has been in the list above it, or went off sideways
    // along it: + starts there, and the list scrolling under the finger as it set off upwards made
    // the rows jump about.
    const sideways = Math.abs(moved.x) > 120 && Math.abs(moved.x) > 2 * Math.abs(moved.y);
    if (drag.y < r.bottom - EDGE_PX || sideways) leftBottom = true;
    const into =
      drag.y < r.top + EDGE_PX
        ? -(r.top + EDGE_PX - drag.y)
        : drag.y > r.bottom - EDGE_PX && leftBottom
          ? drag.y - (r.bottom - EDGE_PX)
          : 0;
    if (!into) return;
    const from = el.scrollTop;
    el.scrollTop += Math.sign(into) * Math.min(18, 2 + Math.abs(into) / 5);
    // What's under the finger changed with it.
    if (el.scrollTop !== from) aim(drag.x, drag.y);
    scrollFrame ||= requestAnimationFrame(edgeScroll);
  }
  /** The nearest thing that scrolls up and down under the finger, in the list */
  function scrollerAt(under: Element[]): HTMLElement | null {
    for (const start of under) {
      if (!start.closest('main')) continue;
      for (let el: HTMLElement | null = start as HTMLElement; el; el = el.parentElement) {
        if (el.tagName === 'MAIN') break;
        const { overflowY } = getComputedStyle(el);
        if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight)
          return el;
      }
    }
    return null;
  }
  /** Over its Cancel target, where it started */
  let atHome = $state(false);
  /**
   * This drag has been away from its Cancel target: only then does letting go there cancel. A
   * press that never left it is a tap whose finger slid a little (oWh9SrKN: a thumb's tap on a
   * phone often moves the 10 px a drag takes), and it adds as a tap does.
   */
  let leftHome = false;
  let fabSlotEl = $state<HTMLElement>();
  /** The finger is over the Cancel target, or within `pad` px of it */
  function overHome(x: number, y: number, pad: number) {
    // (Its place, the Cancel target's shape: on the first move the target isn't there yet.)
    const r = fabSlotEl?.getBoundingClientRect();
    if (!r) return false;
    return x > r.left - pad && x < r.right + pad && y > r.top - pad && y < r.bottom + pad;
  }
  /** The finger is in the strip between its place and the Inbox target (while that shows) */
  function between(x: number, y: number) {
    const home = fabSlotEl?.getBoundingClientRect();
    const inbox = document.querySelector('[data-add-drop=inbox]')?.getBoundingClientRect();
    if (!home || !inbox) return false;
    const pad = 12;
    return (
      x > Math.min(home.left, inbox.left) - pad &&
      x < Math.max(home.right, inbox.right) + pad &&
      y > Math.min(home.top, inbox.top) - pad &&
      y < Math.max(home.bottom, inbox.bottom) + pad
    );
  }
  /** Near where it started (or over the Inbox target): no scrolling there, it's by the edge. */
  const nearTargets = (x: number, y: number) =>
    overHome(x, y, 48) || (!!target && 'inbox' in target);
  const room = dropRoom();
  const { openGap, closeGap, lineAt } = room;
  const kind = (t: DropTarget | null) =>
    !t
      ? null
      : 'inbox' in t
        ? 'inbox'
        : 'calendar' in t
          ? `calendar ${t.calendar}`
          : 'habits' in t
            ? 'habits'
            : 'routine' in t || 'category' in t
              ? 'routine'
              : 'list';
  /** The habits block above the tasks (ListHabits; a board: its first column) */
  const HABITS = 'main [data-add-drop=habits]';
  /** A tick under the finger: none while the demo plays (no finger there) */
  const buzz = () => {
    if (!demo) tick();
  };
  /** The board's columns, the one its Completed is in and its Add section's as well */
  const columns = () =>
    [...(p.board.boardEl?.children ?? [])].filter(
      (el) => el.matches('[data-testid=board-end]') || el.querySelector('[data-board-column]'),
    );
  /** The one in the middle of the screen (the next ones peek in at its sides), in `all` */
  function shownColumn(all: Element[]) {
    const off = all.map((el) => {
      const r = el.getBoundingClientRect();
      return Math.abs(r.left + r.width / 2 - innerWidth / 2);
    });
    return off.indexOf(Math.min(...off));
  }
  function aim(x: number, y: number) {
    const before = target;
    const noteBefore = note;
    /** The spot before (a new one: + moved to another spot) */
    const was = room.atSpot;
    // Back over its place (the Cancel target): nothing (let go there, it's put back). It has to
    // be left by a bit more than it takes to get there, so it doesn't flicker (and buzz) at the edge.
    if (overHome(x, y, atHome ? 28 : 12)) {
      calendarDrop.clear?.();
      if (!atHome) buzz();
      atHome = true;
      target = null;
      room.line = null;
      note = false;
      room.atSpot = null;
      closeGap();
      return;
    }
    target = null;
    // On a board only into the column shown: held at the screen's side, + is over the next one's
    // edge until the board has turned.
    const all = columns();
    const column = all[shownColumn(all)];
    // Just left its place: the drag's own tick marked the start, the first spot adds none.
    const fromHome = atHome;
    atHome = false;
    leftHome = true;
    const under = document.elementsFromPoint(x, y);
    scroller = scrollerAt(under) ?? scroller;
    const done = () => {
      if (!target || !('calendar' in target)) calendarDrop.clear?.();
      if (!target || 'inbox' in target || 'calendar' in target) {
        room.line = null;
        note = false;
        room.atSpot = null;
        closeGap();
      }
      // A tick for each new spot: the room moved, the Inbox was reached, or the finger went from
      // New task to New note (or back).
      if (
        target &&
        !fromHome &&
        (kind(target) !== kind(before) || room.atSpot !== was || note !== noteBefore)
      )
        buzz();
    };
    // The Inbox by the other corner (from any view).
    if (under.some((el) => el.closest('[data-add-drop=inbox]'))) {
      target = { inbox: true };
      return done();
    }
    // Between its place and the Inbox target: neither (the list under it was targeted for a moment
    // on the way there, with a tick).
    // (Only until it has been in the list: back at the bar's edge later it goes to the nearest spot
    // again, and the list scrolls there.)
    // (Not over the calendar: it has no nearest spot, so its days in the strip, a month's last
    // week, took nothing.)
    const calendar = p.tool === 'calendar' && !!calendarDrop.aim;
    if (!calendar && !room.atSpot && !was && between(x, y)) return done();
    // Into the list (or a view of tasks from several lists: into its groups). Anywhere
    // else it goes to the spot nearest the finger, so letting go always adds the task where its
    // outline shows (over a tall row's middle, past the list's end, over the header or the bar).
    // The calendar: the hour or day under the finger (it shows the new task there).
    if (p.tool === 'calendar' && calendarDrop.aim) {
      const spot = calendarDrop.aim(
        x,
        y,
        under.filter((el) => !fabEl?.contains(el)),
      );
      if (spot) target = { calendar: spot };
      return done();
    }
    // Over the habits above the tasks (Today's, a list's): a new habit, its outline where it would
    // go among them (xE8ETN9X). The room opens inside the block, so the finger stays over it
    // there. Not in the demo: it shows adding a task.
    const habitsEl =
      p.tool !== 'tasks' || demo
        ? undefined
        : column
          ? column.querySelector<HTMLElement>(HABITS)
          : under.find((el) => el.closest(HABITS))?.closest<HTMLElement>(HABITS);
    if (habitsEl) {
      const el = habitsEl;
      note = false;
      const spot = room.nearest(x, y, 'block');
      if (spot) target = spot.target;
      else {
        // (Folded: at its end, lined up with its heading.)
        const rows = [...el.querySelectorAll<HTMLElement>(':scope > *')].slice(0, 1);
        target = { habits: el.dataset.listId || null };
        room.atSpot = null;
        openGap(el, 'paddingBottom', rows);
        room.line = lineAt({ el, rows });
      }
      return done();
    }
    // The Routines page: among the routines, where the new one will go (YwdvASCZ).
    if (p.tool === 'habits' && !demo) {
      const spot = room.nearest(x, y, 'routines');
      if (spot) target = spot.target;
      note = false;
      return done();
    }
    if (!p.droppable) return done();
    const best = room.nearest(x, y, 'tasks', column);
    if (!best) return done();
    target = best.target;
    note = !!p.notesOnly || noteAt(x, room.line!);
    done();
  }
  function addUp(e: PointerEvent) {
    if (slide?.id === e.pointerId) {
      const { to, down } = slide;
      slide = null;
      if (!liftedInTime(down, e)) return to.up(e);
      // A tap whose lift a busy phone heard of late, after the hold's timer (9qxqPXkC: a quick
      // tap opened the hold menu and added nothing): the menu goes, and it adds as a tap does.
      to.cancel();
      return tapAdds(e);
    }
    if (addStart?.id !== e.pointerId) return;
    stopHold();
    addStart = null;
    scroller = null;
    tapUp = pressed && !drag;
    pressed = false;
    if (drag) return endDrag();
    tapAdds(e);
  }
  function tapAdds(e: PointerEvent) {
    // A tap: it adds as the finger lifts, not on the click that may follow. Android's WebView
    // sends no click for a tap whose finger slid a few px, short of a drag (oWh9SrKN: + did
    // nothing, mostly in Today, where real taps came out that way).
    addStep('+ tapped');
    primeKeyboard();
    // The click that may follow lands on the + or on the sheet opening over it: swallowed.
    swallowTapClick(e.clientX, e.clientY);
    // Opened now, not on a timer after: a sheet still leaving from the last add took what was
    // typed in that moment, and the new one opening then emptied it (nrAz3rgy).
    try {
      addClickedTap();
    } catch (err) {
      reportError('add: a tap', err);
    }
  }
  /**
   * Let go after a drag: the new task goes where its outline is (or nowhere, back over its place).
   * The drag's state goes first and the task is added whatever the animations do: a throw in
   * them must not leave + stuck mid-drag with nothing added (lJpkbOZ4).
   */
  function endDrag(lifted = true) {
    /** Where the finger lifted (it was last seen) */
    const at = drag;
    p.board.edgeScroll(null);
    addStart = null;
    scroller = null;
    pressed = false;
    const dropped = target;
    /**
     * Let go without a place to put it, and not back over Cancel after leaving it: added as a
     * tap adds (oWh9SrKN: in Today, Upcoming, … + has no place in the view, and a press that
     * moved a little, or was dragged into the view, ended with nothing added).
     */
    const asTap = lifted && !dropped && !(atHome && leftHome);
    const into =
      dropped &&
      !('inbox' in dropped) &&
      !('calendar' in dropped) &&
      !('habits' in dropped) &&
      !('routine' in dropped) &&
      !('category' in dropped) &&
      room.gapAt &&
      room.line
        ? room.line
        : null;
    const asNote = !!into && note;
    addStep('+ let go', {
      on: !dropped
        ? 'nothing'
        : 'inbox' in dropped
          ? 'inbox'
          : 'calendar' in dropped
            ? 'calendar'
            : 'habits' in dropped
              ? 'habits'
              : 'routine' in dropped || 'category' in dropped
                ? 'routine'
                : 'task' in dropped
                  ? 'task'
                  : 'section',
      into: !!into,
      note: asNote,
      asTap,
    });
    drag = null;
    atHome = false;
    target = null;
    note = false;
    try {
      if (dropped) {
        tips.learned('add-drag');
        demoDone();
      }
      if (into) {
        // Into the new task's checkbox (TaskRow's: the row's padding, then half the box).
        morphing = true;
        landing = true;
        setTimeout(() => (landing = false), slowed(2 * MOTION.fade) + 100);
        // (A note: into its mark, at the start of the New note spot.)
        const start = asNote ? into.left + into.width * TASK_SHARE + SPOT_GAP / 2 : into.left;
        fabInto(start + 8 + 9, into.top);
      } else if (dropped) fabPop();
      else fabHome();
    } catch (err) {
      reportError('add drag: letting go', err);
      landing = false;
    }
    if (!into) {
      closeGap();
      room.line = null;
    }
    if (asTap) {
      primeKeyboard();
      if (at) swallowTapClick(at.x, at.y);
      // (After the click a drag may still cause, as below.)
      setTimeout(() => {
        try {
          addClickedTap();
        } catch (err) {
          reportError('add drag: adding as a tap', err);
        }
      });
      return;
    }
    if (!dropped) return;
    primeKeyboard();
    // After the click a drag may still cause, or it lands on the opening sheet's backdrop.
    setTimeout(() => {
      // Into the list: the card takes the room made for it and grows on from there (the room
      // and its outline go as it comes, in the task that puts it in: nothing jumps).
      try {
        if (room.gapAt)
          markFolding('new', room.size, () => {
            closeGap(true);
            room.line = null;
          });
        if ('calendar' in dropped) calendarDrop.drop?.();
        else p.onaddat(dropped, asNote ? 'note' : undefined);
      } catch (err) {
        reportError('add drag: opening the new task', err);
        reportAddLoss('+ dropped, no new task', { gap: !!room.gapAt });
      }
    });
  }
  /**
   * + clicked by a key (Enter, Space): it adds. A finger's or a mouse's tap added as it lifted
   * (addUp), and its click is swallowed there.
   */
  function addClick(e: MouseEvent) {
    if (e.detail !== 0) return;
    primeKeyboard();
    addClickedTap();
  }
  function addClickedTap() {
    // Tasks only: in Habits + adds a habit, where there's no list to drag it into.
    endDemo();
    if (p.tool === 'tasks' && p.droppable) {
      tips.slow('add-drag');
      // (Not for someone who has dragged + already, on any device: the tip says so.)
      if (tips.on && !tips.seen('add-drag') && tappedAdd()) demoDue = true;
    }
    // (The new task's card grows out of the + it was added with: FloatTaskCard.)
    plusTapped(fabEl);
    p.onadd();
  }

  /**
   * + held's menu picked Task (FFDjCKKn): a task added as a tap adds it (the keyboard primed, the
   * card growing out of +), not counted as a tap of + (no tip, no demo). `at`: where the finger
   * lifted, if it did: the click and the touch browser's mousedown that may follow it are
   * swallowed there, so neither takes the focus from the primed field (cjdRIi5y).
   */
  function addTask(at?: { x: number; y: number }) {
    primeKeyboard();
    if (at) swallowTapClick(at.x, at.y);
    plusTapped(fabEl);
    p.onadd();
  }

  /** The third task added by tapping +: the demo plays once the bar is calm again (MobileNav). */
  let demoDue = $state(false);
  /** The demo playing: its end (any touch ends it at once, nothing added) */
  let demo = $state.raw<{ end: () => void } | null>(null);
  function endDemo() {
    demo?.end();
  }
  /** The demo's press: no finger, so no pointer id */
  const DEMO_ID = -1;
  /**
   * Shows once that + can be dragged into the list: it lifts by itself, glides up into the list
   * while the room opens where it passes (the drag's own, aim), and goes back; nothing is added.
   * Done (or not played: something else is going on) resolves; `false`: it didn't play to its end.
   */
  async function playDemo(): Promise<boolean> {
    demoDue = false;
    if (demo || drag || addStart || !fabEl || !p.droppable || p.tool !== 'tasks') return false;
    if (reducedMotion()) {
      demoDone();
      return false;
    }
    // (A sheet or dialog open over it: later.)
    if (document.querySelector('[role=dialog], [role=alertdialog], [role=menu]')) {
      // (A tick later: set again in the same one, MobileNav's calm never changed and the wait for
      // it never started again.)
      setTimeout(() => (demoDue = true));
      return false;
    }
    demoDone();
    // It shows what the add-drag tip says: no bubble for it on top in this start (it can come
    // on a later one, if + still isn't dragged).
    tips.due = tips.due.filter((id) => id !== 'add-drag');
    addStep('+ demo');
    const r = fabEl.getBoundingClientRect();
    const [hx, hy] = [r.left + r.width / 2, r.top + r.height / 2];
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wake = () => {};
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      demo = null;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      removeEventListener('pointerdown', end, true);
      // (Back to its place, the room closed: addCancel, as a press that was cancelled.)
      if (addStart?.id === DEMO_ID) addCancel();
      pressed = false;
      wake();
    };
    demo = { end };
    // Any touch ends it, before anything else sees the touch.
    addEventListener('pointerdown', end, true);
    const wait = (ms: number) =>
      new Promise<void>((done) => {
        wake = done;
        timer = setTimeout(done, slowed(ms));
      });
    // It lifts (as under a finger),
    pressed = true;
    await wait(320);
    if (ended) return false;
    // glides up into the list, a little to the left and back on its way, as a finger takes it,
    riseAnim?.cancel();
    addStart = { id: DEMO_ID, x: hx, y: hy, t: performance.now() };
    leftBottom = false;
    leftHome = false;
    atHome = true;
    const rise = Math.min(260, hy * 0.45);
    await new Promise<void>((done) => {
      wake = done;
      const t0 = performance.now();
      const dur = slowed(1000);
      const step = (now: number) => {
        if (ended) return;
        const k = Math.min(1, (now - t0) / dur);
        const e = 1 - (1 - k) ** 3;
        const x = hx - 24 * Math.sin(e * Math.PI);
        const y = hy - rise * e;
        drag = { x, y };
        moved = { x: x - hx, y: y - hy };
        fabEl?.style.setProperty('translate', `${moved.x}px ${moved.y}px`);
        aim(x, y);
        if (k < 1) frame = requestAnimationFrame(step);
        else done();
      };
      frame = requestAnimationFrame(step);
    });
    if (ended) return false;
    // stays a moment over the room it opened, and goes back.
    await wait(800);
    if (ended) return false;
    end();
    return true;
  }
  /** Android's WebView can drop +'s pointer capture mid-press (lJpkbOZ4): reported, to see how often */
  function addLostCapture(e: PointerEvent) {
    if (addStart?.id === e.pointerId)
      reportDev('add drag', `+ lost its pointer capture mid-press (${drag ? 'dragged' : 'held'})`);
  }
  function addCancel(e?: PointerEvent) {
    if (slide && (!e || slide.id === e.pointerId)) {
      const to = slide.to;
      slide = null;
      return to.cancel();
    }
    if (e && addStart?.id !== e.pointerId) return;
    p.board.edgeScroll(null);
    addStep('+ cancelled', { dragging: !!drag, event: e?.type ?? 'call' });
    stopHold();
    addStart = null;
    scroller = null;
    pressed = false;
    if (drag) fabHome();
    drag = null;
    calendarDrop.clear?.();
    closeGap();
    atHome = false;
    room.line = null;
    note = false;
    target = null;
  }

  /**
   * Going: let go into the list, it widens to the card's edges (on phones the card goes edge to
   * edge, over the list's padding) and hands over to it, fading; else it just fades.
   */
  function ghostOut(node: Element) {
    if (!morphing || reducedMotion()) return fade(node, { duration: MOTION.popOut });
    morphing = false;
    const el = node as HTMLElement;
    // The spot let go on takes the outline's whole width (the other one goes), as the card does.
    el.dataset.landing = '';
    const [left, width] = [parseFloat(el.style.left), parseFloat(el.style.width)];
    const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius);
    // At the card's width at once (what's in it stays where it was), uncovered there.
    const pad = parseFloat(getComputedStyle(el).paddingLeft);
    el.style.left = `${left - 8}px`;
    el.style.width = `${width + 16}px`;
    el.style.paddingLeft = `${pad + 8}px`;
    // (Its corners are the clip's: set once here, not in each frame, where it's a layout property.)
    el.style.borderRadius = '0px';
    // Cut and rounded as the transition starts, under its keyframes: Svelte plays them once an
    // empty delay animation has finished, and a phone draws frames before an animation has started
    // on its compositor, from this style: it drew the outline at the card's width with square
    // corners (kJQrt8l7).
    el.style.clipPath = `inset(0px 8px round ${radius}px)`;
    return {
      duration: 360,
      easing: cubicOut,
      css: (t: number, u: number) =>
        `opacity:${t};clip-path:inset(0px ${8 * t}px round ${radius * t}px);--ghost-content:${Math.max(0, 1 - u / 0.4)}`,
    };
  }

  return {
    /** The room the new task makes in the list, and its outline */
    room,
    addTask,
    get drag() {
      return drag;
    },
    get line() {
      return room.line;
    },
    get ghost() {
      return room.ghost;
    },
    get target() {
      return target;
    },
    get note() {
      return note;
    },
    get atHome() {
      return atHome;
    },
    get pressed() {
      return pressed;
    },
    get landing() {
      return landing;
    },
    get demoDue() {
      return demoDue;
    },
    /** The demo playing */
    get demoing() {
      return !!demo;
    },
    playDemo,
    endDemo,
    get fabEl() {
      return fabEl;
    },
    set fabEl(el) {
      fabEl = el;
    },
    get fabSlotEl() {
      return fabSlotEl;
    },
    set fabSlotEl(el) {
      fabSlotEl = el;
    },
    addDown,
    addMove,
    addUp,
    addClick,
    addCancel,
    addLostCapture,
    ghostOut,
  };
}
