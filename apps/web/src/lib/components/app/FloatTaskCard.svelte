<script lang="ts" module>
  import { part } from '#lib/lazy.svelte.js';
  import type * as PlusGrow from '#lib/motion/plus-grow.js';

  /**
   * A new task's card growing out of the phone's + (lib/motion/plus-grow.ts): loaded after the
   * start, which has no room for it (prefetched first once the first screen is up: + is the
   * first thing many starts tap).
   */
  const plusGrowPart = part<typeof PlusGrow>(
    async () => ({ default: await import('#lib/motion/plus-grow.js') }),
    { first: true },
  );

  /**
   * Boards a card on a desktop board made its frame, given back when the last goes.
   * Without their edges' fade (a mask, scrollFade) meanwhile: it fades and cuts what's in them, a
   * card on its edge, and one full screen (fixed, but in it) to the scroller's box.
   */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
  const framed = new Map<HTMLElement, { count: number; before: string }>();
  function frameScroller(el: HTMLElement) {
    const f = framed.get(el);
    if (f) f.count++;
    else {
      framed.set(el, { count: 1, before: el.style.position });
      if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
      el.dataset.floatUnmasked = '';
    }
    return () => {
      const g = framed.get(el);
      if (!g || --g.count > 0) return;
      framed.delete(el);
      el.style.position = g.before;
      delete el.dataset.floatUnmasked;
    };
  }

  /** The list's own scroller around `el` (scrollerOf in scroll-motion wants one that has room) */
  function listScroller(el: Element): HTMLElement | null {
    for (let p = el.parentElement; p && p.tagName !== 'BODY'; p = p.parentElement)
      if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
    return null;
  }

  /**
   * What steps back while a card is open over its row (FloatCards' `lift`): the list's rows, the
   * pane's `<main>`, not what's above them, which stays as it is (ZfETk5Pr)
   */
  export function stepper(pane: Element | null | undefined) {
    return pane?.querySelector<HTMLElement>(':scope > main') ?? null;
  }

  /**
   * The list's frame (its scroller's box) and its pane's, as they are unscaled: `lift` scales the
   * pane while a card is open, so a card opened meanwhile (switching) takes them from here.
   */
  let unscaled: { frame: DOMRect; pane: DOMRect } | null = null;
  function listBoxes(row: Element | null) {
    const pane = document.querySelector<HTMLElement>('[data-list-pane]');
    // On a board: the board (down to the screen's bottom), not the column's scroller (only as
    // tall as its cards).
    const sc = row
      ? (row.closest<HTMLElement>('[data-testid=board]') ?? listScroller(row))
      : document.querySelector<HTMLElement>('main');
    const stepped = stepper(pane);
    if (stepped?.style.scale && unscaled)
      return { ...unscaled, scale: parseFloat(stepped.style.scale) };
    const frame = (sc ?? document.body).getBoundingClientRect();
    const box = (pane ?? document.body).getBoundingClientRect();
    unscaled = { frame, pane: box };
    return { frame, pane: box, scale: 1 };
  }

  /**
   * Beside its task: the card closing as another task opens (switching), where it is, and what it
   * glides to once the next one knows its place (it goes over there as it fades out).
   */
  let switching: { from: DOMRect; at: number; landed: (to: DOMRect | null) => void } | null = null;
  /** Switching: how far into the glide (0–1) the next card has come in over the one before */
  const SWITCH_IN = 0.4;
  /** Switching: how long the two cards take to glide over, in ms (one morph: twice that was
   * "way too slow"; TGbSPgNQ had doubled it) */
  const SWITCH_MS = MOTION.morph;

  /** Desktops: the list made room for the side panel (its margin) */
  let roomMade = false;
  /** Desktops: a card closed in the side panel as another opened: that one opens there too */
  let handoff = false;

  /**
   * A row clicked or tapped (FloatCards listens, before the row opens its task): on its title, how
   * many characters in, so the card's title takes the caret there.
   */
  let rowClick: { id: string; at: number | null; mouse: boolean; time: number } | null = null;
  /**
   * The row last clicked: a task shown more than once (the calendar: a repeating one's days, its
   * deadline and its time) opens beside the one clicked, not the first
   */
  let clickedRow: HTMLElement | null = null;
  export function noteRowClick(e: MouseEvent) {
    const t = e.target instanceof Element ? e.target : null;
    const row = t?.closest<HTMLElement>('main [data-task-id]');
    if (!row?.dataset.taskId || row.closest('[data-float-card]')) return;
    clickedRow = row;
    const title = t!.closest<HTMLElement>('[data-testid=task-title]');
    rowClick = {
      id: row.dataset.taskId,
      at: title ? charsAt(title, e.clientX, e.clientY) : null,
      mouse: (e as PointerEvent).pointerType === 'mouse',
      time: performance.now(),
    };
  }
  /** How many characters into `el`'s text the point is (null: not on its text) */
  function charsAt(el: HTMLElement, x: number, y: number): number | null {
    const pos = document.caretPositionFromPoint?.(x, y);
    const node = pos?.offsetNode ?? document.caretRangeFromPoint?.(x, y)?.startContainer;
    const offset = pos?.offset ?? document.caretRangeFromPoint?.(x, y)?.startOffset ?? 0;
    if (!node || !el.contains(node)) return null;
    const range = document.createRange();
    range.setStart(el, 0);
    range.setEnd(node, offset);
    return range.toString().length;
  }
  /** The click that opened `id`, if it was just now */
  function clickFor(id: string) {
    const c = rowClick;
    rowClick = null;
    return c && c.id === id && performance.now() - c.time < 2000 ? c : null;
  }
  /** The caret in a title field (a textarea, or the editable one with links) `at` characters in */
  function caretIn(field: HTMLElement, at: number | null) {
    field.focus({ preventScroll: true });
    if (field instanceof HTMLTextAreaElement) {
      const n = Math.min(at ?? Infinity, field.value.length);
      field.setSelectionRange(n, n);
      return;
    }
    const walk = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
    let left = at ?? Infinity;
    let last: Text | null = null;
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
      last = n;
      if (left <= n.length) return getSelection()?.collapse(n, left);
      left -= n.length;
    }
    if (last) getSelection()?.collapse(last, last.length);
    else getSelection()?.collapse(field, field.childNodes.length);
  }

  type Line = { left: number; mid: number; fs: number; h: number; width?: number };
  /**
   * Measures `node` in a hidden host of its own, out of the page's layout (`contain: strict`): put
   * there and taken away in the close's tap, it doesn't make the next read lay out the page again
   */
  function measure<T>(node: HTMLElement, read: (n: HTMLElement) => T): T {
    let host = document.querySelector<HTMLElement>('[data-text-measure]');
    if (!host) {
      host = document.createElement('div');
      host.dataset.textMeasure = '';
      host.setAttribute('aria-hidden', 'true');
      host.style.cssText =
        'position:fixed;top:0;left:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none;contain:strict';
      document.body.append(host);
    }
    host.append(node);
    const v = read(node);
    node.remove();
    return v;
  }
  /** Fonts' measurements, once their web fonts are in (a fallback's are kept for no one) */
  const measured: Record<string, number> = {};
  const remember = (key: string, v: number) => {
    if (document.fonts.status === 'loaded') measured[key] = v;
    return v;
  };
  const fontOf = (cs: CSSStyleDeclaration) =>
    `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  /**
   * How far a font's capitals reach above its baseline: a card's title at rest has its letters'
   * tops on its row's, which is bigger (eZLsZ4zG)
   */
  function capHeight(cs: CSSStyleDeclaration) {
    const key = `cap ${fontOf(cs)}`;
    const known = measured[key];
    if (known !== undefined) return known;
    // (The font's own cap height, as laid out: a canvas measured its letters with what font it
    // found, a pixel apart between machines)
    const box = document.createElement('div');
    box.style.cssText = `position:absolute;top:0;left:0;font:${fontOf(cs)};height:1cap`;
    return remember(
      key,
      measure(box, (b) => b.getBoundingClientRect().height),
    );
  }
  /**
   * How far a font's baseline sits below its line's middle. Titles meet on it, the row's and the
   * card's: their letters stand on it, scaled alike. By their lines' middles a closing card's
   * title landed most of a pixel below its row's (the browser rounds ascent, descent and half the
   * leading to whole pixels, so the baseline isn't where the line's middle has it) and stepped up
   * at the end, a device pixel or two (at 1.25x).
   */
  function baselineOffset(cs: CSSStyleDeclaration, lh: number) {
    const key = `${fontOf(cs)}/${lh}`;
    const known = measured[key];
    if (known !== undefined) return known;
    const box = document.createElement('div');
    box.style.cssText = `position:absolute;top:0;left:0;white-space:nowrap;font:${fontOf(cs)};line-height:${lh}px`;
    box.append('x');
    // (Its top is the baseline: an empty inline-block's bottom margin edge sits on it.)
    const mark = box.appendChild(document.createElement('span'));
    mark.style.cssText = 'display:inline-block;height:0;vertical-align:baseline';
    return remember(
      key,
      measure(
        box,
        (b) => mark.getBoundingClientRect().top - (b.getBoundingClientRect().top + lh / 2),
      ),
    );
  }
  /**
   * Where a title's first line of text is: its left, its baseline (`mid`, see `baselineOffset`),
   * its font size
   */
  function textLine(el: Element, scale = 1) {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const fs = parseFloat(cs.fontSize) || 16;
    const lh = parseFloat(cs.lineHeight) || fs * 1.25;
    // (Drawn `scale` times its size: in the list `lift` stepped back. Its rect is as drawn, its
    // paddings and line height aren't.)
    const left =
      r.left + ((parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.borderLeftWidth) || 0)) * scale;
    // An inline title (a row's paragraph) reports the box of its glyphs, which sits half its
    // leading below its line, rounded (a pixel off on an odd line height: 21 px, gg76UKbN): its
    // first line is its paragraph's, measured from there as a field's is.
    let block: Element = el;
    while (block.parentElement && getComputedStyle(block).display === 'inline')
      block = block.parentElement;
    const bs = block === el ? cs : getComputedStyle(block);
    const top =
      (block === el ? r : block.getBoundingClientRect()).top +
      ((parseFloat(bs.paddingTop) || 0) + (parseFloat(bs.borderTopWidth) || 0)) * scale;
    // The height its lines take (a row's title shows two at most, the card's all of them).
    const h = r.bottom - (parseFloat(cs.paddingBottom) || 0) * scale - top;
    const base = baselineOffset(cs, lh);
    return {
      left,
      mid: top + (lh / 2 + base) * scale,
      fs: fs * scale,
      lh,
      base,
      width: r.width,
      h,
    };
  }
  /**
   * A row's checkbox, or a note's mark (`scope`: the row's own line, or the card). The mark
   * itself: a row's `data-note-icon` is its line's box, a line tall, so the card's mark started
   * at that box's top, ~4 px above the row's, and slid down from there (RhfB7Uiv).
   */
  function checkIn(scope: Element | null | undefined) {
    return scope?.querySelector<HTMLElement>('[data-slot=checkbox], [data-slot=note-mark]') ?? null;
  }
  /**
   * How much the list `el` is in is drawn scaled now: only ever by an inline scale (the phones'
   * list no longer steps back). Not its computed style: asked in the tap that closes a
   * card, that restyled the page there (~30 ms of it at 1.4× CPU, VRJNLnt6).
   */
  function drawnScale(el: Element) {
    const k = parseFloat(stepper(el.closest('[data-list-pane]'))?.style.scale ?? '');
    return k > 0 ? k : 1;
  }
  /**
   * A new task written in the card instead of an open task (L2LOsbUH): `id`, its place in the list
   * (NewTaskCard's mark there, `[data-task-id]`, its title's line `[data-new-title]`); `body`, the
   * draft (given the card's own full-screen switch, as an open task's details are); `into`, the task once added (its row, which the card closes into); `dismiss`, closes it
   * as a tap beside it would (adding what's written).
   */
  export type FloatNewTask = {
    id: string;
    body: import('svelte').Snippet<[{ expanded: boolean; toggle: () => void }]>;
    into: () => string | null;
    dismiss: () => void;
    /**
     * Floating, no place of its own in view (no mark): in the middle of its room, not at its top
     * (the desktop Inbox's quick add, CUffTtZF)
     */
    centered?: boolean;
    /** Over the page, no place of its own in view (`data-floating`) */
    floating?: boolean;
    /**
     * (brA9mCfX, QAot4uCi: Shift+Enter) Handing over to the next new task's card right below:
     * this one goes and that one comes without motion, nor its row lighting up
     */
    instant?: (how: 'open' | 'close') => boolean;
  };

  /** Its row in the list, not one in a card's subtasks */
  export function rowOf(id: string): HTMLElement | null {
    if (clickedRow?.isConnected && clickedRow.dataset.taskId === id) return clickedRow;
    for (const el of document.querySelectorAll<HTMLElement>(
      `main [data-task-id="${CSS.escape(id)}"]`,
    ))
      if (!el.closest('[data-float-card]')) return el;
    return null;
  }

  /**
   * Phones: the top of task `id`'s card, open and resting where it is (not closing, nothing on it
   * moving), for a card that takes over from it (`takenOver`); null if there's none such.
   */
  export function restingTop(id: string): number | null {
    const c = document.querySelector<HTMLElement>(
      `[data-float-task="${CSS.escape(id)}"][data-state=card]:not([data-closing])`,
    );
    return c && !c.getAnimations({ subtree: true }).length ? c.getBoundingClientRect().top : null;
  }
</script>

<script lang="ts">
  import { Portal } from 'bits-ui';
  import { tick as tickDom, untrack } from 'svelte';
  import type { Task } from '#lib/tasks.js';
  import {
    EASE,
    flashTask,
    foldingEdge,
    isLeaving,
    MOTION,
    reducedMotion,
    UNFOLD_MS,
  } from '#lib/motion.svelte.js';
  import { scrollGlide } from '#lib/scroll-glide.js';
  import { keepLayers } from '#lib/motion/layers.svelte.js';
  import { standIn, type StandIn } from '#lib/motion/grow-shadow.js';
  import { takePlusTap } from '#lib/mobile-nav/plus-tap.js';
  import {
    ownerOf,
    play as playMotion,
    settle as settleMotion,
    settleOwn,
    startUnder,
    timelineNow,
    type Playing,
  } from '#lib/motion/runtime/play.js';
  import type { Track as RideTrack } from '#lib/motion/runtime/plan.js';
  import {
    drawnAt,
    handover,
    planRide,
    playTitleFade,
    playRestFade,
    playTwin,
    restWindow,
    rideDy,
    type Handover,
    type Part as RidePart,
    type Rect as RideRect,
    type RideGeometry,
    type TwinEnds,
  } from '#lib/motion/runtime/ride.js';
  import {
    morphAt,
    planMorph,
    type MorphGeometry,
    type MorphPart,
  } from '#lib/motion/runtime/morph.js';
  import { morphSurface, type MorphSurface } from '#lib/motion/morph-surface.js';
  import { animateLayout } from '#lib/motion/runtime/self-check.js';
  import { machine } from '#lib/motion/runtime/machine.js';
  import {
    atRest,
    CURVES,
    curveOf,
    REST,
    shut,
    type Curve,
    type Frame,
    type Inset,
  } from '#lib/motion/runtime/plan.js';
  import {
    heightWithoutKeyboard,
    holdOverlay,
    imeMotion,
    keyboardComing,
    keyboardOverlaid,
    KeyboardTop,
    rememberKeyboardTop,
  } from '#lib/keyboard.svelte.js';
  import {
    floatDim,
    floatPanel,
    floatTune,
    MAX_SHARE,
    PHONE_MAX_SHARE,
    type FloatDrag,
    type FloatLanding,
  } from '#lib/float-card.js';
  import { decide, releaseSpeed, upClose, type FloatSwipe } from '#lib/float-swipe.js';
  import { tick } from '#lib/haptics.js';
  import { m } from '#lib/i18n.js';
  import { prefs } from '#lib/prefs.svelte.js';
  import { centredPanelLeft } from '#lib/islands.js';
  import { islandsLayout } from '#lib/islands-layout.svelte.js';
  import { settle as settleLayout } from '#lib/layout-settle.js';
  import { revealTask } from '#lib/workspace/actions.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import TaskDetailPane from './TaskDetailPane.svelte';
  import type { TaskPeek } from '#lib/task-peek.js';
  import { drawnUntilAway } from '#lib/near.js';
  import { CHECKLIST_HOLD_MS } from '#lib/dnd.js';

  /**
   * /dev/open's floating card (lib/float-card.ts): the open task over its row, its title where the
   * row's is, as wide as the list (not edge to edge), risen only as far as it must to fit. Phones
   * and desktops alike. `open` false: it fades away, then `onclosed`.
   *
   * Full screen (its enlarge button, or a swipe up): the card's own box grows to the screen (a
   * desktop's list pane) and it behaves like a bottom sheet: what it holds scrolls, a drag down
   * makes it a card again (far down or flicked: closes). With `max` it opens no taller than
   * MAX_SHARE of the screen (phones: PHONE_MAX_SHARE), and a drag anywhere on it moves it: up,
   * full screen; down, closed.
   *
   * Two layouts: the card (its height its content's, up to the room there is) and full screen (the
   * screen's box, its content column where the card's was). Going between them, it's laid out full
   * screen at once and cut (clip-path) to the card's box, its content and bottom row moved to where
   * they were (translate); then all of it slides to the full box, and back the other way.
   *
   * Desktops (the lab's `floatPanel`, on by default): full screen is the side panel at the right,
   * the list making room beside it. Narrower than the card, so its text wraps anew: the box goes
   * over (clip-path over both boxes) while what it holds fades out and in again at its new width.
   * A task opened while one is there opens there too.
   *
   * `beside` (desktops: a board's floating card, the calendar's): next to its task instead, on the
   * side with more room, as wide as it was last made (its outer edge drags; double-click resets),
   * as tall as what it holds up to the window. It stays by its task as the view scrolls, and
   * another task opened while it's there makes it glide over to that one.
   */
  let {
    task,
    newTask,
    open,
    max,
    beside = false,
    peek,
    from,
    fromTop,
    onclosed,
  }: {
    /** The open task (or `newTask`) */
    task?: Task;
    newTask?: FloatNewTask;
    open: boolean;
    max: boolean;
    beside?: boolean;
    /**
     * Shown for the mouse resting on a link to the task (TaskLinkPeek), with `beside`: next to
     * `at` (not its row), it fades in and out, and closing it (a swipe) and its ⤢ are the peek's.
     */
    peek?: TaskPeek;
    /** The task whose card this one takes over from (opened from it: its parent, a link) */
    from?: string | null;
    /**
     * That card's top as it rested, read before it began to close: this one is made a frame
     * after it (FloatCards, a phone's switch), when that one is closing already
     */
    fromTop?: number | null;
    onclosed: () => void;
  } = $props();

  const { sel, shell, addBar } = getWorkspace();
  /**
   * Its resize edges: the left one, and the right one in the islands' left layout (centred, it
   * sits at the window's edge, IcS9gLDL)
   */
  const edges = $derived<('start' | 'end')[]>(
    islandsLayout.centred === 'left' ? ['start', 'end'] : ['start'],
  );

  /** It wears the islands' material (islands.css): their corners, and their solid colour */
  const islands = document.documentElement.hasAttribute('data-islands');
  /** Card corners, px */
  // (The islands tuner, /dev/islands-tune, tunes the islands' corners: the card follows them)
  const RADIUS = islands
    ? parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--island-r')) || 18
    : 16;
  /** The surface under it while it rides (it carries its shadow and covers what it crosses) */
  const surfaceOf = (el: HTMLElement) =>
    islands
      ? getComputedStyle(el).getPropertyValue('--island-solid')
      : getComputedStyle(el).backgroundColor;
  /** From the edges of the list it floats over, and above the keyboard */
  const EDGE = 6;
  const KB_GAP = 8;
  /** Room left below it without a keyboard (phones: the bottom bar's place) */
  const BOTTOM_GAP = 14;
  /** Desktops' boards: past its column on each side (wider than the column, XojOEfcW) */
  const BOARD_PAST = 24;
  /** The keyboard's own pace (EASE.out: a scroll's, so the list and the card stay in step) */
  const KB_UP = 280;
  /** Floating: from the screen's top and bottom (or the keyboard), and its sides (PlaceCard's) */
  const FLOAT_GAP = 12;
  const FLOAT_TOP = 16;
  const FLOAT_SIDE = 12;
  const KB_DOWN = 220;
  /** The longest a new task's card waits for the + grow's motion to load (plusGrowPart), ms */
  const PLUS_WAIT_MS = 300;

  // Fixed for its life: where it was opened from and what it floats in.
  const id = untrack(() => task?.id ?? newTask!.id);
  /** A new task's card: written in, not an open task */
  const draft = untrack(() => newTask);
  const peekAt = untrack(() => peek?.at);
  /** A new task's card over the page, no place of its own in view (`data-floating`) */
  const floats = !!draft?.floating && !untrack(() => beside);
  /** Closed by a swipe: the open task unselected, a new one added if it has a title (a peek: it) */
  const dismiss = () =>
    peekAt ? peek!.close() : draft ? draft.dismiss() : (sel.selectedId = null);
  const row0 = peekAt ? null : rowOf(id);
  /** Opened from the calendar: below its task where it fits, in the colours of an event's card */
  const inCalendar = !!row0?.closest('[data-testid=calendar-page]');
  /** Room below its task for it to open there, px */
  const BELOW_ROOM = 300;
  /** Beside its task, not over it (desktops) */
  const nextTo = untrack(() => beside);
  /** On a board: as wide as the screen (phones) or wider than its column */
  const onBoard = !nextTo && !!row0?.closest('[data-board-column], [data-testid=board]');
  const phone = untrack(() => shell.phone);
  /**
   * What it scrolls with, portalled into it: desktops' boards, the board (not a column's
   * scroller: only as tall as its cards, it would cut it), so it stays in its column as the board
   * scrolls sideways. (Not while the list steps back on desktops, the lab's
   * `floatDim`: scaled, the board would scale it too.)
   */
  const scroller =
    !phone && onBoard && !floatDim()
      ? (row0?.closest<HTMLElement>('[data-testid=board]') ?? null)
      : null;
  /** Where it's portalled: into what it scrolls with, or over everything */
  const target: HTMLElement = scroller ?? document.body;
  /** In the board's scroller (positioned in its content), not fixed */
  const inBoard = !!scroller;
  /** Desktops: full screen is the side panel */
  const panel = !phone && floatPanel();
  // Measured as it's made: before `lift` steps the list back (or, switching, while it's back).
  const boxes = listBoxes(row0);
  /** Where its row's title shows (a new task's: where its row's will, NewTaskCard's mark) */
  const rowTitle0 = (() => {
    const r = row0
      ?.querySelector('[data-testid=task-title], [data-new-title]')
      ?.getBoundingClientRect();
    // (A new task's place at the list's end, the list gliding up to make the card's room: where
    // it will be, NewTaskCard's `shift`.)
    const shift = (row0 as (HTMLElement & { shift?: number }) | null)?.shift ?? 0;
    return r ? new DOMRect(r.x, r.y - shift, r.width, r.height) : null;
  })();
  /**
   * Its row's title down from its list's top and the list's scroll, in layout px (the list's step
   * back aside): where the card was lined up with it (`followRow`)
   */
  function rowInList() {
    const t = rowOf(id)?.querySelector('[data-testid=task-title]');
    const list = t?.closest<HTMLElement>('.overflow-y-auto');
    if (!t || !list) return null;
    const l = list.getBoundingClientRect();
    const scale = list.offsetHeight ? l.height / list.offsetHeight : 1;
    return { y: (t.getBoundingClientRect().top - l.top) / scale, at: list.scrollTop, scale, list };
  }
  let rowAt = rowInList();
  /** Its row's title's first line, as it showed (the card starts with its title there) */
  const rowLine0 = (() => {
    const t = row0?.querySelector('[data-testid=task-title]');
    if (!t) return null;
    const l = textLine(t);
    return { left: l.left, mid: l.mid, h: l.h, base: l.base, cap: capHeight(getComputedStyle(t)) };
  })();
  /** Its row's own box as it showed (the card starts cut to it) */
  const rowBox0 = (() => {
    const t = row0?.querySelector('[data-testid=task-title]');
    return t ? rowBox(t) : null;
  })();
  /** Its row's checkbox and details (the card starts with them there), as they showed */
  const rowParts0 = (() => {
    const line = row0?.querySelector('[data-testid=task-title]')?.closest('[data-testid=task]');
    if (!line) return null;
    const meta = line.querySelector<HTMLElement>('[data-testid=task-meta]');
    return {
      check: checkIn(line)?.getBoundingClientRect() ?? null,
      meta,
      metaBox: meta?.getBoundingClientRect() ?? null,
      scale: drawnScale(line),
    };
  })();
  /** Its row's sides, as they are unscaled (the pane scales around its middle) */
  const rowX0 = (() => {
    const r = (onBoard ? row0?.closest('[data-board-column]') : row0)?.getBoundingClientRect();
    if (!r) return null;
    const mid = boxes.pane.left + boxes.pane.width / 2;
    return { left: mid + (r.left - mid) / boxes.scale, right: mid + (r.right - mid) / boxes.scale };
  })();

  /**
   * Beside its task: the side with more room in the view beside `row`; the calendar's opens below
   * its task where there's room for it (vIohy5ee)
   */
  function sideOf(row: Element | null | undefined): 'left' | 'right' | 'below' {
    const main = document.querySelector('main')?.getBoundingClientRect();
    const c = peekAt?.() ?? row?.getBoundingClientRect();
    if (!nextTo || !main || !c) return 'right';
    if (inCalendar && window.innerHeight - c.bottom >= BELOW_ROOM) return 'below';
    return main.right - c.right >= c.left - main.left ? 'right' : 'left';
  }
  /** Beside its task: its side, decided as it opens, and again when the task moves elsewhere */
  let side = $state<'left' | 'right' | 'below'>(untrack(() => sideOf(row0)));
  /** Beside its task: the row it was last lined up with */
  let besideRow: HTMLElement | null = null;
  /** Beside its task: its width (the setting, or as its edge is being dragged), px */
  const WIDE = { min: 280, max: 640, reset: 320 };
  const clampWidth = (w: number) => Math.round(Math.min(WIDE.max, Math.max(WIDE.min, w)));
  let dragged = $state<number | null>(null);
  const width = $derived(clampWidth(dragged ?? prefs.boardCardWidth.current));
  /**
   * Beside its task: its height once its top or bottom edge was dragged (as that's dragged; else
   * the setting; null: as high as what it holds), and how far above its task's row its top went
   * as its top edge was dragged up (this card's, while it's open), px (ASjd9HR9)
   */
  const TALL_MIN = 160;
  let draggedTall = $state<number | null>(null);
  const tall = $derived(nextTo ? (draggedTall ?? prefs.boardCardHeight.current) : null);
  let raised = $state(0);
  /** Beside its task: from it, and from the window's edges, px */
  const BESIDE_GAP = 8;
  const WINDOW_GAP = 12;
  /** Beside its task: no taller than this (RrqKBh43), px */
  const BESIDE_MAX = 896;

  let card = $state<HTMLElement | null>(null);
  let col = $state<HTMLElement | null>(null);
  /** Around its column: on phones, as it grows or shrinks, it cuts at the card's bottom edge */
  let cutBox = $state<HTMLElement | null>(null);
  /** Its grip (with `max`, and full screen) */
  let grab = $state<HTMLElement | null>(null);
  /** Full screen (its enlarge button shows minimize) */
  let full = $state(false);
  /** Desktops, leaving the side panel: its details are laid out as the card's again (measured) */
  let leaving = $state(false);
  /** Desktops, in the side panel: its details are the task panel's, exactly (O9icEPVO: enlarged, it behaves as the side panel does) */
  const asPanel = $derived(panel && full && !leaving && !nextTo && !draft);
  type Phase = 'opening' | 'rest' | 'full' | 'moving' | 'drag' | 'closing';
  /**
   * Where the card is (the runtime's `machine`): what may follow what, `closing` the end of it.
   * Each async step notes `cardState.entry` as it begins (`go`) and stops after an await when it
   * changed: taken over, even by a step of the same kind (a morph turned back by another).
   */
  const cardState = machine<Phase, Phase>('opening', {
    opening: {
      on: { rest: 'rest', full: 'full', moving: 'moving', drag: 'drag', closing: 'closing' },
    },
    rest: {
      on: { rest: 'rest', full: 'full', moving: 'moving', drag: 'drag', closing: 'closing' },
    },
    full: {
      on: { rest: 'rest', full: 'full', moving: 'moving', drag: 'drag', closing: 'closing' },
    },
    moving: {
      on: { rest: 'rest', full: 'full', moving: 'moving', drag: 'drag', closing: 'closing' },
    },
    drag: { on: { rest: 'rest', full: 'full', moving: 'moving', closing: 'closing' } },
    closing: {},
  });
  /** Goes to `to` (from `closing`, nowhere); the entry it's at, for the step's checks after an await */
  function go(to: Phase) {
    cardState.send(to);
    return cardState.entry;
  }
  /** The list's frame where it floats (viewport px), taken as it opens: `lift` scales the list */
  let frame = { top: 0, bottom: 0, left: 0, right: 0 };
  /** The window's height when `frame` was taken */
  let frameInner = 0;
  /** Its left edge and width, viewport px */
  let x = { left: 0, width: 0 };
  /** Its left padding: its title starts where its row's does */
  /**
   * Its padding: the morph's card's (PlaceCard: edge to edge on phones, py-3 px-4 with its title
   * indent; desktops its row's box), so what's in it sits as it does there (XojOEfcW: copy it exactly).
   */
  /**
   * Desktops, in a list: how far it reaches past its row's sides, padded as much more, so what's
   * in it stays where it is: 4 px, "just a smudge" (the text tuner's
   * `--float-bleed` overrides it, /dev/type-tune)
   */
  const bleed = phone || onBoard || nextTo ? 0 : (tunedBleed() ?? 4);
  function tunedBleed() {
    const v = parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue('--float-bleed'),
    );
    return Number.isNaN(v) ? null : v;
  }
  /**
   * With the band under its bottom row (TaskDetailFooter, fIfRS3I6): its bottom padding the band's
   * room below it, its right padding the text's room (4 px phones, 8 desktop; the band keeps its
   * own right of its ✓), in what the card and its morph lay out, so nothing jumps as a motion
   * starts or ends.
   */
  const BAND_PAD = { right: phone ? 4 : 8, bottom: 8 };
  const bandPad = <P extends { right: number; bottom: number }>(p: P): P => {
    const banded = () => !!card?.querySelector('[data-place-band]');
    return {
      ...p,
      get right() {
        return banded() ? BAND_PAD.right : p.right;
      },
      get bottom() {
        return banded() ? BAND_PAD.bottom : p.bottom;
      },
    };
  };
  const PAD = bandPad(
    phone
      ? { top: 12, right: 16, bottom: 12, left: 12 }
      : { top: 13, right: 9 + bleed, bottom: 13, left: 9 + bleed },
  );
  /** Where it lines up with its row (its top, viewport px, as it opened) */
  let aligned = 0;
  let kbLine: number | null = null;
  /**
   * Phones: where its top was as the keyboard went (null: it never went). It stays there, it
   * doesn't slide back down to where it rested before the keyboard came (hfoio4mw). Not a new
   * task's in place: that one stands in its place in the list, which comes back down with the
   * keyboard (add-bar's room, kvTrJycN).
   */
  let keptTop: number | null = null;
  /** The keyboard's line goes to `kb`: as it goes, where it's drawn now is kept (`keptTop`) */
  function keyboardTo(kb: number | null, keep = true) {
    const inList = !!draft && !floats;
    const was = kbLine !== null && kbReal;
    if (keep && kb === null && was && phone && !nextTo && !inBoard && !inList && card)
      keptTop = Math.round(card.getBoundingClientRect().top);
    kbLine = kb;
    // (Only a keyboard that came, for its own field: a new task's card opened on where one would
    // end goes down when none does, a hardware keyboard, keyboard-late.spec (`keyboard()` drops
    // the guess once one has); one opened over another's keyboard (search's, a card's it was
    // opened from) goes back to its row as that goes, TvQO8oeO.)
    kbReal = kb !== null && kbGuess === null && !!card?.contains(document.activeElement);
  }
  /** `kbLine` is a keyboard that came for its own field, not where one would end (`kbGuess`) */
  let kbReal = false;
  const vk = new KeyboardTop();
  /**
   * Phones: where a keyboard that's coming will end (where it ended last time), until the page has
   * resized for it. The page resizes only as the keyboard is (nearly) up, so the card goes there as
   * its field takes the focus, in step with the keyboard, not after it (it was covered first, then rose; a new task's slid down onto it).
   */
  let kbGuess: number | null = null;
  let kbGuessTimer = 0;
  function expectKeyboard() {
    // (The keyboard overlaying the page, the app tells where it ends as it starts to move: an open
    // task's card waits for that and rides with it, rideIme. A guess sent it there 0.3–0.6 s
    // early, at the tap, and a focus while it unfolded snapped it there as that ended. A new task's still opens where the keyboard will be.)
    if (keyboardOverlaid.current && !draft) return false;
    const guess = phone ? keyboardComing() : null;
    if (guess === null || guess >= innerHeight - 80) return false;
    kbGuess = guess;
    clearTimeout(kbGuessTimer);
    cancelAnimationFrame(kbWaitFrame);
    // (None came after all: a hardware keyboard, the field gave the focus back.)
    const giveUp = () => {
      if (kbGuess === null) return;
      kbGuess = null;
      relayout();
    };
    if (!draft?.floating) kbGuessTimer = window.setTimeout(giveUp, 1500);
    else {
      // Floating (PlaceCard's, 4h9L291X): once the page has drawn 2.5 s without resizing for it,
      // counted in frames, a held-up one as short. A slow phone's keyboard takes longer than a
      // timer's 1.5 s (the emulator's: 0.8–1.7 s after the tap, once 6 s with the page held up
      // for 5 of them), and the card went off the keyboard to come and back as the page resized.
      let waited = 0;
      let prev: number | null = null;
      const wait = (now: number) => {
        if (prev !== null) waited += Math.min(now - prev, 100);
        prev = now;
        if (kbGuess === null) return;
        if (waited < floatTune().pace * 2500) kbWaitFrame = requestAnimationFrame(wait);
        else giveUp();
      };
      kbWaitFrame = requestAnimationFrame(wait);
    }
    return true;
  }
  let kbWaitFrame = 0;
  // The app's float shadow (layout.css, "Shadows"), as at rest.
  const shadow = 'var(--shadow-float)';

  type Box = { top: number; left: number; width: number; height: number };

  const reduced = reducedMotion;
  /** A duration at the lab's speed (FloatTune.slow); 0 with reduced motion */
  const ms = (n: number) => (reduced() ? 0 : Math.round(n * floatTune().pace));
  /** The task's details in it: their top (the content) and bottom row */
  const body = () => col!;
  const foot = () => card?.querySelector<HTMLElement>('[data-detail-foot]') ?? null;
  const detail = () => card?.querySelector<HTMLElement>('[data-testid=task-detail]') ?? null;
  /** Phones in place: its text's scroller */
  const textScroll = () => card?.querySelector<HTMLElement>('[data-testid=inline-scroll]') ?? null;

  /**
   * Phones: the top of the card it takes over from (a task opened from another one's card: its
   * parent, a subtask, a link), resting where it is: it opens there, not by its row, which the
   * list only brings into view meanwhile (it opened under the status bar, XYNG44if). Not over the
   * keyboard: it goes as that card closes, and this one would stay up where it was.
   */
  const takenOver = (() => {
    const was = untrack(() => from);
    if (!was || !phone || draft || peekAt || nextTo || onBoard || keyboard() !== null) return null;
    const read = untrack(() => fromTop);
    return read !== undefined ? read : restingTop(was);
  })();
  /** Where the keyboard starts (viewport px), or null: phones only */
  function keyboard(): number | null {
    if (!phone) return null;
    // Overlaying the page (the app): where the app said the keyboard is going, the page's own
    // size knows nothing of it. (A guess for a new task's until then.)
    if (keyboardOverlaid.current && imeMotion.current) {
      if (imeMotion.current.top !== null) kbGuess = null;
      return imeMotion.current.top ?? kbGuess;
    }
    if (vk.current !== null) return vk.current;
    const vv = window.visualViewport;
    const bottom = vv ? vv.offsetTop + vv.height : innerHeight;
    if (heightWithoutKeyboard() - bottom > 80) {
      kbGuess = null;
      return Math.round(bottom);
    }
    return kbGuess;
  }
  /** How much of the screen it opens at most (with `max`) */
  const maxShare = phone ? PHONE_MAX_SHARE : MAX_SHARE;
  /** The room it can rest in: from the list's top to the keyboard (or the screen's bottom) */
  function room() {
    const kb = kbLine;
    // Floating (no place of its own in view): over the page as PlaceCard's was, 1 rem from the
    // screen's top (below the status bar) and from its bottom or the keyboard's top.
    if (floats) {
      const top = statusBar() + FLOAT_TOP;
      const bottom = (kb ?? window.innerHeight) - FLOAT_GAP;
      let height = Math.max(120, bottom - top);
      if (max) height = Math.min(height, Math.round(heightWithoutKeyboard() * maxShare));
      return { top, bottom, height };
    }
    const bottom =
      kb !== null ? kb - KB_GAP : Math.min(frame.bottom, window.innerHeight) - BOTTOM_GAP;
    // (Phones: below the status bar, even where the list runs under it, XYNG44if.)
    const top = Math.max(frame.top + EDGE, statusBar() + EDGE);
    let height = Math.max(120, bottom - top);
    if (max) height = Math.min(height, Math.round(heightWithoutKeyboard() * maxShare));
    if (nextTo) height = Math.min(height, BESIDE_MAX);
    // Opened from another card: no taller than the room below where that one was, so it stays
    // there (a 60% card rose above it, AlLflFcu), though never under the desktops' share: below
    // a short card low on the screen it still rises. (Not once the keyboard came: it moves onto
    // that.)
    if (takenOver !== null && kb === null)
      height = Math.min(
        height,
        Math.max(
          120,
          Math.round(bottom - takenOver),
          Math.round(heightWithoutKeyboard() * MAX_SHARE),
        ),
      );
    return { top, bottom, height };
  }
  /** Full screen: the whole screen on phones (down to the keyboard), the list pane on desktops */
  /**
   * The phone's status bar over the top of the screen, px (`env(safe-area-inset-top)`, 0 where
   * there's none): full screen, the card's grip and content stay below it (j1wrMMzn)
   */
  /** The status bar's height as the full-screen layout was last made (`gripFull` reads it) */
  let fullInset = 0;
  /** The status bar's height (topInset), measured once: room() runs on every layout */
  let statusBarPx: number | null = null;
  const statusBar = () => (statusBarPx ??= topInset());
  function topInset() {
    if (!phone) return 0;
    const probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;top:0;left:0;width:0;height:env(safe-area-inset-top, 0px);visibility:hidden;pointer-events:none';
    document.body.append(probe);
    const h = probe.getBoundingClientRect().height;
    probe.remove();
    return h;
  }
  function fullBox(): Box & { radius: number; padTop: number } {
    if (phone) {
      const bottom = kbLine ?? window.innerHeight;
      // Its content as far below the status bar as it is below the top without one.
      fullInset = topInset();
      const padTop = 22 + fullInset;
      return { top: 0, left: 0, width: window.innerWidth, height: bottom, radius: 0, padTop };
    }
    // (Unscaled: `lift` steps the pane back.)
    const el = document.querySelector<HTMLElement>('[data-list-pane]');
    const pane = stepper(el)?.style.scale && unscaled ? unscaled.pane : el?.getBoundingClientRect();
    const r = pane ?? { top: 0, left: 0, width: innerWidth, height: innerHeight };
    return {
      top: r.top + 8,
      left: r.left + 8,
      width: r.width - 16,
      height: r.height - 16,
      radius: RADIUS,
      padTop: 22,
    };
  }

  /** The side panel's width (the app's: a third of the list pane, Settings), px */
  const panelWidth = () => Math.round(untrack(() => shell.detailWidth)) || 360;
  /** The side panel: at the right of where the list was, beside the room it made */
  function panelBox(): Box & { radius: number; padTop: number } {
    const el = document.querySelector<HTMLElement>('[data-list-pane]');
    const r = el?.getBoundingClientRect() ?? new DOMRect(0, 0, innerWidth, innerHeight);
    // (The tuner's Sheets layout, /dev/islands-tune, keeps a board's pane whole: the panel lies over
    // the board's end, so the room is what its CSS really leaves.)
    const margin =
      el && document.documentElement.dataset.tuneLayout === 'sheets'
        ? getComputedStyle(el).marginInlineEnd
        : el?.style.marginInlineEnd;
    const end = parseFloat(margin ?? '') || 0;
    const width = panelWidth();
    // (The islands centred: where their layout puts a task panel, beside the list, lib/islands.ts)
    const centred = centredPanelLeft(document);
    // (The islands: the task panel's own inset from the window's edges, --island-inset; O9icEPVO)
    const html = document.documentElement;
    const inset = html.hasAttribute('data-islands')
      ? parseFloat(getComputedStyle(html).getPropertyValue('--island-inset')) || 8
      : 8;
    return {
      top: r.top + inset,
      left: centred ?? r.right + end - inset - width,
      width,
      height: r.height - 2 * inset,
      radius: RADIUS,
      padTop: 16,
    };
  }
  /** The side panel's padding, px (its content starts 16 px in, as the app's panel's) */
  /** In the side panel: the task panel's own padding (DetailCard's pt-5 px-6 pb-3, in rem: the
   * root font isn't 16 px), its details laid out as there (O9icEPVO) */
  const panelPad = () => {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    // (Whole pixels, as the app's spacing comes out: 21, 26, 13 at 17 px)
    const r = (n: number) => Math.round(n * rem);
    return bandPad({ top: r(1.25), right: r(1.5), bottom: r(0.75), left: r(1.5) });
  };

  /**
   * Desktops: the list makes room for the side panel at its right (the app's own margin, as its
   * side panel's), gliding over; or takes it back. `measure` runs once it's laid out anew.
   */
  let roomAnim: Animation | null = null;
  function makeRoom(on: boolean, measure?: () => void) {
    const pane = document.querySelector<HTMLElement>('[data-list-pane]');
    if (!pane || on === roomMade) return measure?.();
    roomMade = on;
    // (The rows the card isn't don't fade back while it's the side panel: FloatCards.)
    // (On the pane, not <html>: there it restyled every row, jdiErjNs.)
    pane.toggleAttribute('data-float-in-panel', on);
    // From where it is now (mid-glide too) to its new margin, measured there first.
    const from = getComputedStyle(pane).marginInlineEnd;
    roomAnim?.cancel();
    pane.style.marginInlineEnd = on ? `${panelWidth() + 24}px` : '';
    // (The islands centred lay the list out anew around the panel, their own margin: lib/islands.ts)
    settleLayout();
    const to = getComputedStyle(pane).marginInlineEnd;
    measure?.();
    if (from === to || !ms(1) || document.documentElement.hasAttribute('data-islands-centred'))
      return;
    // Its margin itself glides (a layout each frame, desktops only): the list's scrollbar, its
    // header's buttons at the right and its filters move with everything else. A FLIP of the
    // rows alone left those jumping. The card is fixed meanwhile.
    roomAnim = animateLayout(
      pane,
      [{ marginInlineEnd: from }, { marginInlineEnd: to }],
      { duration: ms(MOTION.panel), easing: EASE.inOut },
      'the list makes room: its scrollbar and header buttons move with it',
    );
  }
  /** Beside its task: the window, less WINDOW_GAP (room() keeps EDGE and BOTTOM_GAP in) */
  const windowFrame = () => ({
    top: WINDOW_GAP - EDGE,
    bottom: window.innerHeight - WINDOW_GAP + BOTTOM_GAP,
    left: 0,
    right: window.innerWidth,
  });
  /**
   * Beside its task: lined up with it again (it moved: scrolled, the window resized). True when
   * its task's row is another one now (built anew elsewhere: another column).
   */
  function besideTask() {
    const row = peekAt ? null : rowOf(id);
    // Moved (to another column: Move to › section, jVuFd6hK): the side with more room there
    const moved = !!row && !!besideRow && row !== besideRow;
    if (moved) side = sideOf(row);
    if (row) besideRow = row;
    const r = peekAt?.() ?? row?.getBoundingClientRect();
    frame = windowFrame();
    frameInner = innerHeight;
    measureX(r ? { left: r.left, right: r.right } : null);
    if (r) aligned = side === 'below' ? r.bottom + BESIDE_GAP : r.top;
    return moved;
  }
  /** Its row's place again (the list moved): the frame and its sides */
  function remeasure() {
    if (nextTo) return besideTask();
    const row = rowOf(id);
    const b = listBoxes(row);
    frame = { top: b.frame.top, bottom: b.frame.bottom, left: b.frame.left, right: b.frame.right };
    frameInner = innerHeight;
    // (A board's: its column's, wherever the board is scrolled to now.)
    const r = (onBoard ? row?.closest('[data-board-column]') : row)?.getBoundingClientRect();
    const mid = b.pane.left + b.pane.width / 2;
    measureX(
      r ? { left: mid + (r.left - mid) / b.scale, right: mid + (r.right - mid) / b.scale } : null,
    );
  }
  /** Phones: across the list, 6 px from its edges; desktops: its row's width and a little. */
  /** Its sides: phones the list's (or board's) less EDGE; desktops its row's, as the morph's card
   * (a board's: its column's and BOARD_PAST more) */
  function measureX(row: { left: number; right: number } | null) {
    // Floating: 12 px from the screen's sides, at most 36 rem wide, in the middle (PlaceCard's
    // `inset-x-3 mx-auto max-w-xl`).
    if (floats) {
      const w = Math.min(window.innerWidth - 2 * FLOAT_SIDE, 576);
      x = { left: Math.round((window.innerWidth - w) / 2), width: Math.round(w) };
      return;
    }
    if (nextTo) {
      const w = Math.min(width, window.innerWidth - 2 * WINDOW_GAP);
      const at = row
        ? side === 'below'
          ? row.left
          : side === 'right'
            ? row.right + BESIDE_GAP
            : row.left - BESIDE_GAP - w
        : window.innerWidth - WINDOW_GAP - w;
      const left = Math.max(WINDOW_GAP, Math.min(at, window.innerWidth - WINDOW_GAP - w));
      x = { left: Math.round(left), width: Math.round(w) };
      return;
    }
    const rr = phone ? null : row;
    const past = onBoard ? BOARD_PAST : bleed;
    const left = Math.max(frame.left + EDGE, (rr?.left ?? frame.left) - past);
    const right = Math.min(frame.right - EDGE, (rr?.right ?? frame.right) + past);
    x = { left: Math.round(left), width: Math.round(right - left) };
  }

  /**
   * A shadow for its box while that's cut (clip-path cuts its own box-shadow): a surface of its
   * colour over `U`, cut from `from` to `to` as it is, under a drop-shadow, right below it.
   */
  function shadowLayer(
    U: { top: number; left: number; right: number; bottom: number },
    from: Inset,
    to: Inset,
    duration: number,
  ) {
    const el = card!;
    const box = { left: U.left, top: U.top, width: U.right - U.left, height: U.bottom - U.top };
    const s = standIn(el, box, surfaceOf(el));
    const p = moveCard(s.surface, { clip: from }, { clip: to }, duration, CURVES.inOut);
    return { anims: p.animations, remove: () => s.remove(el) };
  }

  /**
   * A new task's card on a phone, over its place in the list: what it holds keeps the layers it
   * gets while it comes (as unfold's parts do), and so does its ✓: Chrome gave the ✓ one of its
   * own mid-grow (overlap) and took it back before the end, a blank frame on a phone
   * (card-frames.spec's path-long-new, card-layers.ts).
   */
  function keepParts(el: HTMLElement) {
    keepLayers(
      el,
      [
        ...el.querySelectorAll<HTMLElement>('[data-task-detail] > *'),
        el.querySelector<HTMLElement>('[data-testid=detail-save]'),
        // (Its scroller, what cuts it and the grip over it: theirs come and go with what Chrome
        // makes of the scrolling and the mask, and all three went on the emulator, new-late.spec.)
        ...el.querySelectorAll<HTMLElement>(
          '[data-scroll-cut], [data-testid=inline-scroll], [data-float-grab]',
        ),
        // (The mic in its place, an empty draft where speech works: the same slot)
        el.querySelector<HTMLElement>('[data-testid=voice-speak]'),
      ],
      true,
    );
  }

  /** A new task's card opening where it floats: see openAt */
  function unfold(el: HTMLElement) {
    const R = el.getBoundingClientRect();
    const box = { left: R.left, top: R.top, width: R.width, height: R.height };
    const s = standIn(el, box, surfaceOf(el));
    const from: Inset = { top: 0, right: 0, bottom: shut(R.height), left: 0, r: 6 };
    const to: Inset = { top: 0, right: 0, bottom: 0, left: 0, r: RADIUS };
    const startTime = timelineNow();
    const d = ms(UNFOLD_MS);
    const parts = [el, s.surface, s.layer].map((target) =>
      playMotion(
        target,
        {
          key: 'unfold',
          // (A pose: it ends cut to its own corners, which settleMotion then takes off.)
          kind: 'pose',
          from: { ...REST, opacity: 0, clip: from },
          to: { ...REST, clip: to },
          duration: d,
          delay: 0,
          curve: CURVES.out,
          opacityStops: [[0.6, 1]],
        },
        { startTime, keep: false, name: 'new-card-unfold' },
      ),
    );
    // What it holds comes in one part after the other (layout.css's `[data-unfolding]`), as it did.
    // Phones: those parts keep the layers they come in on (as PlaceCard's did, card-open): one
    // going as it ends can leave a blank frame there (card-frames.spec.ts, card-layers.ts).
    if (phone) keepLayers(el, el.querySelectorAll<HTMLElement>('[data-task-detail] > *'), true);
    el.dataset.unfolding = '';
    setTimeout(() => delete el.dataset.unfolding, ms(UNFOLD_MS) + 200);
    void Promise.all(parts.map((p) => p.finished)).then(() => {
      s.remove(el);
      // (Taken over meanwhile, the card is the new motion's.)
      settleOwn(el, parts[0]!);
    });
  }

  /** Viewport px → its own: the board's content (at rest) or the viewport */
  function origin(fixed: boolean) {
    if (fixed || !scroller) return { top: 0, left: 0 };
    const r = scroller.getBoundingClientRect();
    return {
      top: r.top + scroller.clientTop - scroller.scrollTop,
      left: r.left + scroller.clientLeft - scroller.scrollLeft,
    };
  }

  /**
   * `v` px on the nearest whole device pixel. The card rests there: a layer on a part of a device
   * pixel draws its text a device pixel off where the same text at rest is, once it's kept
   * (closing: `keep`; the card's whole content stepped a device pixel down as it set off at 1.5x,
   * and its title rode that pixel low, card-title-jump). Whole CSS px at 1x, as before.
   * A place on a half device px is drawn on the one below it: the browser lays out on 64ths of a
   * device px, and its rects come back as 32-bit floats, a hair either side of that grid, so `v`
   * goes onto the grid first. A row's baseline at 233.2 px (1.25x, 291.5 device px) read
   * 233.1999998, rounded to the pixel above, and the row's twin rode a device px above the
   * row's letters and stepped down to them as the close ended (title-path, path-desktop-two).
   */
  function devicePx(v: number) {
    const dpr = devicePixelRatio || 1;
    return Math.round(Math.round(v * dpr * 64) / 64) / dpr;
  }
  /** The card layout at `top` (viewport px): as tall as what it holds, up to the room there is */
  function restAt(top: number) {
    const el = card!;
    const o = origin(false);
    // Measured before its styles change: laid out between full screen's and the card's (no height,
    // no max), it held all its text, its text's scroller had nothing to scroll and the browser put
    // it back at the title. Back from full screen, the text jumped to the top (hBvJP1vi).
    const space = room().height;
    const least =
      onBoard && !draft ? Math.round(heightWithoutKeyboard() * floatTune().boardMin) : 0;
    const s = el.style;
    s.position = inBoard ? 'absolute' : 'fixed';
    s.top = `${devicePx(top - o.top)}px`;
    s.left = `${devicePx(x.left - o.left)}px`;
    s.width = `${x.width}px`;
    s.height = '';
    s.maxHeight = `${space}px`;
    s.minHeight = '';
    // A board's: as high as its task, up to `maxShare`, but no less than the lab's `boardMin` of
    // the screen (its bottom row at its bottom). A new task's only as high as what it holds
    // (ASjd9HR9: it was far taller than needed).
    if (onBoard && !draft) {
      s.minHeight = `${Math.min(space, least)}px`;
    }
    // Beside its task, its top or bottom edge dragged: that high (what it holds scrolls in it).
    if (tall !== null) s.height = `${tallPx(tall)}px`;
    s.padding = `${PAD.top}px ${PAD.right}px ${PAD.bottom}px ${PAD.left}px`;
    s.borderRadius = `${RADIUS}px`;
    s.clipPath = '';
    s.translate = '';
    s.boxShadow = shadow;
    body().style.translate = '';
    const f = foot();
    if (f) f.style.translate = '';
    if (grab) grab.style.translate = '';
    el.dataset.state = 'card';
    full = false;
  }
  /**
   * Its height in the card layout (laid out so for a moment, then put back). Its scrolled parts
   * keep where they were: the card's shorter layout clamped them, and full screen at the end of
   * its text, a drag on up came back at its title (Nfnkpwsi).
   */
  function restHeight() {
    const el = card!;
    const saved = el.getAttribute('style') ?? '';
    const state = el.dataset.state;
    const b = body().getAttribute('style') ?? '';
    const f = foot();
    const fs = f?.getAttribute('style') ?? '';
    const scrolled = [...el.querySelectorAll<HTMLElement>('*')]
      .filter((x) => x.scrollTop > 0)
      .map((x) => [x, x.scrollTop] as const);
    restAt(0);
    const h = el.offsetHeight;
    el.setAttribute('style', saved);
    body().setAttribute('style', b);
    f?.setAttribute('style', fs);
    for (const [x, top] of scrolled) x.scrollTop = top;
    if (state) el.dataset.state = state;
    full = state === 'full';
    return h;
  }
  /** Where it rests: lined up with its row, risen to fit, or (`lift`) on the keyboard */
  function restTop(h: number) {
    const r = room();
    // Floating: phones on the keyboard, or without one at the screen's bottom (near the thumbs, it
    // grows upwards as you write); desktops at the top, or centered (the Inbox's quick add: an
    // empty card's middle at the screen's, it grows downwards as you write).
    if (floats) {
      if (phone) return Math.max(r.top, Math.min(keptTop ?? Infinity, r.bottom - h));
      const want = draft!.centered ? Math.max(r.top, Math.round(innerHeight / 2 - 80)) : r.top;
      return Math.max(r.top, Math.min(want, r.bottom - h));
    }
    // (Never above the room's top: tall, it went off the screen's top, TvQO8oeO.)
    if (kbLine !== null && !inBoard) return Math.max(r.top, r.bottom - h);
    if (keptTop !== null && !inBoard) return Math.max(r.top, Math.min(keptTop, r.bottom - h));
    return Math.max(r.top, Math.min(aligned - raised, r.bottom - h));
  }
  /** Its box in the card layout (viewport px), where it would rest now */
  function restBox(): Box {
    // The board scrolled sideways since: its column's place now.
    if ((onBoard && inBoard) || nextTo) remeasure();
    const height = restHeight();
    const top = inBoard ? currentRestTop() : restTop(height);
    return { top, left: x.left, width: x.width, height };
  }
  /** On a desktop board: where it is in the board now (it moves with it), viewport px */
  function currentRestTop() {
    const el = card!;
    if (el.dataset.state === 'card') return el.getBoundingClientRect().top;
    return lastTop + origin(false).top;
  }
  /** On a desktop board: its top in the board's content (px), kept while full screen */
  let lastTop = 0;

  /** The full screen layout: the screen's box, the content column where the card's was */
  function fullLayout(): Box & { radius: number; padTop: number; padBottom: number } {
    const el = card!;
    if (el.dataset.state === 'card' && inBoard) lastTop = parseFloat(el.style.top) || 0;
    const F = panel ? panelBox() : fullBox();
    const s = el.style;
    s.position = 'fixed';
    s.top = `${F.top}px`;
    s.left = `${F.left}px`;
    s.width = `${F.width}px`;
    s.height = `${F.height}px`;
    s.maxHeight = 'none';
    s.minHeight = '';
    if (panel) {
      const p = panelPad();
      s.padding = `${p.top}px ${p.right}px ${p.bottom}px ${p.left}px`;
    } else {
      // The card's own padding past where its edges were.
      s.paddingLeft = `${Math.max(PAD.left, x.left - F.left + PAD.left)}px`;
      s.paddingRight = `${Math.max(PAD.right, F.left + F.width - (x.left + x.width) + PAD.right)}px`;
      s.paddingTop = `${F.padTop}px`;
      // (With the band: its room below it, as the card's)
      const below = el.querySelector('[data-place-band]') ? `${BAND_PAD.bottom}px` : null;
      s.paddingBottom = phone
        ? `max(${below ?? '10px'}, env(safe-area-inset-bottom))`
        : (below ?? '12px');
    }
    s.borderRadius = `${F.radius}px`;
    s.boxShadow = phone ? 'none' : shadow;
    el.dataset.state = 'full';
    full = true;
    const cs2 = getComputedStyle(el);
    const padTop = parseFloat(cs2.paddingTop) || F.padTop;
    if (grab) grab.style.translate = `0 ${gripFull(padTop)}px`;
    return { ...F, padTop, padBottom: parseFloat(cs2.paddingBottom) || PAD.bottom };
  }

  /**
   * The styles at `p` between card (0) and full screen (1), moved down by `t` px, from card box
   * `C` to full box `F` (laid out full screen)
   */
  function between(
    C: Box,
    F: Box & { radius: number; padTop: number; padBottom: number },
    p: number,
    t: number,
    d = 0,
  ) {
    const q = 1 - p;
    const inset = [
      (C.top - F.top) * q,
      (F.left + F.width - (C.left + C.width)) * q,
      (F.top + F.height - (C.top + C.height)) * q,
      (C.left - F.left) * q,
    ].map((v) => `${Math.max(0, v).toFixed(2)}px`);
    const radius = RADIUS + (F.radius - RADIUS) * p;
    // The content's top: the card's padding below its top, F's padding below F's.
    const a = C.top + PAD.top - (F.top + F.padTop);
    const footGap = C.top + C.height - PAD.bottom - (F.top + F.height - F.padBottom);
    return {
      card: {
        clipPath: `inset(${inset.join(' ')} round ${radius.toFixed(2)}px)`,
        translate: `0 ${t}px`,
      },
      // (`d`: its text's scroll pulled back full screen, morph.ts `scrolled`.)
      body: { translate: `0 ${((a - d) * q).toFixed(2)}px` },
      foot: { translate: `0 ${((footGap - a + d) * q).toFixed(2)}px` },
      grip: { translate: `0 ${(gripFull(F.padTop) * p).toFixed(2)}px` },
      // Its shadow fades as it nears full screen (a phone's has none there).
      shade: { opacity: (phone ? q : 1).toFixed(3) },
    };
  }
  /**
   * The grip's own move full screen: as far below the top as on the card (5 px, the card's
   * padding below it) plus 4 px, below the status bar (j1wrMMzn). Its content's top moves from PAD.top below the card's top to
   * `padTop` below the screen's: without it the grip went up with the morph's first frame, over
   * the card's edge.
   */
  const gripFull = (padTop: number) => PAD.top + 4 + fullInset - padTop;
  /**
   * Its shadow while it grows or shrinks (laid out full screen, cut to its shape: the cut takes
   * its own box-shadow): a surface cut and moved as it is, under a drop-shadow, fading as it nears
   * full screen.
   */
  let morphShade: StandIn | null = null;
  $effect(() => () => unshade());
  function shade() {
    if (morphShade) return morphShade;
    const el = card!;
    const r = el.getBoundingClientRect();
    const t = parseFloat(el.style.translate.split(' ')[1] ?? '0') || 0;
    const box = { left: r.left, top: r.top - t, width: r.width, height: r.height };
    morphShade = standIn(el, box, surfaceOf(el));
    morphShade.layer.dataset.morphShadow = '';
    return morphShade;
  }
  function unshade() {
    morphShade?.remove(card);
    morphShade = null;
    unsurf();
  }
  /**
   * Phones: the morph by moves alone (morph.ts `moves`): its surface and shadow (morph-surface.ts),
   * and the card cutting what it holds at its own bottom edge, its own colour and shadow left to
   * the stand-in meanwhile
   */
  let morphSurf: MorphSurface | null = null;
  /** The band under the bottom row as the stand-in draws it (fIfRS3I6) */
  let bandStand: HTMLElement | null = null;
  /**
   * The band under the bottom row drawn on the card's stand-in while it moves, as part of its
   * surface: in `inner`, which has the card's bottom edge and round corners, its top as far above
   * that edge as the band's above the card's bottom (`padBottom` below the row). In the card
   * meanwhile it isn't drawn (`data-standin`). Every frame is then a move.
   */
  function standInBand(el: HTMLElement, S: MorphSurface, padBottom: number) {
    const band = el.querySelector<HTMLElement>('[data-place-band]');
    const row = band?.closest<HTMLElement>('[data-detail-foot]');
    if (!band || !row) return null;
    // (Both moved alike: the band's top above the row's bottom is what it is at rest.)
    const k = row.getBoundingClientRect().bottom - band.getBoundingClientRect().top + padBottom;
    const b = getComputedStyle(band, '::before');
    const d = document.createElement('div');
    // (Down past inner's bottom edge, which cuts it there, with its corners.)
    d.style.cssText = `position:absolute;left:0;right:0;top:calc(100% - ${k}px);height:${k + 400}px;border-radius:${b.borderTopLeftRadius} ${b.borderTopRightRadius} 0 0`;
    d.style.background = b.backgroundColor;
    d.style.willChange = 'transform';
    S.inner.append(d);
    return d;
  }
  /** What scrolls in the card and the box that cuts it at the bottom row's bottom (TaskDetail) */
  const scrollCut = () => card?.querySelector<HTMLElement>('[data-scroll-cut]') ?? null;
  const scrollIn = () => card?.querySelector<HTMLElement>("[data-testid='inline-scroll']") ?? null;
  /** The title stuck at the top of what scrolls: it stays at the card's top (morph.ts `stick`) */
  const stick = () => card?.querySelector<HTMLElement>('[data-stick]') ?? null;
  function surf(m: Morph) {
    if (morphSurf) return morphSurf;
    const el = card!;
    morphSurf = morphSurface(el, m.C, m.F, { background: surfaceOf(el), radius: RADIUS });
    el.dataset.standin = '';
    bandStand = standInBand(el, morphSurf, morphGeometry(m).padBottom);
    // The box that cuts its bottom as tall as the card, the card's paddings its own: what it
    // holds laid out where it was.
    const cs = getComputedStyle(el);
    if (cutBox) {
      cutBox.style.margin = `-${cs.paddingTop} 0 -${cs.paddingBottom}`;
      cutBox.style.padding = `${cs.paddingTop} 0 ${cs.paddingBottom}`;
    }
    // (Its parts layers of their own meanwhile: CSS, so what the runtime keeps inline stays.)
    el.dataset.morphMoves = '';
    return morphSurf;
  }
  /** What the morph moves in the card */
  const movers = () =>
    [card, cutBox, body(), foot(), grab, scrollCut(), scrollIn(), stick(), bandStand].filter(
      (x): x is HTMLElement => !!x,
    );
  /** Whether a drag put its parts in place by hand (`applyMoves`), inline */
  let movedByHand = false;
  /** Its colour and shadow are its layout's again */
  function unsurf() {
    if (!morphSurf) return;
    morphSurf.remove();
    morphSurf = null;
    bandStand = null;
    if (card) {
      delete card.dataset.standin;
      // Its own colour back at once: the islands' colour transition (islands.css) faded it in from
      // the stand-in's transparent over 380 ms, the list showing through the card.
      card.style.transition = 'none';
      delete card.dataset.morphMoves;
      void getComputedStyle(card).backgroundColor;
      card.style.transition = '';
    }
    if (movedByHand) for (const x of movers()) x.style.transform = '';
    movedByHand = false;
    if (cutBox) {
      cutBox.style.margin = '';
      cutBox.style.padding = '';
    }
  }
  /** Phones: the morph at `p`, moved down `t`, put in place by hand (a drag) */
  function applyMoves(m: Morph, p: number, t: number) {
    const sh = surf(m);
    const f = morphAt(morphGeometry(m), p, t);
    const put = (el: HTMLElement | null, x: Frame) => {
      if (!el) return;
      el.style.translate = '';
      el.style.transform = `translate(${x.tx}px, ${x.ty}px) scale(${x.sx}, ${x.sy})`;
    };
    movedByHand = true;
    put(card, f.card);
    put(cutBox, f.cut);
    put(sh.surface, f.surface);
    put(sh.inner, f.inner);
    put(sh.shade, f.shade);
    sh.shade.style.opacity = f.shade.opacity.toFixed(3);
    put(body(), f.body);
    put(foot(), f.foot);
    put(grab, f.grip);
    put(bandStand, f.band);
    put(scrollCut(), f.scrollCut);
    put(scrollIn(), f.scrollIn);
    put(stick(), f.stick);
    card!.dataset.morphing = '';
  }
  function apply(k: ReturnType<typeof between>) {
    const sh = shade();
    sh.set({ clipPath: k.card.clipPath, translate: k.card.translate });
    sh.layer.style.opacity = k.shade.opacity;
    card!.style.clipPath = k.card.clipPath;
    card!.style.translate = k.card.translate;
    body().style.translate = k.body.translate;
    const f = foot();
    if (f) f.style.translate = k.foot.translate;
    if (grab) grab.style.translate = k.grip.translate;
    card!.dataset.morphing = '';
  }

  let anims: Animation[] = [];
  /** A new task's card opened by a tap on the phone's +: it grows out of it (plus-grow.ts) */
  let plusCard: PlusGrow.PlusCard | null = null;
  // (Gone some other way: the + shows again.)
  $effect(() => () => plusCard?.show());
  /**
   * Still growing out of the + as its place changes (the keyboard): it grows on from where it's
   * drawn to its new place. False when it isn't growing.
   */
  function growOn(el: HTMLElement, duration: number, curve: Curve) {
    if (!plusCard?.growing) return false;
    el.style.maxHeight = `${room().height}px`;
    const top = restTop(el.offsetHeight);
    if (Math.abs(top - parseFloat(el.style.top)) >= 0.5)
      plusCard.regrow(el, () => restAt(top), duration, curve);
    return true;
  }
  /** Its glide to where it rests as its height changes */
  let settle: Playing | null = null;
  /** Beside its task, switching: its glide over from the card before */
  let switchGlide: Playing | null = null;
  function stopAnims(unshadow = true, content = true) {
    rideStop();
    plusCard?.stop();
    morphSettle();
    // What the runtime held under a motion stopped midway (the side panel's cut, its content's
    // fade): back at rest with it, as cancelling a plain animation would leave it.
    if (card) settleMotion(card);
    if (col && content) settleMotion(col);
    if (unshadow) unshade();
    for (const a of anims) a.cancel();
    anims = [];
    settle?.cancel();
    settle = null;
  }
  /** The morph playing now (lib/motion/runtime/morph.ts plans it, the runtime plays it) */
  let morphing: Map<MorphPart, { el: HTMLElement; playing: Playing }> | null = null;
  function morphGeometry(m: Morph): MorphGeometry {
    return {
      scrolled: m.scrolled,
      card: m.C,
      full: m.F,
      radius: RADIUS,
      padTop: PAD.top,
      padBottom: PAD.bottom,
      gripFull: gripFull(m.F.padTop),
      phone,
      moves: phone,
      // Phones: a drag down from full screen minimizes, the strip over the grip gone in its
      // first third.
      ...(phone ? { stripBy: 0.33 } : {}),
    };
  }
  /**
   * One motion of the card or a part of it through the runtime (a glide to its place, a fade, its
   * leaving): from `from` to `to` (each at rest where left out), what it lands on written under it
   */
  function moveCard(
    el: HTMLElement,
    from: Partial<Frame>,
    to: Partial<Frame>,
    duration: number,
    curve: Curve,
    stops?: [number, number][],
    /** When it starts on the timeline (unset: on its first frame) */
    startTime?: number,
  ) {
    const a = { ...REST, ...from };
    const b = { ...REST, ...to };
    return playMotion(
      el,
      {
        key: 'card',
        kind: atRest(b) ? 'enter' : 'pose',
        from: a,
        to: b,
        duration,
        delay: 0,
        curve,
        opacityStops: stops,
      },
      { keep: false, name: 'card-motion', ...(startTime === undefined ? {} : { startTime }) },
    );
  }
  /** Morph's parts back at rest: what the runtime held under them goes (the caller lays them out) */
  function morphSettle() {
    if (!morphing) return;
    for (const { el } of morphing.values()) settleMotion(el);
    morphing = null;
  }
  /**
   * Plays the morph from (`from.p`, `from.t`), where a drag left it, to card (0) or full screen
   * (1). What a drag wrote by hand (`apply`) is taken off first: the runtime has each part from
   * that same frame on.
   */
  function playMorph(
    m: Morph,
    from: { p: number; t: number },
    to: 0 | 1,
    duration: number,
  ): Promise<void> {
    // (Its shadow's stand-in measures the card as it's moved: before the drag's translate goes.)
    const sh = phone ? null : shade();
    const su = phone ? surf(m) : null;
    stopAnims(false);
    const els = new Map<MorphPart, HTMLElement | null>([
      ['card', card],
      ['surface', su?.surface ?? sh!.surface],
      ['inner', su?.inner ?? null],
      ['cut', su ? cutBox : null],
      ['shade', su?.shade ?? sh!.layer],
      ['body', body()],
      ['foot', foot()],
      ['grip', grab],
      ['band', su ? bandStand : null],
      ['scrollCut', su ? scrollCut() : null],
      ['scrollIn', su ? scrollIn() : null],
      ['stick', su ? stick() : null],
    ]);
    for (const el of els.values()) {
      if (!el) continue;
      el.style.translate = '';
      el.style.clipPath = '';
      if (movedByHand) el.style.transform = '';
    }
    movedByHand = false;
    els.get('shade')!.style.opacity = '';
    card!.dataset.morphing = '';
    const plan = planMorph(morphGeometry(m), from, to, duration);
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
    const now = new Map<MorphPart, { el: HTMLElement; playing: Playing }>();
    for (const [k, track] of plan) {
      const el = els.get(k);
      // (Moved by its parts' moves on phones, the card's own box and its cut box aren't what's
      // drawn: its content's place, which is, is checked by its own track, `body`.)
      const endCheck = !(phone && (k === 'card' || k === 'cut'));
      if (el)
        now.set(k, {
          el,
          playing: playMotion(el, track, { keep: false, name: `morph-${k}`, endCheck }),
        });
    }
    morphing = now;
    return now.get('card')!.playing.finished.then(() => undefined);
  }

  /** Card → full screen (or back), from `p` and `t` (a drag's) */
  type Morph = {
    C: Box;
    F: ReturnType<typeof fullLayout>;
    /** Its text's scroll at rest, and how far full screen pulled it back (morph.ts `scrolled`) */
    scrollAt: number;
    scrolled: number;
  };
  let morph: Morph | null = null;
  function beginMorph() {
    stopGlide();
    const el = card!;
    const C =
      el.dataset.state === 'card'
        ? (() => {
            const r = el.getBoundingClientRect();
            const t = parseFloat(el.style.translate.split(' ')[1] ?? '0') || 0;
            return { top: r.top - t, left: r.left, width: r.width, height: r.height };
          })()
        : restBox();
    const text = textScroll();
    const scrollAt = text?.scrollTop ?? 0;
    const F = fullLayout();
    morph = { C, F, scrollAt, scrolled: Math.max(0, scrollAt - (text?.scrollTop ?? 0)) };
    return morph;
  }
  async function toFull(p = 0, t = 0, v = 0) {
    const m = morph ?? beginMorph();
    const run = go('moving');
    const d = ms(Math.round(MOTION.sheet * (1 - p * 0.5) * (Math.abs(v) > 1 ? 0.7 : 1)));
    await playMorph(m, { p, t }, 1, d);
    if (cardState.entry !== run) return;
    stopAnims();
    card!.style.clipPath = '';
    card!.style.translate = '';
    body().style.translate = '';
    const f = foot();
    if (f) f.style.translate = '';
    if (grab) grab.style.translate = `0 ${gripFull(m.F.padTop)}px`;
    delete card!.dataset.morphing;
    morph = null;
    go('full');
  }
  async function toCard(p = 1, t = 0) {
    stopGlide();
    if (!morph) {
      const C = restBox();
      morph = { C, F: fullLayout(), scrollAt: 0, scrolled: 0 };
    }
    const m = morph;
    const run = go('moving');
    await playMorph(m, { p, t }, 0, ms(MOTION.sheet));
    if (cardState.entry !== run) return;
    stopAnims();
    restAt(m.C.top);
    // Back from a pull at its text's end: its text where it was (it came back at the title,
    // z3SpbGtv).
    const text = textScroll();
    if (m.scrolled && text) text.scrollTop = m.scrollAt;
    delete card!.dataset.morphing;
    morph = null;
    go('rest');
  }
  function toggle() {
    // Panel apart: enlarging opens the task in the one apart panel (DetailCard)
    if (!full && !draft && !nextTo && task && shell.wide) {
      shell.expandedId = task.id;
      return;
    }
    if (cardState.state === 'rest') void (panel ? toPanel(true) : toFull());
    else if (cardState.state === 'full') void (panel ? toPanel(false) : toCard());
  }

  /**
   * Desktops: card ↔ side panel. Laid out over both boxes (U), cut to the one it's leaving, the
   * cut going to the other while what it holds fades out, is laid out in the other box (unseen)
   * and fades in.
   */
  async function toPanel(toFull: boolean) {
    const el = card!;
    const c = col!;
    stopAnims();
    const run = go('moving');
    leaving = false;
    let faded: Playing | null = null;
    const now = el.getBoundingClientRect();
    const here: Box = { top: now.top, left: now.left, width: now.width, height: now.height };
    let C: Box;
    let F: Box;
    if (toFull) {
      if (el.dataset.state === 'card' && inBoard) lastTop = parseFloat(el.style.top) || 0;
      C = here;
      F = panelBox();
    } else {
      F = here;
      // Its details, laid out as the panel's, go first; then they're the card's, measured there.
      if (ms(MOTION.panel)) {
        const out = moveCard(c, {}, { opacity: 0 }, ms(MOTION.panel) * 0.25, CURVES.in);
        anims = [...out.animations];
        faded = out;
        await out.finished;
        if (cardState.entry !== run) return;
      }
      leaving = true;
      await tickDom();
      makeRoom(false, remeasure);
      C = restBox();
    }
    const U = {
      top: Math.min(C.top, F.top),
      left: Math.min(C.left, F.left),
      right: Math.max(C.left + C.width, F.left + F.width),
      bottom: Math.max(C.top + C.height, F.top + F.height),
    };
    const at = (B: Box, state: 'card' | 'full') => {
      const s = el.style;
      s.position = 'fixed';
      s.top = `${U.top}px`;
      s.left = `${U.left}px`;
      s.width = `${U.right - U.left}px`;
      s.height = `${U.bottom - U.top}px`;
      s.maxHeight = 'none';
      s.minHeight = '';
      s.translate = '';
      const pad = state === 'full' ? panelPad() : PAD;
      s.paddingTop = `${B.top - U.top + pad.top}px`;
      s.paddingRight = `${U.right - (B.left + B.width) + pad.right}px`;
      s.paddingBottom = `${U.bottom - (B.top + B.height) + pad.bottom}px`;
      s.paddingLeft = `${B.left - U.left + pad.left}px`;
      s.boxShadow = 'none';
      el.dataset.state = state;
      full = state === 'full';
    };
    const cut = (B: Box): Inset => ({
      top: B.top - U.top,
      right: U.right - (B.left + B.width),
      bottom: U.bottom - (B.top + B.height),
      left: B.left - U.left,
      r: RADIUS,
    });
    const [from, to] = toFull ? [C, F] : [F, C];
    at(from, toFull ? 'card' : 'full');
    if (toFull) makeRoom(true);
    const d = ms(MOTION.panel);
    // (Without motion: cut to where it goes at once, the runtime's end state.)
    if (!d) moveCard(el, {}, { clip: cut(to) }, 0, CURVES.inOut);
    let shade: (() => void) | null = null;
    if (d) {
      const box = moveCard(el, { clip: cut(from) }, { clip: cut(to) }, d, CURVES.inOut);
      // Its shadow, which the cut takes away: a layer below, cut the same way.
      const sh = shadowLayer(U, cut(from), cut(to), d);
      shade = sh.remove;
      // What it holds: out over the first quarter (back to the card: out already), in again over
      // the last half, at its new width.
      const out = faded ?? moveCard(c, {}, { opacity: 0 }, d * 0.25, CURVES.in);
      anims = [...box.animations, ...sh.anims, ...out.animations];
      if (!faded) await out.finished;
      if (cardState.entry !== run) return shade();
      at(to, toFull ? 'full' : 'card');
      // Laid out as the other box's, its content may be a new element (the side panel's): fade in
      // the one that's there, not the one that went (it faded in unseen, and the motion's end
      // waited on a node no longer on the page).
      await tickDom();
      if (cardState.entry !== run) return shade();
      const back = playMotion(
        col ?? c,
        {
          key: 'panel-in',
          kind: 'enter',
          from: { ...REST, opacity: 0 },
          to: REST,
          duration: d * 0.45,
          delay: d * 0.3,
          curve: CURVES.out,
        },
        { keep: false, name: 'panel-content' },
      );
      anims.push(...back.animations);
      // Laid out as it ends once its cut has: the content's fade goes on by itself (waiting for it
      // too made the layout wait on a column the panel's layout may have replaced meanwhile).
      await box.finished;
      if (cardState.entry !== run) return shade();
    }
    // (The content's fade-in, if still going, isn't stopped with the rest.)
    anims = anims.filter((a) => (a.effect as KeyframeEffect | null)?.target === el);
    stopAnims(true, false);
    shade?.();
    settleMotion(el);
    el.style.clipPath = '';
    if (toFull) {
      fullLayout();
      go('full');
    } else {
      restAt(C.top);
      go('rest');
    }
    leaving = false;
  }

  // Opening: laid out hidden, lined up with its row, then in (once it's in its place: the portal
  // puts it there in an effect).
  let started = false;
  $effect(() => {
    const el = card;
    if (!el || !col || started) return;
    started = true;
    untrack(() => void openAt(el));
  });
  async function openAt(el: HTMLElement) {
    // Its title field comes a frame or two later the first time (the editor loads): lined up
    // with the row by it.
    for (let i = 0; i < 30 && !el.querySelector('[data-detail-title]'); i++)
      await new Promise((r) => requestAnimationFrame(r));
    // A new task's on a phone: the + it was added with, if any, to grow out of (taken either way,
    // so a stale tap never reaches a card opened later). Its motion loads after the start: wanted
    // before then, it's waited for a moment, the card still hidden (offline it may never come).
    // (Reduced motion: no grow, so nothing waited for.)
    const taken = draft ? takePlusTap() : null;
    const tapped = taken && phone && !nextTo && !inBoard && ms(1) ? taken : null;
    const grows = tapped
      ? (plusGrowPart.current ??
        (await Promise.race([
          plusGrowPart.load().catch(() => null),
          new Promise<null>((r) => setTimeout(() => r(null), PLUS_WAIT_MS)),
        ])))
      : null;
    if (!open || !card) return;
    // Hidden as it's made (the markup), until here: shown now, before the first read below, so
    // showing it restyles the card together with its first look (`visibility` inherits: shown
    // after reads, the card was restyled all over again, y8zXnYox). No frame is drawn before it
    // rests below.
    el.style.visibility = '';
    const f = nextTo ? windowFrame() : boxes.frame;
    frame = { top: f.top, bottom: f.bottom, left: f.left, right: f.right };
    frameInner = innerHeight;
    keyboardTo(keyboard(), false);
    if (nextTo) besideTask();
    else measureX(rowX0);
    restAt(frame.top + EDGE);
    // A new task's: its title takes the focus now, the keyboard is coming. It opens on it, where
    // it will stay, without sliding there. (Once laid out as a card: before,
    // it can make a phone's page wider for a moment, and the keyboard's place is per width.)
    const onKeyboard =
      !!draft && phone && !nextTo && !inBoard && (expectKeyboard() || keyboard() !== null);
    // (Asked again only for a new task's: after the writes above, the read restyles the card,
    // ~50 elements in the tap, y8zXnYox.)
    if (draft) keyboardTo(keyboard(), false);
    // Its title at its row's height (across, it sits where the morph's card has it). Beside its
    // task: its top at the task's.
    const rowTitle = rowTitle0;
    const ownField = el.querySelector('[data-detail-title]');
    const own = ownField?.getBoundingClientRect();
    const cardTop = el.getBoundingClientRect().top;
    // (By their first lines' letters: the row's title is inline text, whose box isn't its line's,
    // gg76UKbN. A new task's mark is a line of its own.)
    if (!nextTo)
      aligned =
        rowLine0 && ownField
          ? // (Its letters' tops on its row's, as it rests: title-rest.spec. By the lines' middles
            // the card's bigger letters stood 1.8 px higher on desktops, 18 px over 14, eZLsZ4zG.
            // The ride meets their baselines, `textLine`'s `mid`.)
            rowLine0.mid -
            rowLine0.cap -
            (textLine(ownField).mid - capHeight(getComputedStyle(ownField)) - cardTop)
          : rowTitle && own
            ? rowTitle.top - (own.top - cardTop)
            : frame.top + EDGE;
    else if (!row0 && !peekAt) aligned = frame.top + EDGE;
    // A floating new task's in the middle of the room (the Inbox's quick add); a phone's task with
    // no row to line up with too (XYNG44if: where the open task is or dead center).
    const centred = !nextTo && !rowLine0 && (draft ? draft.centered : phone && !peekAt && !row0);
    if (centred) {
      const r = room();
      aligned = Math.round(r.top + Math.max(0, r.height - el.offsetHeight) / 2);
    }
    // Opened from another card: where that one is (its row isn't followed: rowAt).
    if (takenOver !== null) {
      aligned = takenOver;
      rowAt = null;
    }
    const top = restTop(el.offsetHeight);
    restAt(top);
    go('rest');
    // (The list laid out anew meanwhile, its title coming: over its row where it is now.)
    followRow();
    // Desktops: another task opened while one was in the side panel opens there.
    if (panel && handoff) {
      handoff = false;
      fullLayout();
      go('full');
      if (ms(1)) moveCard(el, { opacity: 0 }, {}, ms(MOTION.fade), CURVES.out);
      return;
    }
    const rise = Math.round(aligned - top);
    const field = el.querySelector<HTMLElement>('[data-detail-title]');
    const click = peekAt ? null : clickFor(id);
    // Desktops: the caret where its row's title was clicked; clicked beside it, at its end (as the
    // app's own cards do). Phones open without it, no keyboard, as the morph does.
    // (A peek takes no focus: the text it was shown from keeps it.)
    if (field && !phone && !peekAt && (click?.at != null || click?.mouse)) caretIn(field, click.at);
    // A new task's: straight to its title (its own focus came while the card was still hidden,
    // which a field can't take), the caret after what was kept of it.
    if (field && draft) caretIn(field, null);
    // Beside its task, another one's closing as this opens: it glides over from there, what it
    // shows coming in as that one's goes.
    const from =
      nextTo && !peekAt && switching && performance.now() - switching.at < 500 ? switching : null;
    if (from) switching = null;
    from?.landed(ms(1) ? el.getBoundingClientRect() : null);
    // (Shift+Enter's next card: there at once, where the one before was written.)
    if (!ms(1) || draft?.instant?.('open')) return;
    if (nextTo) {
      const to = el.getBoundingClientRect();
      if (from)
        switchGlide = moveCard(
          el,
          { tx: from.from.left - to.left, ty: from.from.top - to.top, opacity: 0 },
          {},
          ms(SWITCH_MS),
          CURVES.inOut,
          // Switching: it comes in whole, its surface with what it holds, over the other one
          // (which stays under it till it's covered, then goes: close()), the two gliding as one.
          // Its surface shown at once with its content held back for a third of the way was an
          // empty pane of glass at its full height, a tall one jumping out of a short one
          // (ROugfOgq). Opaque by SWITCH_IN of the time (the stop is on the glide's own curve).
          [[CURVES.inOut.y(SWITCH_IN), 1]],
        );
      else moveCard(col!, { opacity: 0 }, {}, ms(MOTION.pop), CURVES.out);
      if (!from)
        moveCard(
          el,
          side === 'below' ? { opacity: 0, ty: -8 } : { opacity: 0, tx: side === 'right' ? -8 : 8 },
          {},
          ms(200),
          CURVES.out,
        );
      return;
    }
    // Out of the + tapped, where it rests (on the keyboard too; reduced motion returned above).
    if (grows && tapped) {
      keepParts(el);
      plusCard = grows.plusCard(tapped, { cardR: RADIUS, surface: surfaceOf, ms });
      return plusCard.open(el);
    }
    // Floating: it unfolds where it floats, on the keyboard too (PlaceCard's did).
    if (floats) return unfold(el);
    // (Its tap stale: a phone too busy to open it sooner, new-late.spec.)
    if (onKeyboard) {
      keepParts(el);
      moveCard(el, { opacity: 0 }, {}, ms(MOTION.fade), CURVES.out);
      return;
    }
    const rowTitleEl = row0?.querySelector<HTMLElement>('[data-testid=task-title]');
    // One piece (azenI0jP): from its row's strip, its title on it.
    if (field && rowTitleEl && rowLine0 && rowBox0)
      return rideOpen(
        el,
        field,
        { ...textLine(rowTitleEl), ...rowLine0 },
        rowBox0,
        rowParts0,
        rowTitleEl,
      );
    // A new task's: grown from the line where its row will be (NewTaskCard's mark), between the
    // rows there, as a row's strip would.
    if (field && draft && rowTitle0) {
      const F = textLine(field);
      const mid = rowTitle0.top + rowTitle0.height / 2;
      const R = el.getBoundingClientRect();
      // (Its title's baseline as far below the mark's middle as below its line's in the card)
      return rideOpen(
        el,
        field,
        { left: F.left, mid: mid + F.base, fs: F.fs, h: F.lh },
        new DOMRect(R.left, mid, R.width, 0),
      );
    }
    // A floating new task's (no place in view to grow from): uncovered from its top down as it
    // fades in, as it was before it floated in this card (PlaceCard's unfold: 360 ms, eased out,
    // whole by 60 %), its shadow on a layer of its own under it, the same way (a clip cuts the
    // card's own).
    if (draft && !rowTitle0) return unfold(el);
    moveCard(el, { opacity: 0, ty: rise }, {}, ms(rise ? 300 : 200), CURVES.out, [[0.5, 1]]);
    for (const part of el.querySelectorAll<HTMLElement>('[data-follows-title], [data-detail-foot]'))
      moveCard(part, { ty: -10 }, {}, ms(MOTION.sheet), CURVES.out);
  }

  /**
   * One piece (azenI0jP: "always glide, but while not
   * overlapping"): the card is its row's strip at first, exactly over the row, its title over the
   * row's, and rises with its title on it, growing to its size as it goes; closing, it goes down
   * into its row as one, shrinking back to the row's strip, and is gone the frame its row shows
   * (the same place, the same title: no frame without it). Its opaque surface covers whatever its
   * title crosses, so the title is never drawn over other text (`e2e-motion/title-path.spec.ts`).
   *
   * Planned by lib/motion/runtime/ride.ts (where each part starts and lands, unit-tested) and
   * played by the motion runtime (transforms and px clips the compositor plays together): the
   * card's, its title's (moved across, scaled and cut to the row's lines where the row's sits
   * elsewhere, is another size or shows fewer lines), and those of a surface of its colour under
   * it, under a drop-shadow: the clip cuts the card's own shadow, and without one its edge
   * crossing the rows read as their text cut into its.
   */
  /** A row's corners, px (the card's are RADIUS) */
  const ROW_RADIUS = 8;
  /** A row title's row (its own line in the list, without its subtasks) */
  function rowBox(title: Element) {
    return (title.closest('[data-testid=task]') ?? title).getBoundingClientRect();
  }

  /**
   * Its title (`field`, its first line `F`) at its row's (`to`): moved across and scaled from its
   * top left so its first line is where `to`'s is, at `to`'s size (up and down, the card carries
   * it), and cut to as many lines as the row shows (a row's two: the card's more hung over the
   * rows below).
   */
  function titleShift(field: HTMLElement, to: Line) {
    const F = textLine(field);
    const k = to.fs / F.fs;
    const r = field.getBoundingClientRect();
    const tx = to.left - r.left - k * (F.left - r.left);
    const ty = F.mid - r.top - k * (F.mid - r.top);
    const cut = Math.max(0, r.bottom - (F.mid - F.lh / 2 - F.base + to.h / k));
    return { tx, ty, k, cut };
  }
  /**
   * How wide `text` is in `cs`'s font (unwrapped): its letter spacing, features and optical size
   * too, which the \`font\` shorthand alone resets or leaves to where it's measured
   */
  function textWidth(text: string, cs: CSSStyleDeclaration) {
    const fvs = cs.fontVariationSettings;
    const face = `font:${fontOf(cs)};letter-spacing:${cs.letterSpacing};font-feature-settings:${cs.fontFeatureSettings};font-variation-settings:${fvs};font-optical-sizing:${cs.fontOpticalSizing};font-kerning:${cs.fontKerning}`;
    const key = `${face}|${text}`;
    const known = measured[key];
    if (known !== undefined) return known;
    const span = document.createElement('span');
    span.style.cssText = `position:absolute;top:0;left:0;white-space:pre;${face}`;
    span.textContent = text;
    return remember(
      key,
      measure(span, (n) => n.getBoundingClientRect().width),
    );
  }
  /**
   * How far above its baseline `text`'s letters' middle is in `cs`'s font (its ink's centre, as
   * drawn), per px of its size: the middle its title's twins follow (ride.ts `eye`, `twinPoint`). Drawn once
   * on a small canvas (its weight and spacing; not its features or optical size, which hardly
   * move it), on the open or close tap, never on a frame.
   */
  function inkMid(text: string, cs: CSSStyleDeclaration) {
    const key = `ink|${fontOf(cs)}|${cs.letterSpacing}|${text}`;
    const known = measured[key];
    if (known !== undefined) return known;
    const fs = parseFloat(cs.fontSize) || 16;
    const pad = Math.ceil(fs);
    // (No OffscreenCanvas (older Safari): scaled from its baseline, as before)
    if (typeof OffscreenCanvas === 'undefined') return 0;
    const g0 = new OffscreenCanvas(1, 1).getContext('2d');
    if (!g0) return 0;
    const setFont = (g: OffscreenCanvasRenderingContext2D) => {
      g.font = fontOf(cs);
      if (cs.letterSpacing !== 'normal') g.letterSpacing = cs.letterSpacing;
    };
    setFont(g0);
    const w = Math.min(2048, Math.ceil(g0.measureText(text).width) + 2);
    const h = 3 * pad;
    const g = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
    if (!g || w < 3) return 0;
    setFont(g);
    g.fillText(text, 1, 2 * pad);
    const px = g.getImageData(0, 0, w, h).data;
    let m = 0;
    let sy = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0, i = y * w * 4 + 3; x < w; x++, i += 4) {
        const a = px[i]!;
        m += a;
        sy += a * y;
      }
    // (Its pixels' middles: row y spans y to y + 1)
    return remember(key, m ? (2 * pad - (sy / m + 0.5)) / fs : 0);
  }
  /**
   * A line `l` with its baseline where text at rest is drawn: on the device pixel row nearest it
   * (letters at rest stand on whole device px; a moving or scaled title is drawn where it is, to a
   * part of a pixel). The ride starts and lands its title there, so its twins, drawn as at rest,
   * and the scaled title meet on the same row at 1.25x and 1.5x (card-title-jump).
   */
  const onPixel = <T extends Line>(l: T): T => ({ ...l, mid: devicePx(l.mid) });
  /**
   * How far below the top of its letters' box (`cs`'s font at `fs` px) their baseline is: its
   * ascent, rounded as the browser lays it out
   */
  function ascentAt(cs: CSSStyleDeclaration, fs: number) {
    const font = `${cs.fontStyle} ${cs.fontWeight} ${fs}px ${cs.fontFamily}`;
    const key = `ascent|${font}`;
    const known = measured[key];
    if (known !== undefined) return known;
    const box = document.createElement('div');
    box.style.cssText = `position:absolute;top:0;left:0;white-space:nowrap;font:${font};line-height:normal`;
    const text = box.appendChild(document.createElement('span'));
    text.textContent = 'x';
    // (Its top is the baseline, as in `baselineOffset`)
    const mark = box.appendChild(document.createElement('span'));
    mark.style.cssText = 'display:inline-block;height:0;vertical-align:baseline';
    return remember(
      key,
      measure(box, () => mark.getBoundingClientRect().top - text.getBoundingClientRect().top),
    );
  }
  /**
   * The row's title's line `l` (its landing place, `rowTitle` as drawn now) at the size and on the
   * baseline its letters are drawn at, where that isn't what its style says. A twin can't be
   * drawn as such a row (`rowTwin` measures it in its style), so the card's scaled title draws
   * that end, and scaled by the style's sizes it rested 6 % wider and taller than the row's
   * title and 2 px off it, and stepped to it the frame the row showed (Brave on Linux at 1.25x
   * with the font lab's Inter 4.1, card-title-jump). Its size is the one its text is as wide at
   * as drawn (measured, so whole-pixel advances round alike: at 1x a width alone has letters 8 %
   * shorter). `l` itself where it's drawn as its style says (half a percent), or on more lines.
   */
  function drawnLine<T extends Line>(l: T, rowTitle: HTMLElement | null | undefined): T {
    if (!rowTitle?.isConnected || !l.width || rowTitle.getClientRects().length !== 1)
      return onPixel(l);
    const text = (rowTitle.textContent ?? '').trim();
    const cs = getComputedStyle(rowTitle);
    // (Plain text on its line only: a clamped title is a box with an ellipsis, a link's chip
    // has its own padding and look, neither as wide as its text)
    if (!text || cs.display !== 'inline' || rowTitle.childElementCount) return onPixel(l);
    const own = parseFloat(cs.fontSize) || 16;
    const s0 = drawnScale(rowTitle);
    const drawn = rowTitle.getBoundingClientRect().width / s0;
    // (Its style's letters, at `f` px)
    const at = (f: number) =>
      ({
        fontStyle: cs.fontStyle,
        fontWeight: cs.fontWeight,
        fontSize: `${f}px`,
        fontFamily: cs.fontFamily,
        letterSpacing: cs.letterSpacing,
        fontFeatureSettings: cs.fontFeatureSettings,
        fontVariationSettings: cs.fontVariationSettings,
        fontOpticalSizing: cs.fontOpticalSizing,
        fontKerning: cs.fontKerning,
      }) as CSSStyleDeclaration;
    const wide = (f: number) => textWidth(text, at(f));
    const w0 = wide(own);
    if (Math.abs(w0 / drawn - 1) <= 0.005) return onPixel(l);
    // The sizes it's as wide at (a stretch where its advances round to the same pixels): their middle
    const edge = (lower: boolean) => {
      const guess = (own * drawn) / w0;
      let [u, v] = [guess * 0.97, guess * 1.03];
      for (let i = 0; i < 9; i++) {
        const m = (u + v) / 2;
        const w = wide(m);
        if (lower ? w < drawn - 0.01 : w <= drawn + 0.01) u = m;
        else v = m;
      }
      return (u + v) / 2;
    };
    const fs0 = (edge(true) + edge(false)) / 2;
    if (Math.abs(fs0 / own - 1) > 0.15 || Math.abs(wide(fs0) / drawn - 1) > 0.01) return onPixel(l);
    // Its baseline: the top of its first letter's box as drawn, its ascent at that size below
    const walk = document.createTreeWalker(rowTitle, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) =>
        n.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
    });
    const first = walk.nextNode() as Text | null;
    const i = first?.textContent?.search(/\S/) ?? -1;
    const range = document.createRange();
    if (first && i >= 0) {
      range.setStart(first, i);
      range.setEnd(first, i + 1);
    }
    const box = first && i >= 0 ? range.getClientRects()[0] : undefined;
    const now = textLine(rowTitle, s0);
    // (Its landing place from where it's drawn now: the list behind may step, `rowLanding`)
    const k = l.fs / now.fs;
    const fs = fs0 * s0 * k;
    if (!box) return onPixel({ ...l, fs });
    const base = box.top + ascentAt(cs, fs0) * s0;
    return onPixel({ ...l, fs, mid: l.mid + (base - now.mid) * k });
  }
  /**
   * The scale across that lays the card's title (`field`, at rest) on its row's title as drawn
   * (`rowTitle`, landing on `l`, its line by its style): its row's first line of text as wide as
   * the same text in the card (ride.ts `RideGeometry.across`). Letters placed on whole device px
   * (Linux without subpixel positioning) round their advances per size: scaled by the sizes'
   * ratio, the card's title landed 0.4 % narrower than its row's in Brave on Linux at 1.25x and
   * stepped out to it as the row showed (card-title-jump), up to 2.6 % in Chrome's headless shell.
   * Measured in the open or close tap, never on a frame. None where the row's title isn't plain
   * text (a link's chip), its text isn't the card's, or the card wraps it sooner.
   */
  function rowAcross(
    field: HTMLElement,
    rowTitle: HTMLElement | null | undefined,
    l: Line,
    /** The sizes' ratio the ride scales by otherwise (`drawnLine`'s where it measured one) */
    fs: number,
  ) {
    if (!rowTitle?.isConnected || rowTitle.childElementCount) return undefined;
    const walk = document.createTreeWalker(rowTitle, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) =>
        n.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
    });
    const node = walk.nextNode() as Text | null;
    if (!node || walk.nextNode()) return undefined;
    const start = node.data.search(/\S/);
    const range = document.createRange();
    range.setStart(node, start);
    // Its first line: as far as one line holds (a row may show two)
    const oneLine = (end: number) => {
      range.setEnd(node, end);
      return range.getClientRects().length <= 1;
    };
    let [u, v] = [start + 1, node.data.trimEnd().length];
    if (!oneLine(v)) {
      while (v - u > 1) {
        const m = (u + v) >> 1;
        if (oneLine(m)) u = m;
        else v = m;
      }
      v = u;
    }
    const text = node.data.slice(start, v).trimEnd();
    if (!text) return undefined;
    range.setEnd(node, start + text.length);
    const s0 = drawnScale(rowTitle);
    // (As wide as drawn now, at its size where it lands: the list behind may step, `rowLanding`)
    const drawn = (range.getBoundingClientRect().width * l.fs) / textLine(rowTitle, s0).fs;
    const own =
      field instanceof HTMLTextAreaElement
        ? field.value
        : field.childElementCount
          ? ''
          : (field.textContent ?? '');
    if (!own.trimStart().startsWith(text)) return undefined;
    const cs = getComputedStyle(field);
    const wide = textWidth(text, cs);
    const room =
      field.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    if (!(wide > 0) || wide > room + 0.5) return undefined;
    const k = drawn / wide;
    // (Its sizes' ratio, give or take the few per cent rounding makes; more is another text. Within
    // a thousandth, a fifth of a device px off on a long title, the sizes' ratio: a layer scaled
    // alike both ways is drawn as before, its raster's places too, as wherever letters stand on
    // parts of a pixel, phones' and most desktops')
    const off = Math.abs(k / fs - 1);
    return off > 0.001 && off <= 0.04 ? k : undefined;
  }
  /** The card's title's `inkMid` (its first line of text: the twins' rides have one) */
  const titleInk = (field: HTMLElement) =>
    field instanceof HTMLTextAreaElement
      ? inkMid(
          field.value
            .split('\n')
            .map((l) => l.trim())
            .find(Boolean) ?? '',
          getComputedStyle(field),
        )
      : undefined;
  /** The card's checkbox, beside its title (not a subtask's, below it) */
  function cardCheck(el: HTMLElement, field: HTMLElement) {
    const c = checkIn(el);
    return c && c.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING ? c : null;
  }

  /**
   * Its row's details (dates, tags, the icons: `meta`) drawn on the card where they show in the
   * row (`to`, viewport px, drawn `s` times their size), with the card moved down `dy` and its
   * title shifted `at` (`titleShift` to the row's): they fade out as the card rises from its row
   * and in as it goes back down (oXynJnwB), rather than vanish the frame the card covers the row
   * and pop up the frame it's gone. A copy in the card, moved and scaled with its title (the
   * title's tracks played on it too), so it stays where the row has it after the title's last
   * word: the title never crosses its text.
   */
  function metaCopy(
    el: HTMLElement,
    field: HTMLElement,
    meta: HTMLElement | null,
    to: DOMRect,
    s: number,
    dy: number,
    at: ReturnType<typeof titleShift>,
  ) {
    if (!meta || !meta.offsetWidth) return null;
    const R = el.getBoundingClientRect();
    const F = field.getBoundingClientRect();
    const cs = getComputedStyle(meta);
    const carrier = document.createElement('div');
    carrier.dataset.rideMeta = '';
    carrier.setAttribute('aria-hidden', 'true');
    carrier.inert = true;
    carrier.style.cssText = `position:absolute;pointer-events:none;z-index:1;transform-origin:0 0;left:${(F.left - R.left - el.clientLeft).toFixed(2)}px;top:${(F.top - R.top - el.clientTop).toFixed(2)}px;width:${F.width}px;height:${F.height}px`;
    const copy = meta.cloneNode(true) as HTMLElement;
    copy.removeAttribute('data-testid');
    const x = (to.left - (F.left + at.tx)) / at.k;
    const y = (to.top - (F.top + dy + at.ty)) / at.k;
    copy.style.cssText = `position:absolute;margin:0;transform-origin:0 0;left:${x.toFixed(2)}px;top:${y.toFixed(2)}px;width:${meta.offsetWidth}px;height:${meta.offsetHeight}px;scale:${(s / at.k).toFixed(4)}`;
    for (const prop of ['display', 'color', 'font-size', 'line-height', 'font-weight', 'gap'])
      copy.style.setProperty(prop, cs.getPropertyValue(prop));
    carrier.append(copy);
    el.append(carrier);
    return carrier;
  }
  /** What a title's letters are drawn with: a twin of it takes these on, wherever it is */
  const TEXT_LOOK = [
    'font-family',
    'font-size',
    'font-weight',
    'font-style',
    'font-stretch',
    'font-variant',
    'font-feature-settings',
    'font-variation-settings',
    'font-optical-sizing',
    'font-kerning',
    'font-synthesis',
    'letter-spacing',
    'word-spacing',
    'text-rendering',
    '-webkit-font-smoothing',
    'text-transform',
    'text-decoration-line',
    'text-decoration-color',
    'text-decoration-style',
    'text-decoration-thickness',
    'color',
    '-webkit-text-fill-color',
  ];
  /**
   * A twin of its row's title (`title`) over the card, where that one is drawn as the ride starts
   * (open) or ends (close) on its row: its first line on `to` (the row's title's line, at its
   * size there). What the ride's slow stretch at that end shows in place of the card's scaled title
   * (ride.ts `handover`, card-title-raster). One line only: a row's title on two lines flows on
   * with its details, which a copy of it alone doesn't (null then: the card's own title rides
   * alone). Made, not put in yet: the ride puts it in once it has measured all it measures, so it
   * lays nothing out again.
   */
  function rowTwin(el: HTMLElement, title: HTMLElement | null | undefined, to: Line) {
    if (!title?.isConnected || title.childElementCount > 8) return null;
    const cs = getComputedStyle(title);
    const fs = parseFloat(cs.fontSize) || 16;
    const lh = parseFloat(cs.lineHeight) || fs * 1.25;
    const s0 = drawnScale(title);
    const box = title.getBoundingClientRect();
    if (box.height / s0 > lh * 1.5) return null;
    // (Nor a title cut short on its line, with an ellipsis: the copy would run on past it.)
    const text = (title.textContent ?? '').trim();
    if (!text || textWidth(text, cs) > box.width / s0 + 1) return null;
    const k = to.fs / fs;
    const twin = document.createElement('span');
    twin.dataset.rideTitle = '';
    // (The motion probe's: the title over its own twin isn't text over text)
    twin.dataset.probeIgnore = '';
    twin.setAttribute('aria-hidden', 'true');
    twin.inert = true;
    for (const n of title.childNodes) twin.append(n.cloneNode(true));
    for (const n of twin.querySelectorAll('[data-testid], [id]')) {
      n.removeAttribute('data-testid');
      n.removeAttribute('id');
    }
    // (Its line's top from its baseline as textLine has it; unrounded, so its letters land on the
    // row's sub-pixel places.)
    const left = to.left;
    const top = to.mid - (lh / 2 + baselineOffset(cs, lh)) * k;
    twin.style.cssText = `position:absolute;margin:0;padding:0;border:0;display:block;white-space:pre;pointer-events:none;transform-origin:0 0;left:${left}px;top:${top}px;line-height:${lh}px`;
    for (const prop of TEXT_LOOK) twin.style.setProperty(prop, cs.getPropertyValue(prop));
    // (Its letters' fill as their colour, unless set apart: read, it's the title's colour, which
    // its links inherit and are drawn in, white in the dark, not their own, 1dO0UXcw)
    if (cs.webkitTextFillColor === cs.color)
      twin.style.setProperty('-webkit-text-fill-color', 'currentcolor');
    if (Math.abs(k - 1) > 1e-4) twin.style.scale = String(k);
    return stillOver(el, twin);
  }
  /**
   * A twin (`twin`, placed on the screen) in a layer of its own right over the card (`el`), which
   * the ride shows or not and moves by a translate alone, on the title's line (ride.ts
   * `handover`): drawn as the title at rest is, from a raster on the same places, nothing
   * animated above it. In the card, carried by its move, a twin's letters' line went a device
   * pixel off where it falls on half of one (1.5x, a phone) as the card moved a hundredth of a
   * pixel (card-title-flash).
   */
  function stillOver(el: HTMLElement, twin: HTMLElement): Twin {
    const carrier = document.createElement('div');
    carrier.dataset.rideTwins = '';
    carrier.dataset.probeIgnore = '';
    carrier.setAttribute('aria-hidden', 'true');
    carrier.inert = true;
    carrier.style.cssText = `position:fixed;left:0;top:0;width:0;height:0;margin:0;padding:0;border:0;overflow:visible;pointer-events:none;z-index:${getComputedStyle(el).zIndex}`;
    carrier.append(twin);
    return { el: carrier, host: el };
  }
  /**
   * A twin of the card's title (`field`, its text in a plain box laid out as the field lays it
   * out) over it in the card: what the ride's last frames opening, or first closing, show in place
   * of the field while its scale animates (ride.ts `handover`, card-title-raster). None when the
   * field doesn't show all its text (scrolled in the card, or in itself).
   */
  function cardTwin(el: HTMLElement, field: HTMLElement) {
    if (!(field instanceof HTMLTextAreaElement) || !field.value.trim() || field.scrollTop)
      return null;
    const r = field.getBoundingClientRect();
    for (let at = field.parentElement; at && at !== el; at = at.parentElement) {
      if (at.scrollHeight <= at.clientHeight + 1 && at.scrollWidth <= at.clientWidth + 1) continue;
      const v = at.getBoundingClientRect();
      if (r.top < v.top - 0.5 || r.bottom > v.bottom + 0.5) return null;
    }
    const cs = getComputedStyle(field);
    // (One line only: a twin isn't cut, and the ride cuts the card's title to the row's lines)
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.25;
    if (
      field.scrollHeight >
      lh * 1.5 + (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)
    )
      return null;
    const twin = document.createElement('div');
    twin.textContent = field.value;
    twin.dataset.rideTitle = '';
    twin.dataset.probeIgnore = '';
    twin.setAttribute('aria-hidden', 'true');
    twin.inert = true;
    // (Where a phone keeps the field's own layer (`keep`), it's drawn from that layer's corner on
    // the nearest device pixel: so is its twin.)
    const [left, top] = phone ? [devicePx(r.left), devicePx(r.top)] : [r.left, r.top];
    twin.style.cssText = `position:absolute;margin:0;pointer-events:none;overflow:hidden;box-sizing:border-box;border-style:solid;border-color:transparent;white-space:pre-wrap;left:${left}px;top:${top}px;width:${r.width}px;height:${r.height}px`;
    for (const prop of [...TEXT_LOOK, ...FIELD_BOX])
      twin.style.setProperty(prop, cs.getPropertyValue(prop));
    if (cs.overflowWrap === 'normal') twin.style.overflowWrap = 'break-word';
    return stillOver(el, twin);
  }
  /**
   * Where its row's title (`rowTitle`, drawn `scale` times its size where it lands)
   * breaks its lines: how wide they run on the screen, how many it shows (its clamp, else all), how
   * it breaks a word. Only where the card's title (`field`) or the row's takes more than a line:
   * scaled to the row's size, the card's keeps its own breaks, at its own width (a fifth narrower
   * on a desktop), and widened to the row's the frame the row showed (fIfRS3I6).
   */
  function rowWrap(field: HTMLElement, rowTitle: HTMLElement | null | undefined, scale: number) {
    if (!(field instanceof HTMLTextAreaElement) || !field.value.trim() || !rowTitle?.isConnected)
      return null;
    const fs = getComputedStyle(field);
    const flh = parseFloat(fs.lineHeight) || parseFloat(fs.fontSize) * 1.25;
    const fpad = (parseFloat(fs.paddingTop) || 0) + (parseFloat(fs.paddingBottom) || 0);
    const rs = getComputedStyle(rowTitle);
    const rlh = parseFloat(rs.lineHeight) || parseFloat(rs.fontSize) * 1.25;
    if (
      field.scrollHeight <= flh * 1.5 + fpad &&
      rowTitle.getBoundingClientRect().height / drawnScale(rowTitle) <= rlh * 1.5
    )
      return null;
    // (Its lines' box: the title itself where it's clamped, else the block it's inline in)
    let block: HTMLElement = rowTitle;
    while (block.parentElement && getComputedStyle(block).display === 'inline')
      block = block.parentElement;
    const bs = block === rowTitle ? rs : getComputedStyle(block);
    const inner =
      block.clientWidth - (parseFloat(bs.paddingLeft) || 0) - (parseFloat(bs.paddingRight) || 0);
    const lines = parseInt(rs.getPropertyValue('-webkit-line-clamp'));
    // Its letters as wide in the card's type as in the row's: not by the sizes' ratio (the row's
    // optical size and rounding: by that a desktop's copy put 7 more letters on its first line)
    const text = (rowTitle.textContent ?? '').trim() || field.value.trim();
    const [own, row] = [textWidth(text, fs), textWidth(text, rs)];
    if (!(own > 0 && row > 0 && inner > 0)) return null;
    return {
      /** The copy's lines' width, in the card's type (`wrapTwin`) */
      width: (inner * own) / row,
      /** The scale across that lays the card's text on the row's as drawn where it lands */
      across: (row * scale) / own,
      lines: lines > 0 ? lines : null,
      overflowWrap: rs.overflowWrap,
      wordBreak: rs.wordBreak,
    };
  }
  /**
   * A copy of the card's title (`field`) laid out as its row lays its lines out
   * (`wrap`, `rowWrap`): right over the field in the card, as tall, its lines as long as the row's
   * hold as much of it. It rides as the title does and the two cross-fade
   * (ride.ts `RideGeometry.wrap`), so the card lands with the row's lines. Made, not put in yet
   * (put in right before its ride plays, which draws it from its first frame: no opacity of its
   * own, the ride's end leaves it as it lands).
   */
  function wrapTwin(field: HTMLTextAreaElement, wrap: NonNullable<ReturnType<typeof rowWrap>>) {
    const cs = getComputedStyle(field);
    const px = (p: string) => parseFloat(cs.getPropertyValue(p)) || 0;
    const sides =
      px('padding-left') + px('padding-right') + px('border-left-width') + px('border-right-width');
    const twin = document.createElement('div');
    twin.textContent = field.value;
    twin.dataset.rideWrap = '';
    twin.dataset.probeIgnore = '';
    twin.setAttribute('aria-hidden', 'true');
    twin.inert = true;
    twin.style.cssText = `position:absolute;margin:0;pointer-events:none;overflow:hidden;box-sizing:border-box;border-style:solid;border-color:transparent;white-space:pre-wrap;transform-origin:0 0;left:${field.offsetLeft}px;top:${field.offsetTop}px;width:${wrap.width + sides}px;height:${field.offsetHeight}px`;
    for (const prop of [...TEXT_LOOK, ...FIELD_BOX])
      twin.style.setProperty(prop, cs.getPropertyValue(prop));
    twin.style.overflowWrap = wrap.overflowWrap;
    twin.style.wordBreak = wrap.wordBreak;
    if (wrap.lines) {
      twin.style.display = '-webkit-box';
      twin.style.setProperty('-webkit-box-orient', 'vertical');
      twin.style.setProperty('-webkit-line-clamp', String(wrap.lines));
    }
    return twin;
  }
  /**
   * A title of more than a line (fIfRS3I6): the scale across that lays its lines on the row's
   * (`rowWrap`), as `rowAcross` has it for a first line (its bounds: a few per cent off the sizes'
   * ratio `fs`, more is another text)
   */
  function wrapAcross(wrap: ReturnType<typeof rowWrap>, fs: number) {
    const off = wrap ? Math.abs(wrap.across / fs - 1) : 0;
    return wrap && off > 0.001 && off <= 0.04 ? wrap.across : undefined;
  }
  /** How a field lays its text out in its box, beside its letters (`TEXT_LOOK`) */
  const FIELD_BOX = [
    'line-height',
    'padding-top',
    'padding-right',
    'padding-bottom',
    'padding-left',
    'border-top-width',
    'border-right-width',
    'border-bottom-width',
    'border-left-width',
    'text-align',
    'text-indent',
    'overflow-wrap',
    'word-break',
    'line-break',
    'hyphens',
    'tab-size',
    'direction',
  ];
  /**
   * What the card holds beside its title line: every branch off the way from its title (`field`)
   * up to the card, but those holding one of `keep` (its checkbox, the copy of its row's details)
   */
  function besideTitle(
    el: HTMLElement,
    field: HTMLElement,
    keep: (HTMLElement | null | undefined)[],
  ) {
    const out: HTMLElement[] = [];
    for (let at: HTMLElement | null = field; at && at !== el; at = at.parentElement)
      for (const s of at.parentElement?.children ?? [])
        if (
          s !== at &&
          s instanceof HTMLElement &&
          !keep.some((k) => k && s.contains(k)) &&
          // (The stuck title's backdrop stays behind it, over what scrolled under)
          !s.hasAttribute('data-ride-stay')
        )
          out.push(s);
    return out;
  }
  /** A box as plain numbers (what the ride's planner takes) */
  const rectOf = (r: { left: number; top: number; width: number; height: number }): RideRect => ({
    left: r.left,
    top: r.top,
    width: r.width,
    height: r.height,
  });
  /**
   * The ride playing now. Planned by `planRide` (lib/motion/runtime/ride.ts: where each part starts
   * and lands is data, unit-tested there) and played part by part through the motion runtime's
   * `play()`: one owner per element, the end state under the animation (a closing card held on its
   * row until it goes), layers kept.
   */
  let ride: {
    plan: Map<RidePart, RideTrack>;
    playing: Map<RidePart, Playing>;
    els: Map<RidePart, HTMLElement>;
    field: HTMLElement;
    /** Its styles taken back (`keep`: the card's held where it ended, it's going) */
    end: (keep?: boolean) => void;
    /** Its stand-in (the surface and shadow under the card) taken away now: see `rideMovesOff` */
    unstand: () => void;
    /** Whether the card's twin draws its title `t` ms into its plan (`handover`) */
    cardTwin: (t: number) => boolean;
  } | null = null;
  /** A twin made for a ride (`rowTwin`, `cardTwin`): it and the card it goes over */
  type Twin = { el: HTMLElement; host: HTMLElement };
  /** A ride's twin with its hand-over (`handover`) and the end it's at */
  type RideTwin = Twin & { h: Handover; at: 'row' | 'card' };
  /**
   * The ends of a ride its title's twins are drawn at (each only where the scaled title is drawn
   * at its size already: ride.ts `rideWindow`). Not on a desktop board: the card's in the board's scroller there, the twins
   * would be over the page.
   */
  function twinEnds(row: Twin | null, card: Twin | null): TwinEnds {
    return inBoard ? {} : { row: !!row, card: !!card, dpr: devicePixelRatio || 1 };
  }
  /** The twins made for a ride (at `ends`) and their hand-overs */
  function twinsFor(
    g: RideGeometry,
    plan: Map<RidePart, RideTrack>,
    dir: 'open' | 'close',
    ends: TwinEnds,
    row: Twin | null,
    card: Twin | null,
  ) {
    const out: RideTwin[] = [];
    for (const [at, twin] of [
      ['row', row],
      ['card', card],
    ] as const) {
      const h = twin && ends[at] && handover(g, plan, dir, at, ends.dpr);
      if (twin && h) out.push({ ...twin, h, at });
    }
    return out;
  }
  /** How far into its plan the ride is now (play() plays it at the playground's speed) */
  function rideTime(r: NonNullable<typeof ride>) {
    return r.playing.get('card')?.time() ?? 0;
  }
  function startRide(
    el: HTMLElement,
    field: HTMLElement,
    plan: Map<RidePart, RideTrack>,
    /** The parts beside the card itself (title, checkbox, the copy of the row's details, rest) */
    parts: Map<RidePart, HTMLElement>,
    /** Closing: the card goes once it's down in its row */
    closing: boolean,
    /** Taking over from a ride turned back: all of it from this frame on */
    startTime: number | null,
    /** Copies made for the ride (removed after) */
    copies: HTMLElement[] = [],
    /**
     * Twins of its title at the ride's ends (`rowTwin`, `cardTwin`) and when each takes over from
     * the card's title or hands over to it (`handover`): at its ends the twins are drawn, not the
     * card's title scaled
     */
    twins: RideTwin[] = [],
  ) {
    rideStop();
    copies = [...copies, ...twins.map((t) => t.el)];
    if (!closing) glowOff(el);
    const R = el.getBoundingClientRect();
    // (The card's own colour all the way, solid now: the stand-in under it casts its
    // shadow, which a clip on the card would cut.)
    const stand = standIn(
      el,
      { left: R.left, top: R.top, width: R.width, height: R.height },
      surfaceOf(el),
      { fade: true },
    );
    stand.layer.dataset.rideShadow = '';
    stand.surface.style.willChange = 'transform';
    if (stand.cast) stand.cast.surface.style.willChange = 'transform';
    field.dataset.movingTitle = '';
    // Phones: what rides keeps its layer once it's there, as the card is open, and so do its foot
    // and comments (a layer folded back into the card's as the ride ended had the phone draw the
    // whole card again: a blank frame, wIUz2uPa, OKojKs6F; card-frames.spec.ts). Closing, desktops
    // too: the card held on its last frame until it goes (bv6YQP8Q). play() keeps the layers of
    // what it plays (`keep`); the foot and comments don't move, keepLayers holds theirs.
    const keep = phone || closing;
    if (phone)
      keepLayers(
        el,
        [
          el.querySelector<HTMLElement>('[data-detail-foot]'),
          el.querySelector<HTMLElement>('[data-testid=comments]'),
        ],
        true,
      );
    const els = new Map<RidePart, HTMLElement>([
      ['card', el],
      ['surface', stand.surface],
      ['shadow', stand.layer],
      ...parts,
    ]);
    // The title and checkbox are moved and scaled from their top left.
    for (const k of ['title', 'check'] as const) {
      const p = els.get(k);
      if (p) p.style.transformOrigin = '0 0';
    }
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
    const playing = new Map<RidePart, Playing>();
    for (const [k, track] of plan) {
      const target = els.get(k);
      // (The shadow by its own strength, below: the colour it carries is all there from the start.)
      if (!target || k === 'shadow') continue;
      const copy = copies.includes(target);
      playing.set(
        k,
        playMotion(target, track, {
          startTime,
          keep: copy || k === 'surface' ? false : keep,
          name: `ride-${k}`,
        }),
      );
    }
    // Its shadow grows with it: none on the row it comes out of, all of it once it's open (where
    // the card's own takes over), and back to none as it lands in its row closing (it popped in at the start and went at once at the end). Only its shadow: the
    // colour it carries is all there from the start (8hhFLhlu), the card's own at rest. Its
    // strength is the opacity of the layer it's cast on (`cast`, under the surface, which moves
    // with it): the compositor plays it, where the drop-shadow's colour went to the main thread
    // on every frame (s4KzDBsE).
    // (The plan's own: a ride turned back midway goes on from the strength drawn there.)
    const shadowTrack = plan.get('shadow');
    const surfaceTrack = plan.get('surface');
    const casting: Playing[] = [];
    if (stand.cast && shadowTrack) {
      casting.push(
        playMotion(stand.cast.layer, shadowTrack, { startTime, keep: false, name: 'ride-shadow' }),
      );
      if (surfaceTrack)
        casting.push(
          playMotion(stand.cast.surface, surfaceTrack, {
            startTime,
            keep: false,
            name: 'ride-cast',
          }),
        );
    }
    // Its own shadow where the ride is at rest (the open's end, the close's start): a copy of it
    // on its box at rest cross-fades with the stand-in's (ride.ts `restWindow`), so its own takes
    // over from the copy, or the copy from it, pixel for pixel. (None where it has none: the
    // stand-in's fades out alone.)
    const restAt = restWindow(plan, closing ? 'close' : 'open');
    const resting: Animation[] = [];
    let restLayer: HTMLElement | null = null;
    if (restAt && stand.cast) {
      const own = getComputedStyle(el);
      if (own.boxShadow && own.boxShadow !== 'none') {
        restLayer = document.createElement('div');
        restLayer.dataset.rideRestShadow = '';
        restLayer.style.cssText = `position:fixed;inset:0;pointer-events:none;z-index:39`;
        const box = restLayer.appendChild(document.createElement('div'));
        box.style.cssText = `position:absolute;left:${R.left}px;top:${R.top}px;width:${R.width}px;height:${R.height}px`;
        box.style.borderRadius = own.borderRadius;
        box.style.boxShadow = own.boxShadow;
        // (Under the stand-in, which stays right before the card: followScroll)
        stand.layer.before(restLayer);
      }
      resting.push(...playRestFade(restLayer, stand.layer, restAt, closing ? 'close' : 'open'));
      if (startTime != null) for (const a of resting) a.startTime = startTime;
    }
    const faced: Animation[] = [];
    // The hand-overs to (or from) its title's twins: the compositor's (an opacity on a twin and the
    // other way round on the title), on the title's time. (The twins go in only now, with
    // everything measured: put in before, the next read laid the card out again in the tap.)
    for (const t of twins) {
      t.host.after(t.el);
      faced.push(playTwin(t.el, t.h));
    }
    const fading = playTitleFade(
      field,
      plan,
      twins.map((t) => t.h),
    );
    if (fading) faced.push(fading);
    // Typed into while a twin is drawn over it (the card's, as it opens): the title itself.
    const typed = () => {
      for (const t of twins) t.el.remove();
      fading?.cancel();
    };
    if (fading) field.addEventListener('input', typed, { once: true });
    if (startTime != null) for (const a of faced) a.startTime = startTime;
    // Closing, everything stays where the close starts until its animations run: a frame the phone
    // drew before they were applied showed the close's end for two frames (the card cut to its
    // row, the row's copies there), then the open card again (aLvmUDUP). (Not opening: there such a
    // frame shows the card open a frame early, where it goes anyway: nothing flashes back.)
    if (closing)
      startUnder([
        ...[...playing.values(), ...casting].flatMap((p) => p.animations),
        ...resting,
        ...faced,
      ]);
    let standing = true;
    const unstand = (keep = false) => {
      if (!standing) return;
      standing = false;
      stand.remove(keep ? null : el);
      for (const p of casting) p.cancel();
      for (const a of resting) a.cancel();
      restLayer?.remove();
    };
    const end = (keep = false) => {
      field.removeEventListener('input', typed);
      if (!keep) for (const a of faced) a.cancel();
      if (!keep)
        for (const [k, p] of playing)
          if (k !== 'surface' && k !== 'shadow') {
            // (What took a part over meanwhile, the card's settling glide, keeps it.)
            if (ownerOf(els.get(k)!)?.playing === p) p.cancel();
            settleOwn(els.get(k)!, p);
          }
      unstand(keep);
      // (Its twins stand beside the card, not in it: they go even when it's kept, as it goes.)
      for (const t of twins) t.el.remove();
      delete field.dataset.movingTitle;
      field.style.transformOrigin = '';
      // (Kept, the card's going: they go with it.)
      if (!keep) {
        for (const c of copies) c.remove();
        const check = els.get('check');
        if (check) check.style.transformOrigin = '';
      }
      if (ride?.playing === playing) ride = null;
    };
    const card = twins.find((w) => w.at === 'card')?.h;
    const cardTwinAt = (t: number) => {
      if (!card) return false;
      const o = (t - card.delay) / card.duration;
      return card.first ? o < card.swap : o >= card.swap;
    };
    ride = { plan, playing, els, field, end, unstand: () => unstand(), cardTwin: cardTwinAt };
    // Over once every part has ended or been taken over (a part taken over, the card by its
    // settling glide as its title found its line, left the ride and its stand-in there for good):
    // true while it's still the ride (not one that came after it).
    return Promise.all([...playing.values()].map((p) => p.finished)).then(
      () => ride?.playing === playing,
    );
  }
  /**
   * It's moved off where its ride lands (onto the keyboard, which came while the ride was still
   * on): the ride's stand-in, a surface of its colour under it where it lands, goes now. Left
   * there till the ride ended, it showed as an empty card over its row while the card rode the
   * keyboard (BVQ0NtXZ: on the phone a ride ends up to a second after it's
   * drawn, its animations held up before they start). The ride's parts go on as they are; the
   * card's shadow, which its cut takes, is back as it ends. (Not as the list moves it with its row,
   * followRow: the stand-in is the ride's look there, desktops too, open-card-glass.spec.)
   */
  function rideMovesOff() {
    ride?.unstand();
  }
  /**
   * Stops the ride where it's drawn: each part's frame there (a close goes on from it), or null
   * when there's none
   */
  function rideStop() {
    // (Only where a ride stops: the close's own rideStop then stopAnims' second one, which finds
    // none, kept it from the close that read it.)
    if (!ride) return null;
    const t = rideTime(ride);
    // (And whether the card's twin drew its title there: a close goes on from it)
    const now = Object.assign(drawnAt(ride.plan, t), { cardTwin: ride.cardTwin(t) });
    ride.end();
    return now;
  }

  /** Opening: from `box` (its row's, viewport px), its title from `from` (its row's title) */
  function rideOpen(
    el: HTMLElement,
    field: HTMLElement,
    from: Line,
    box: DOMRect,
    row: typeof rowParts0 = null,
    /** Its row's title */
    rowTitle: HTMLElement | null = null,
  ) {
    // (The row's line as drawn, for the card's title where no twin is: `drawnLine`)
    const drawnFrom = from;
    from = onPixel(from);
    const g: RideGeometry = {
      card: rectOf(el.getBoundingClientRect()),
      radius: RADIUS,
      row: rectOf(box),
      rowRadius: ROW_RADIUS,
      field: rectOf(field.getBoundingClientRect()),
      fieldLine: onPixel(textLine(field)),
      rowLine: from,
    };
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
    const parts = new Map<RidePart, HTMLElement>([['title', field]]);
    const check = cardCheck(el, field);
    if (check && row?.check) {
      g.check = { card: rectOf(check.getBoundingClientRect()), row: rectOf(row.check) };
      parts.set('check', check);
    }
    // Its title's twins, which the ride starts and ends on (`handover`): measured before the copy
    // of its row's details goes in, so their reads lay nothing out again
    // (A title of more than a line cross-fades with a copy laid out as the row's lines instead,
    // `wrapTwin`)
    const wrap = rowWrap(field, rowTitle, row?.scale ?? 1);
    const rowCopy = wrap ? null : rowTwin(el, rowTitle, from);
    const cardCopy = wrap ? null : cardTwin(el, field);
    // (Where no twin can be drawn as the row's title is: the card's title scales to it as drawn)
    if (!rowCopy) g.rowLine = drawnLine(drawnFrom, rowTitle);
    if (rowCopy || cardCopy) g.ink = titleInk(field);
    g.across =
      rowAcross(field, rowTitle, drawnFrom, g.rowLine.fs / g.fieldLine.fs) ??
      wrapAcross(wrap, g.rowLine.fs / g.fieldLine.fs);
    const wrapped = wrap && wrapTwin(field as HTMLTextAreaElement, wrap);
    if (wrapped) g.wrap = true;
    const meta =
      row?.metaBox &&
      metaCopy(
        el,
        field,
        row.meta,
        row.metaBox,
        row.scale,
        rideDy(g),
        titleShift(field, g.rowLine),
      );
    if (meta) {
      g.meta = true;
      parts.set('meta', meta);
    }
    const ends = twinEnds(rowCopy, cardCopy);
    const plan = planRide(g, 'open', ms(MOTION.sheet + 80));
    const twins = twinsFor(g, plan, 'open', ends, rowCopy, cardCopy);
    if (wrapped) {
      field.after(wrapped);
      parts.set('wrap', wrapped);
    }
    const copies = [...(meta ? [meta] : []), ...(wrapped ? [wrapped] : [])];
    void startRide(el, field, plan, parts, false, null, copies, twins).then(
      (done) => done && ride?.end(),
    );
  }

  /**
   * A row just added, its `content-visibility` back to `auto` (measure.ts `drawn`) while this card
   * still lay over it: Chromium then sometimes kept its content skipped for hit testing, though it
   * drew it, and a click or hover on its title went to the row instead (lists.spec, under load).
   * Drawn in full again, with the card gone, until it's out of sight (lib/near.ts).
   */
  function redrawn(row: HTMLElement | null) {
    if (!row || row.style.contentVisibility) return;
    drawnUntilAway(row);
  }

  /**
   * Where its row's title and box will be once the list behind is still again: phones' list
   * steps forward as the card closes (FloatCards), or stays back for another card.
   */
  function rowLanding(rowTitle: HTMLElement) {
    const line = textLine(rowTitle, drawnScale(rowTitle));
    const box = rowBox(rowTitle);
    const own = rowTitle.closest('[data-testid=task]');
    const check = checkIn(own)?.getBoundingClientRect() ?? null;
    const meta = own?.querySelector<HTMLElement>('[data-testid=task-meta]') ?? null;
    const metaBox = meta?.getBoundingClientRect() ?? null;
    const pane = stepper(rowTitle.closest('[data-list-pane]'));
    const s0 = drawnScale(rowTitle);
    const as = { check, meta, metaBox, scale: s0, title: rowTitle };
    // (Unscaled and not scaling: asking for its animations restyled the page in the close's tap.)
    if (!pane || !(phone || floatDim()) || (s0 === 1 && !pane.style.scale))
      return { line, box, ...as };
    const stepping = pane
      .getAnimations()
      .map((a) => (a.effect as KeyframeEffect | null)?.getKeyframes().at(-1)?.scale)
      .find((v) => v !== undefined);
    const s1 =
      stepping !== undefined
        ? parseFloat(String(stepping)) || 1
        : untrack(() => sel.selectedId)
          ? s0
          : 1;
    if (Math.abs(s1 - s0) < 0.0005) return { line, box, ...as };
    // (Scaled around its origin: where that is on the screen, then each point from it.)
    const p = pane.getBoundingClientRect();
    const [ox = 0, oy = 0] = getComputedStyle(pane).transformOrigin.split(' ').map(parseFloat);
    const O = { x: p.left + ox * s0, y: p.top + oy * s0 };
    const k = s1 / s0;
    const X = (x: number) => O.x + (x - O.x) * k;
    const Y = (y: number) => O.y + (y - O.y) * k;
    const at = (r: DOMRect | null) =>
      r && new DOMRect(X(r.left), Y(r.top), r.width * k, r.height * k);
    return {
      line: {
        left: X(line.left),
        mid: Y(line.mid),
        fs: line.fs * k,
        h: line.h * k,
        width: line.width * k,
      },
      box: at(box)!,
      check: at(check),
      meta,
      metaBox: at(metaBox),
      scale: s1,
      title: rowTitle,
    };
  }

  /**
   * Closing into a row that lights up as it's back: the card takes on that light (the row's
   * `row-flash` colour) over the second half of its ride, so it lands lit and the row's light only
   * fades out (it lit up again after landing, a flash). Gone with the card;
   * a ride turned back takes it off (`glowOff`).
   */
  function glowIn(el: HTMLElement, duration: number) {
    glowOff(el);
    const glow = document.createElement('span');
    glow.className = 'bg-state/12 dark:bg-state/18 pointer-events-none absolute inset-0';
    glow.dataset.closeGlow = '';
    glow.setAttribute('aria-hidden', 'true');
    el.append(glow);
    // (Unlit until its fade runs: a frame drawn before had the row lit at once, aLvmUDUP.)
    startUnder(moveCard(glow, { opacity: 0 }, {}, duration, CURVES.inOut, [[0.3, 0]]).animations);
  }
  function glowOff(el: HTMLElement | null) {
    for (const g of el?.querySelectorAll('[data-close-glow]') ?? []) g.remove();
  }
  async function rideClose(
    el: HTMLElement,
    field: HTMLElement,
    to: { line: Line; box: DOMRect } & Partial<ReturnType<typeof rowLanding>>,
    ridden: ReturnType<typeof rideStop>,
    /** Its row lights up once it's back (flashTask): it takes on that light as it lands */
    lit = false,
  ) {
    const g: RideGeometry = {
      card: rectOf(el.getBoundingClientRect()),
      radius: RADIUS,
      row: rectOf(to.box),
      rowRadius: ROW_RADIUS,
      field: rectOf(field.getBoundingClientRect()),
      fieldLine: onPixel(textLine(field)),
      rowLine: onPixel(to.line),
    };
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
    const parts = new Map<RidePart, HTMLElement>([['title', field]]);
    const check = cardCheck(el, field);
    if (check && to.check) {
      g.check = { card: rectOf(check.getBoundingClientRect()), row: rectOf(to.check) };
      parts.set('check', check);
    }
    // Its title's twins, which the ride starts and ends on (`handover`): measured before the copy
    // of its row's details goes in, so their reads lay nothing out again
    // (A title of more than a line cross-fades with a copy laid out as the row's lines instead,
    // `wrapTwin`)
    const wrap = rowWrap(field, to.title, to.scale ?? 1);
    const rowCopy = wrap ? null : rowTwin(el, to.title, g.rowLine);
    // (From the card at rest, or from a ride turned back where a twin of its title drew it (its
    // window opening, ride.ts `handover`): the close's twin goes on from the same place. Turned
    // back where the scaled title was drawn, it goes on from that.)
    const cardCopy = !wrap && (!ridden || ridden.cardTwin) ? cardTwin(el, field) : null;
    // (Where no twin can be drawn as the row's title is: the card's title scales to it as drawn)
    if (!rowCopy) g.rowLine = drawnLine(to.line, to.title);
    if (rowCopy || cardCopy) g.ink = titleInk(field);
    g.across =
      rowAcross(field, to.title, to.line, g.rowLine.fs / g.fieldLine.fs) ??
      wrapAcross(wrap, g.rowLine.fs / g.fieldLine.fs);
    const wrapped = wrap && wrapTwin(field as HTMLTextAreaElement, wrap);
    if (wrapped) g.wrap = true;
    // (In as the card's own below its title are covered: whole the frame the row shows.)
    const meta =
      to.metaBox &&
      metaCopy(
        el,
        field,
        to.meta ?? null,
        to.metaBox,
        to.scale ?? 1,
        rideDy(g),
        titleShift(field, { ...to.line, fs: g.rowLine.fs }),
      );
    if (meta) {
      g.meta = true;
      parts.set('meta', meta);
    }
    // What else it holds (the description, its bottom row): out before the row's details are in,
    // rather than cut by its clip and gone the frame the card is (qK4fVKDW).
    g.rest = besideTitle(el, field, [check, meta]).map((rest, i) => {
      parts.set(`rest:${i}`, rest);
      return String(i);
    });
    // (As long as the list behind steps forward, so they land together.)
    const steps = phone || floatDim();
    const duration = ms(steps ? 280 : 240);
    if (lit) glowIn(el, duration);
    // Its move and its cut on one curve, so each edge goes straight to its row's (PwG2rAFc; the
    // plan's tests check it), and from where a ride turned back has each part.
    const ends = twinEnds(rowCopy, cardCopy);
    const plan = planRide(g, 'close', duration, ridden ?? undefined);
    const twins = twinsFor(g, plan, 'close', ends, rowCopy, cardCopy);
    const follow = to.title ? followScroll(el, to.title, to.scale ?? 1) : null;
    // (In only now, with everything measured)
    if (wrapped) {
      field.after(wrapped);
      parts.set('wrap', wrapped);
    }
    try {
      await startRide(
        el,
        field,
        plan,
        parts,
        true,
        ridden ? timelineNow() : null,
        [...(meta ? [meta] : []), ...(wrapped ? [wrapped] : [])],
        twins,
      );
    } finally {
      follow?.();
    }
    // (The card held there until it's gone, this frame or the next: its row's title shows then,
    // where its own was.)
    ride?.end(true);
  }

  /**
   * Closing into its row: its list scrolled meanwhile (a wheel or a finger right after closing,
   * BVQ0NtXZ), it goes along by as much, so it still lands on its row, not where the row was as
   * the close began. The card and its shadow's stand-in move by `translate` (the ride's motion is
   * their `transform`); it stays on them until the card is gone. (A board's card in its
   * scroller already goes along with that one.) Returns the stop.
   */
  function followScroll(el: HTMLElement, rowTitle: HTMLElement, scale: number) {
    const list = listScroller(rowTitle);
    if (!list || list.contains(el)) return null;
    const at = list.scrollTop;
    const onscroll = () => {
      // (Its row scrolled out of the list's sight: it stays where it got to, in view.)
      const r = rowTitle.getBoundingClientRect();
      const l = list.getBoundingClientRect();
      if (r.bottom <= l.top || r.top >= l.bottom) return;
      // (Whole device px: the twins beside it move by those, ride.ts `handover`)
      const dpr = devicePixelRatio || 1;
      const dy = Math.round((at - list.scrollTop) * scale * dpr) / dpr;
      // (The stand-in startRide put right before it)
      const shadow = el.previousElementSibling as HTMLElement | null;
      // (And its title's twins, which stand beside it: rowTwin, cardTwin; and the copy of its own
      // shadow, before the stand-in)
      const twins = el.parentElement?.querySelectorAll<HTMLElement>(
        ':scope > [data-ride-twins], :scope > [data-ride-rest-shadow]',
      );
      for (const x of [
        el,
        shadow?.dataset.rideShadow !== undefined ? shadow : null,
        ...(twins ?? []),
      ])
        if (x) x.style.translate = dy ? `0 ${dy}px` : '';
    };
    list.addEventListener('scroll', onscroll, { passive: true });
    return () => list.removeEventListener('scroll', onscroll);
  }

  // On a desktop board: the board is its frame while it's there.
  $effect(() => {
    if (!scroller) return;
    return frameScroller(scroller);
  });

  /** Its row wholly out of its list's sight (scrolled away while it was open) */
  function rowAway(of = id) {
    const row = rowOf(of);
    const list = row?.closest<HTMLElement>('.overflow-y-auto');
    if (!row || !list) return false;
    const r = row.getBoundingClientRect();
    const l = list.getBoundingClientRect();
    return r.bottom <= l.top || r.top >= l.bottom;
  }

  // Closing: away from where it is.
  $effect(() => {
    if (open) return;
    untrack(close);
  });
  async function close() {
    const el = card;
    if (!el || cardState.state === 'closing') return;
    const wasFull = cardState.state === 'full' || el.dataset.state === 'full';
    // (Still growing out of the +: back into it from where it's drawn.)
    const grown = plusCard?.stop() ?? null;
    // (Still riding up from its row: it goes back from where it's drawn.)
    const ridden = rideStop();
    stopAnims();
    go('closing');
    el.dataset.closing = '';
    // Grown out of the +: given up (Back, a tap beside it, swiped down), it goes back into the + if
    // that's still on the screen; added, or from full screen, it goes as any other, the + shown at
    // once.
    const intoPlus =
      plusCard && ms(1) && !wasFull && !draft?.into() && plusCard.there() ? plusCard : null;
    if (!intoPlus) plusCard?.show();
    const active = document.activeElement;
    if (active instanceof HTMLElement && el.contains(active)) active.blur();
    el.style.pointerEvents = 'none';
    // (Shift+Enter's hand-over: gone at once, the next card already right below its row.)
    if (draft?.instant?.('close')) {
      el.style.visibility = 'hidden';
      const added = draft.into();
      if (added) redrawn(rowOf(added));
      return onclosed();
    }
    // Given way to another task or a new task's card as it began: not lit, even when that one is
    // added and gone by the time this one lands (the row lit after all, jG4rVvFl).
    // A peek just fades where it is: nothing of the list's to go back to or light.
    if (peekAt) {
      // (Through the runtime, as the side panel's fade below: its end, gone, written under it.)
      await moveCard(el, {}, { opacity: 0 }, reduced() ? MOTION.fade : ms(MOTION.fade), CURVES.in)
        .finished;
      return onclosed();
    }
    const gaveWay = !!untrack(() => sel.selectedId || addBar.newCard);
    if (panel && wasFull) {
      // Another opening takes the side panel over; else the list takes its room back.
      if (untrack(() => sel.selectedId)) handoff = true;
      else makeRoom(false);
      // (Without motion too: a fade, nothing moves.)
      await moveCard(el, {}, { opacity: 0 }, reduced() ? MOTION.fade : ms(MOTION.fade), CURVES.in)
        .finished;
    } else if (nextTo && untrack(() => sel.selectedId)) {
      // Beside its task, another one opening: over to where that one's card comes, fading out.
      const from = el.getBoundingClientRect();
      const to = await new Promise<DOMRect | null>((landed) => {
        switching = { from, at: performance.now(), landed };
        setTimeout(() => landed(null), 500);
      });
      if (ms(1)) {
        const [dx, dy] = to ? [to.left - from.left, to.top - from.top] : [0, 0];
        // (Under the next one, which comes in over it: only then it goes, so neither shows the
        // board through both as they cross, ROugfOgq.)
        await moveCard(el, {}, { opacity: 0, tx: dx, ty: dy }, ms(SWITCH_MS), CURVES.inOut, [
          [SWITCH_IN, 1],
          [Math.min(1, SWITCH_IN + 0.3), 0],
        ]).finished;
      }
    } else if (ms(1)) {
      if (intoPlus) {
        await intoPlus.close(el, grown);
        plusCard = null;
      } else if (swipedAway) {
        // Swiped away: on the way it was pulled at the speed it was let go, off the screen (a fixed pace ignored the flick): down, or up off the top from full screen
        // (VBFnoNnj). No slower than gone in 400 ms, no faster than 100 ms; the finger's speed,
        // so not the lab's pace.
        const t = parseFloat(el.style.translate.split(' ')[1] ?? '0') || 0;
        const r = el.getBoundingClientRect();
        const up = upward;
        const off = up ? -(r.bottom + 24) : window.innerHeight - r.top + 24;
        const duration = Math.round(
          Math.min(400, Math.max(100, Math.abs(off) / Math.max(up ? -flung : flung, 0.01))),
        );
        // (From where the finger left it: its translate goes over to the runtime's move.)
        el.style.translate = '';
        await moveCard(el, { ty: t }, { ty: t + off }, duration, CURVES.linear).finished;
      } else if (wasFull) {
        const t = parseFloat(el.style.translate.split(' ')[1] ?? '0') || 0;
        el.style.translate = '';
        await moveCard(el, { ty: t }, { ty: el.offsetHeight + 40 }, ms(MOTION.sheetOut), CURVES.in)
          .finished;
      } else {
        // Its title back into its row's (not beside it: it just fades).
        const field = el.querySelector<HTMLElement>('[data-detail-title]');
        // (A new task's: into its row, once added.)
        const into = draft?.into();
        // (Trashed: its row folds away under it, so it goes where it is, not down into that row
        // first, its strip left at full opacity where the row has gone; 1z9VTC32, vImLf9sY.)
        // (A floating new task's row out of sight: it fades where it is, and the list is
        // scrolled to its row once it's gone, below; HsQVRTru.)
        const rowTitle =
          nextTo || isLeaving(id) || (floats && into && rowAway(into))
            ? null
            : rowOf(draft ? (into ?? id) : id)?.querySelector<HTMLElement>(
                '[data-testid=task-title]',
              );
        // Given up: it folds down into the line it grew from (NewTaskCard's mark, folding too).
        const markLine =
          !nextTo && draft && !into
            ? rowOf(id)?.querySelector('[data-new-title]')?.getBoundingClientRect()
            : null;
        // One piece (azenI0jP): down into its row, shrinking to its strip, its title on it.
        if (field && rowTitle) {
          // (Lit as it lands when its row lights up as it's back, below.)
          const lit = !gaveWay && (draft ? !!into : task?.completedAt === null);
          await rideClose(el, field, rowLanding(rowTitle), ridden, lit);
        } else if (field && markLine) {
          const F = textLine(field);
          const R = el.getBoundingClientRect();
          const mid = markLine.top + markLine.height / 2;
          await rideClose(
            el,
            field,
            {
              // (Its baseline as far below the line's middle as in the card)
              line: { left: F.left, mid: mid + F.base, fs: F.fs, h: F.lh, width: 0 },
              box: new DOMRect(R.left, mid, R.width, 0),
            },
            ridden,
          );
        } else {
          // (Its row gone meanwhile, filtered or moved away: it fades where it is.)
          for (const part of el.querySelectorAll<HTMLElement>('[data-follows-title]'))
            moveCard(part, {}, { ty: -6 }, ms(140), CURVES.in);
          await moveCard(el, {}, { opacity: 0 }, ms(140), CURVES.in).finished;
        }
      }
    } else {
      // Without motion: it fades out (nothing moves), rather than vanishing.
      await moveCard(el, {}, { opacity: 0 }, MOTION.fade, CURVES.in).finished;
    }
    // Its row lights up as it's back, as after the morph (shell.svelte.ts): not when another
    // task opened meanwhile, nor once it's done.
    // Its list scrolled meanwhile, the row out of sight: it comes back into view, lit there. (Not
    // when it gave way to a new task's card: that one is lit once it's added.)
    // A new task's row lights up the same way once it's added, whatever opened meanwhile (it's
    // found where it went): only here, the add itself lights nothing (0gxeVdzP: lit twice, it
    // flashed).
    const added = draft?.into();
    const into = draft
      ? added
      : !gaveWay && !untrack(() => sel.selectedId || addBar.newCard) && task?.completedAt === null
        ? id
        : null;
    if (into)
      // (A new task's row not there at all: at the end of a list of over 100, in rows not built
      // until they come near, WindowedRows. Out of sight too; 5Pc6Ajlu.)
      if (rowAway(into) || (added && !rowOf(added))) revealTask(into);
      else flashTask(into, !!el.querySelector('[data-close-glow]'));
    if (added) redrawn(rowOf(added));
    onclosed();
  }

  // The keyboard (phones), the window's size: it stays on the keyboard, the list carries it there.
  $effect(() => {
    if (!phone) return;
    return vk.start(false);
  });
  $effect(() => {
    void vk.current;
    untrack(() => requestAnimationFrame(relayout));
  });
  /**
   * Floating, on phones: where the keyboard ended is remembered whenever the page has resized for
   * it, so the next floating card opens right on it (PlaceCard's aboveKeyboard; the shared one in
   * lib/keyboard only does for a touch pointer: floating-card-keyboard.spec).
   */
  const keepKeyboardTop = () => {
    if (floats && phone && heightWithoutKeyboard() - innerHeight > 80)
      rememberKeyboardTop(innerHeight);
  };
  $effect(() => {
    if (!floats || !phone) return;
    // (Already up as it came, on a slow phone: no resize follows.)
    keepKeyboardTop();
    addEventListener('resize', keepKeyboardTop);
    return () => removeEventListener('resize', keepKeyboardTop);
  });
  $effect(() => () => {
    clearTimeout(kbGuessTimer);
    cancelAnimationFrame(kbWaitFrame);
  });
  /** A field in it took the focus (phones): onto where the keyboard coming will end, right away */
  function onfocusin(e: FocusEvent) {
    if (!phone || nextTo || inBoard || cardState.state !== 'rest' || kbLine !== null) return;
    if (!(e.target as Element).matches?.('input, textarea, [contenteditable="true"]')) return;
    // Held over the page (the app): the keyboard says where it ends as it starts to move, and the
    // card rides it (rideIme), a new task's too once it's open. Its guess glided a new task's card
    // up at the tap, ahead of the keyboard, and the keyboard came in under it (hfoio4mw).
    if (keyboardOverlaid.current) return;
    if (expectKeyboard()) relayout();
  }
  $effect(() => {
    const on = () => requestAnimationFrame(relayout);
    const vv = window.visualViewport;
    addEventListener('resize', on);
    vv?.addEventListener('resize', on);
    return () => {
      removeEventListener('resize', on);
      vv?.removeEventListener('resize', on);
    };
  });
  // In the side panel, its width followed (its edge dragged, the keyboard, a double-click): the
  // panel and the room the list made for it.
  $effect(() => {
    void shell.detailWidth;
    untrack(() => {
      if (!panel || cardState.state !== 'full' || !roomMade) return;
      roomAnim?.cancel();
      const pane = document.querySelector<HTMLElement>('[data-list-pane]');
      if (pane) pane.style.marginInlineEnd = `${panelWidth() + 24}px`;
      settleLayout();
      fullLayout();
    });
  });
  /**
   * Phones in the app: the keyboard slides over the page while this is open (holdOverlay), the page
   * isn't shrunk at its start. Shrunk, what the keyboard hadn't covered yet showed the window's
   * background, an opaque band under the card for the keyboard's whole slide, and the list behind
   * re-laid out (VmUyOShd, bVTloLMN).
   */
  $effect(() => {
    if (!phone) return;
    return holdOverlay() ?? undefined;
  });
  /**
   * The keyboard starts to move (the app's word: where it ends, how long, its curve): the card
   * rides onto it, or back down, in one motion with the keyboard's own timing, not ahead of it on a
   * guess or after it in steps of its own (AVLE4wce, j0Fs50AU, VmUyOShd).
   */
  $effect(() => {
    const m = imeMotion.current;
    if (!m || !phone) return;
    untrack(() => rideIme(m));
  });
  let fullKbTimer = 0;
  function rideIme(m: NonNullable<typeof imeMotion.current>) {
    const el = card;
    if (!el || !keyboardOverlaid.current || nextTo || inBoard) return;
    // (Only as it starts: an old one isn't news.)
    if (performance.now() - m.at > 250) return;
    if (m.top !== null) kbGuess = null;
    const kb = keyboard();
    if (cardState.state === 'full') {
      // Full screen: its bottom where the keyboard is. Coming up, once it's there (until then the
      // keyboard hasn't covered what it would leave: the list behind showed under it); going
      // away, at once (the keyboard uncovers it as it goes).
      clearTimeout(fullKbTimer);
      const apply = () => {
        if (cardState.state !== 'full') return;
        keyboardTo(keyboard(), false);
        fullLayout();
      };
      if (m.top !== null) fullKbTimer = window.setTimeout(apply, m.ms);
      else apply();
      return;
    }
    // (Opening, moving: it takes its place on the keyboard once at rest, relayout.)
    if (cardState.state !== 'rest' || el.dataset.state !== 'card') return;
    clearTimeout(kbGuessTimer);
    cancelAnimationFrame(kbWaitFrame);
    keyboardTo(kb);
    // (Growing out of the +: on with the keyboard, on its curve.)
    if (growOn(el, m.ms, curveOf(m.easing))) return;
    const before = el.getBoundingClientRect().top;
    const tall = el.offsetHeight;
    el.style.maxHeight = `${room().height}px`;
    const top = restTop(el.offsetHeight);
    if (!movesTo(top, before)) return;
    rideMovesOff();
    // (The keyboard's own duration, not the lab's pace: it moves with the keyboard. And on its
    // clock: it moves from when it said it would, not from this frame's commit, a frame or two
    // later; started then, the keyboard covered the card's bottom as it came, eZLsZ4zG. Never
    // after this frame's time, which `at`, read later in it, can be: a start ahead shows nothing.)
    const at = Math.min(m.at, Number(document.timeline.currentTime ?? m.at));
    glideTo(el, top, before, m.ms, curveOf(m.easing), tall, at);
  }
  /** Its rest box moves to `top`: away from where it's drawn (`before`), or its height glides to */
  function movesTo(top: number, before: number) {
    const aim = resizing?.to;
    if (!aim) return Math.abs(top - before) >= 0.5;
    return Math.abs(top - aim.t) >= 0.5 || Math.abs(top + card!.offsetHeight - aim.b) >= 0.5;
  }
  /**
   * Over the list, resting: laid out at `top`, glided there from where it's drawn (`before`, its
   * top) for `duration` (0: at once). Its height still gliding (glideResize: a checklist added,
   * its field's keyboard coming with the same tap), that glide goes on to the new box, its
   * stand-in with it: a move of its own on top (a transform over the glide's translate) moved
   * what it holds twice as far, off its stand-in, its bottom row cut (fIfRS3I6). Its height
   * changed with its place (`tall` before: the room the keyboard leaves it, its max-height), it
   * glides to that too, in the same motion: the change heard after (the observer of what it
   * holds, glideResize at its own pace and curve) took the keyboard's ride over, off its pace
   * (card-ime.spec).
   */
  function glideTo(
    el: HTMLElement,
    top: number,
    before: number,
    duration: number,
    curve: Curve,
    tall = el.offsetHeight,
    /** When it starts on the timeline (null: on its first frame) */
    startTime: number | null = null,
  ) {
    const shown =
      resizing?.shown() ??
      (duration && Math.abs(el.offsetHeight - tall) >= 0.5
        ? { t: before, b: before + tall }
        : undefined);
    // (Laid out there at once, nothing gliding its height: a glide of its own that's going on
    // goes on. The window's resize and its visual viewport's relaid it out twice in one frame,
    // and the second cut the keyboard's glide off, the card on the keyboard at once,
    // keyboard-late.spec.)
    if (!shown && !duration) return restAt(top);
    settle?.cancel();
    settle = null;
    restAt(top);
    if (!ms(1)) return;
    if (shown)
      // (On its first frame, as moveCard's, unless it rides a keyboard: then from when that
      // started, `startTime`.)
      settle = glideResize(
        el,
        shown,
        { t: top, b: top + el.offsetHeight },
        duration || resizeMs(),
        curve,
        startTime,
      );
    else if (duration)
      settle = moveCard(
        el,
        { ty: before - top },
        {},
        duration,
        curve,
        undefined,
        startTime ?? undefined,
      );
  }
  // At rest or full screen again (opened, a morph done): on the keyboard, or down to the screen's
  // bottom, if it moved meanwhile (⋯ tapped with the keyboard up: it left as the morph ran).
  $effect(() => {
    const at = cardState.state;
    if ((at !== 'rest' && at !== 'full') || !phone) return;
    untrack(() => {
      if (keyboardOverlaid.current && keyboard() !== kbLine) requestAnimationFrame(relayout);
    });
  });

  function relayout() {
    const el = card;
    if (!el || cardState.state === 'closing' || cardState.state === 'opening') return;
    const kb = keyboard();
    const changed = kb !== kbLine;
    keyboardTo(kb, cardState.state === 'rest');
    // The keyboard gone: the list's bottom as it is now, not as it was taken while it opened (with
    // the keyboard up, as search's was: it stayed risen above where the keyboard had been, TvQO8oeO).
    // (By as much as the window grew since: the list ends at the window's bottom, and while it
    // was lifted its boxes are the ones taken before.)
    if (changed && kb === null && !inBoard && !nextTo && !floats && innerHeight > frameInner) {
      frame = { ...frame, bottom: frame.bottom + innerHeight - frameInner };
      frameInner = innerHeight;
    }
    if (cardState.state === 'full') {
      fullLayout();
      return;
    }
    if (cardState.state !== 'rest') return;
    if (nextTo) return void stayBeside();
    if (inBoard) {
      el.style.maxHeight = `${room().height}px`;
      return;
    }
    if (growOn(el, ms(kb !== null ? KB_UP : KB_DOWN), CURVES.out)) return;
    // Over the list: glides onto the keyboard and back.
    const before = el.getBoundingClientRect().top;
    const tall = el.offsetHeight;
    el.style.maxHeight = `${room().height}px`;
    const top = restTop(el.offsetHeight);
    if (!movesTo(top, before)) return;
    // (Not on any resize: desktops' come while it opens, and the ride's stand-in is its look.)
    if (changed) rideMovesOff();
    glideTo(el, top, before, changed ? ms(kb !== null ? KB_UP : KB_DOWN) : 0, CURVES.out, tall);
  }

  /**
   * Over its row, resting: its list laid out anew under it (not scrolled: the glass header's
   * padding coming after the start, rows above it built late), the list keeps the row where it was,
   * under the card, as scroll anchoring would; what it can't scroll, the card goes along with. A
   * scroll by hand leaves both where they are.
   */
  function followRow() {
    const el = card;
    const was = rowAt;
    if (
      !el ||
      nextTo ||
      inBoard ||
      !was ||
      cardState.state !== 'rest' ||
      el.dataset.state !== 'card'
    )
      return;
    let now = rowInList();
    if (!now || now.list !== was.list) return;
    // Desktops: its row moved sideways under it (the islands placed the list's column only after
    // a link's start had opened it over the column's first place, 300 px off; Mc7wo5Wj): its sides
    // are the row's again. (Phones: the list's, which only a resize changes.)
    if (!phone) {
      const { left, width } = x;
      remeasure();
      if (x.left !== left || x.width !== width) {
        el.style.left = `${devicePx(x.left - origin(false).left)}px`;
        el.style.width = `${x.width}px`;
      }
    }
    // (Its place in the list's content: unchanged by a scroll.)
    const moved = now.y + now.at - (was.y + was.at);
    if (Math.abs(moved) >= 0.5) {
      const list = now.list;
      const before = list.scrollTop;
      list.scrollTop = before + moved;
      const rest = moved - (list.scrollTop - before);
      now = rowInList() ?? now;
      if (Math.abs(rest) >= 0.5) {
        aligned += rest * now.scale;
        // (Its row moved: it follows it again, not where the keyboard left it.)
        keptTop = null;
        restAt(restTop(el.offsetHeight));
      }
    }
    rowAt = now;
  }
  $effect(() => {
    const list = rowAt?.list;
    if (nextTo || inBoard || !list) return;
    const ro = new ResizeObserver(() => followRow());
    ro.observe(list);
    for (const child of list.children) ro.observe(child);
    return () => ro.disconnect();
  });

  /** Beside its task, resting: by it again, where it is now */
  function stayBeside() {
    const el = card;
    cancelAnimationFrame(followFrame);
    if (!el || cardState.state !== 'rest' || el.dataset.state !== 'card') return;
    if (besideTask()) following = performance.now();
    restAt(restTop(tall !== null ? tallPx(tall) : el.offsetHeight));
    // Its task went elsewhere (another column): its new row glides there from the old one, and
    // this goes along with it frame by frame until it's there, not lined up once with the glide's
    // first frame and then stuck (board-float-move, Zvf5nZKB).
    if (!following) return;
    const since = performance.now() - following;
    // (A little while even before its glide shows: it may start a frame later.)
    if ((since < 150 || gliding(besideRow)) && since < 5000)
      followFrame = requestAnimationFrame(stayBeside);
    else following = 0;
  }
  /** An animation with an end plays on `row` or what holds it (in the page's main part) */
  function gliding(row: Element | null) {
    for (let el = row; el && el !== document.body; el = el.parentElement)
      if (
        el
          .getAnimations()
          .some(
            (a) =>
              a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime),
          )
      )
        return true;
    return false;
  }
  /** Beside its task: since when it goes along with its moved row's glide (0: it doesn't) */
  let following = 0;
  let followFrame = 0;
  // Beside its task: it stays by it as what holds the task scrolls (a board sideways, the
  // calendar's hours), as the task moves, and as its width changes.
  $effect(() => {
    if (!nextTo) return;
    let frame = 0;
    const onscroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(stayBeside);
    };
    document.addEventListener('scroll', onscroll, { capture: true, passive: true });
    // …and as its task moves (another column, another section: its row is built anew there)
    const main = document.querySelector('main');
    // (Not what changes in the card itself: on a board it's in there, typing in it.)
    const moved = new MutationObserver((records) => {
      if (records.some((r) => !card?.contains(r.target))) onscroll();
    });
    if (main) moved.observe(main, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(followFrame);
      document.removeEventListener('scroll', onscroll, { capture: true });
      moved.disconnect();
    };
  });
  $effect(() => {
    void width;
    if (nextTo) untrack(stayBeside);
  });

  /** Beside its task: a height in its bounds (no lower than TALL_MIN, within the window) */
  const tallPx = (h: number) => Math.round(Math.max(TALL_MIN, Math.min(room().height, h)));
  /**
   * Beside its task: its edges (ASjd9HR9: resizable on all 4 ends, although the
   * resize should not extend into the task in the column itself, so dragging on that side should
   * extend the other side). `out`, the side away from its task, and `in`, the side towards it,
   * both make it wider as they're dragged outwards; it stays beside its task, so `in` widens it on
   * the other side. `top` and `bottom` set its height, `top` moving its top up with it.
   */
  type Edge = 'out' | 'in' | 'top' | 'bottom';
  const EDGES: Edge[] = ['out', 'in', 'top', 'bottom'];
  /** The edge's place on the card (`out` is on the side away from its task) */
  function edgeSide(edge: Edge): 'start' | 'end' | 'top' | 'bottom' {
    if (edge === 'top' || edge === 'bottom') return edge;
    return (edge === 'out') === (side !== 'left') ? 'end' : 'start';
  }
  /** How much of it stays beside its task's row at least, as its top goes up, px */
  const KEEP_BESIDE = 24;
  /**
   * Its height and raised top with `edge` moved so it's `h` high: the bottom edge keeps its top
   * where it is (lowered as far as it must so a little of it stays beside its task); the top edge
   * its bottom (`top` and `was`: where its top is and how high it is now), its top going no lower
   * than its task's and no higher than the window lets it.
   */
  function heightTo(h: number, edge: 'top' | 'bottom', top: number, was: number) {
    if (edge === 'bottom') {
      const tall = tallPx(h);
      return { tall, raised: Math.min(raised, Math.max(0, tall - KEEP_BESIDE)) };
    }
    const bottom = top + was;
    const to = Math.min(aligned, Math.max(room().top, bottom - h));
    const tall = tallPx(bottom - to);
    return { tall, raised: Math.max(0, aligned - (bottom - tall)) };
  }
  /** Its edge, dragged (from 3 px on: a click or a double-click on it doesn't set a size) */
  function resize(e: PointerEvent, edge: Edge) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture(e.pointerId);
    const [startX, startY, from] = [e.clientX, e.clientY, width];
    const fromTall = card?.offsetHeight ?? 0;
    const fromTop = card?.getBoundingClientRect().top ?? 0;
    const fromRaised = raised;
    // (Outwards: right for its right edge, left for its left one.)
    const sign = edgeSide(edge) === 'end' ? 1 : -1;
    let moved = false;
    const move = (ev: PointerEvent) => {
      const [dx, dy] = [ev.clientX - startX, ev.clientY - startY];
      if (!moved && Math.hypot(dx, dy) < 3) return;
      moved = true;
      if (edge === 'out' || edge === 'in') {
        dragged = clampWidth(from + sign * dx);
        return;
      }
      // (From where it was as the drag began: `raised` changes on the way.)
      raised = fromRaised;
      const to = heightTo(
        edge === 'bottom' ? fromTall + dy : fromTall - dy,
        edge,
        fromTop,
        fromTall,
      );
      raised = to.raised;
      draggedTall = to.tall;
    };
    const done = () => {
      if (dragged !== null) prefs.boardCardWidth.current = dragged;
      if (draggedTall !== null) prefs.boardCardHeight.current = draggedTall;
      dragged = null;
      draggedTall = null;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', done);
      handle.removeEventListener('pointercancel', done);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', done);
    handle.addEventListener('pointercancel', done);
  }
  /**
   * …with the keyboard: arrows away from the card's middle make it bigger, towards it smaller;
   * Home/End: smallest, biggest
   */
  function resizeKey(e: KeyboardEvent, edge: Edge) {
    const step = e.shiftKey ? 64 : 16;
    const at = edgeSide(edge);
    const grow = { end: 'ArrowRight', start: 'ArrowLeft', top: 'ArrowUp', bottom: 'ArrowDown' }[at];
    const shrink = { end: 'ArrowLeft', start: 'ArrowRight', top: 'ArrowDown', bottom: 'ArrowUp' }[
      at
    ];
    const by = e.key === grow ? step : e.key === shrink ? -step : null;
    if (edge === 'out' || edge === 'in') {
      const to =
        by !== null ? width + by : e.key === 'Home' ? WIDE.min : e.key === 'End' ? WIDE.max : null;
      if (to === null) return;
      e.preventDefault();
      prefs.boardCardWidth.current = clampWidth(to);
      return;
    }
    const now = card?.offsetHeight ?? 0;
    const h =
      by !== null ? now + by : e.key === 'Home' ? TALL_MIN : e.key === 'End' ? room().height : null;
    if (h === null || !card) return;
    e.preventDefault();
    const to = heightTo(h, edge, card.getBoundingClientRect().top, now);
    raised = to.raised;
    prefs.boardCardHeight.current = to.tall;
  }
  /** Double-clicked: its width as it was at first; its height as high as what it holds again */
  function resetEdge(edge: Edge) {
    if (edge === 'out' || edge === 'in') prefs.boardCardWidth.current = WIDE.reset;
    else {
      prefs.boardCardHeight.current = null;
      raised = 0;
    }
  }
  // Beside its task: laid out anew as its height or raised top changes.
  $effect(() => {
    void tall;
    void raised;
    if (nextTo) untrack(stayBeside);
  });

  /** How long its height glides: the panel's 320 ms, calmer than a move's 240 (fIfRS3I6) */
  const resizeMs = () => ms(MOTION.panel);
  /** Its glide to a new height (glideResize), and where its edges are drawn meanwhile */
  let resizing: {
    shown(): { t: number; b: number };
    /** The box it glides to */
    to: { t: number; b: number };
  } | null = null;
  /**
   * The card, laid out at rest on its new box (`to`), drawn from the box it had (`from`, top and
   * bottom edges) to it: its colour and shadow on stand-in layers (morph-surface.ts) moved to
   * each frame's box, it cuts what it holds at that bottom edge (its cut moved up, what it holds
   * back down as much), its bottom row moved with that edge.
   */
  function glideResize(
    el: HTMLElement,
    from: { t: number; b: number },
    to: { t: number; b: number },
    duration: number,
    curve: Curve = CURVES.sheet,
    /** When it starts on the timeline (null: on its first frame, as the keyboard's own motion) */
    startTime: number | null = timelineNow(),
  ): Playing {
    const r = el.getBoundingClientRect();
    const H = to.b - to.t;
    const B = { left: r.left, top: to.t, width: r.width, height: H };
    const top = Math.min(from.t, to.t);
    const U = { left: r.left, top, width: r.width, height: Math.max(from.b, to.b) - top };
    const S = morphSurface(el, B, U, { background: surfaceOf(el), radius: RADIUS });
    const cs = getComputedStyle(el);
    // (Its band drawn on the stand-in, and what scrolls cut at the bottom row's bottom edge, as in
    // the morph: its padding below the row stays.)
    el.dataset.standin = '';
    const sc = scrollCut();
    // (Grown without a cut, its bottom row covers what it's moved up over, and the band with it:
    // the band is then drawn in the row, below.)
    if (sc || to.b - to.t <= from.b - from.t) standInBand(el, S, parseFloat(cs.paddingBottom));
    const si = scrollIn();
    const cut = cutBox;
    if (cut) {
      cut.style.margin = `-${cs.paddingTop} 0 -${cs.paddingBottom}`;
      cut.style.padding = `${cs.paddingTop} 0 ${cs.paddingBottom}`;
    }
    // (Grown, its cut cuts what it holds at the bottom edge; shrunk, its bottom row rides below it.)
    el.dataset.resizing = to.b - to.t > from.b - from.t ? 'grow' : 'shrink';
    const f = foot();
    const at = (t: number, b: number) => ({
      card: t - B.top,
      // (Grown: the cut's bottom edge above its own. Shrunk, what it holds fits.)
      cut: Math.max(0, t + H - b),
      foot: b - (t + H),
      surface: t - U.top,
      inner: b - t - U.height,
    });
    const a = at(from.t, from.b);
    const z = at(to.t, to.b);
    /** One part's glide: by its `translate` (the card's own transform stays), or its transform (a
     * stand-in layer's); no end check for a box that isn't what's seen of it (the cut and what it
     * holds, moved against each other; the stand-in's layers, removed as it ends) */
    const glide = (
      part: HTMLElement,
      key: string,
      from: Partial<Frame>,
      to: Partial<Frame>,
      via: 'transform' | 'translate',
      endCheck = false,
    ) =>
      playMotion(
        part,
        {
          key,
          // (The card's own parts end at rest; the stand-in's layers stay drawn until removed.)
          kind: via === 'translate' ? 'move' : 'pose',
          from: { ...REST, ...from },
          to: { ...REST, ...to },
          duration,
          delay: 0,
          curve,
        },
        // (Phones: the card's own parts keep the layers they glide on, as its ride's do: one
        // folded back into the card's as it ended had it drawn again, a blank frame on a phone,
        // card-frames.spec's path-long-new.)
        { startTime, keep: phone && via === 'translate', name: `resize-${key}`, via, endCheck },
      );
    const sy = (t: number, b: number) => (b - t) / H;
    const list = [
      glide(el, 'card', { ty: a.card }, { ty: z.card }, 'translate', true),
      glide(S.surface, 'surface', { ty: a.surface }, { ty: z.surface }, 'transform'),
      glide(S.inner, 'inner', { ty: a.inner }, { ty: z.inner }, 'transform'),
      glide(
        S.shade,
        'shade',
        { ty: a.card, sy: sy(from.t, from.b) },
        { ty: z.card, sy: sy(to.t, to.b) },
        'transform',
      ),
      ...(cut ? [glide(cut, 'cut', { ty: -a.cut }, { ty: -z.cut }, 'translate')] : []),
      ...(col ? [glide(col, 'col', { ty: a.cut }, { ty: z.cut }, 'translate')] : []),
      ...(f ? [glide(f, 'foot', { ty: a.foot }, { ty: z.foot }, 'translate')] : []),
      ...(sc && si
        ? [
            glide(sc, 'scroll-cut', { ty: a.foot }, { ty: z.foot }, 'translate'),
            glide(si, 'scroll-in', { ty: -a.foot }, { ty: -z.foot }, 'translate'),
          ]
        : []),
    ];
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      for (const x of list) x.cancel();
      S.remove();
      if (cut) cut.style.margin = cut.style.padding = '';
      // Its colour and shadow back at once, where the stand-in's were (the card's own transition
      // faded them in from nothing: transparent for a moment at the end). Put back at once, as
      // `unsurf` does: put back a frame later, a second glide ending in between kept the 'none'.
      const was = el.style.transition;
      el.style.transition = 'none';
      delete el.dataset.resizing;
      delete el.dataset.standin;
      void getComputedStyle(el).backgroundColor;
      el.style.transition = was;
      if (resizing === me) resizing = null;
    };
    // (Its clock and its end are the stand-in's: a motion that takes the card over from it
    // mid-glide leaves those running, and they end it as before.)
    const clock = list[1]!;
    const p = () => curve.y(Math.min(1, clock.time() / duration));
    const me = {
      to,
      shown: () => {
        const q = p();
        return { t: from.t + (to.t - from.t) * q, b: from.b + (to.b - from.b) * q };
      },
    };
    resizing = me;
    const finished = clock.finished.then((ok) => {
      if (ok) end();
      return ok;
    });
    return {
      finished,
      cancel: end,
      animations: list.flatMap((x) => x.animations),
      time: () => clock.time(),
      drawn: () => REST,
    } as Playing;
  }

  // What it holds grows or shrinks (typing): it stays on the keyboard, or within the screen.
  $effect(() => {
    const el = card;
    if (!el) return;
    // (Only when its height changed: the observer's first call, as it's made, isn't one. Beside
    // its task, switching, that call came mid-glide from the card before and glided it a second
    // time over the first, which showed through 13 px back as this one ended: ROugfOgq.)
    let height = detail()?.offsetHeight ?? -1;
    let waiting = false;
    /** The card's own height as last laid out here */
    let cardHeight = el.offsetHeight;
    let restingBefore = true;
    const check = () => {
      // (By how much it grew since the last look, wherever it was then.)
      const was = cardHeight;
      // A block in it folding draws its edge (folds.svelte.ts `cardEdge`: its box held at the
      // taller height, a clip showing what's seen): its height is the one that edge ends at, not
      // the one held (a line ticked after Completed folded shut glided from Completed's height).
      const edge = foldingEdge(el);
      cardHeight = edge ? edge.to : el.offsetHeight;
      // (Only a change while it rests as a card glides: one that came with a morph to or from
      // full screen, its ride or a drag ended where that motion put it, and the card's height
      // then is where the next change starts from.)
      const resting =
        cardState.state === 'rest' &&
        el.dataset.state === 'card' &&
        !inBoard &&
        !ride &&
        !('morphing' in el.dataset) &&
        !('morphMoves' in el.dataset) &&
        !('dragged' in el.dataset);
      const wasResting = restingBefore;
      restingBefore = resting;
      if (!resting || !wasResting) return;
      // (Gliding over from the card before: its own new place once it's there, not a second
      // glide under that one.)
      if (switchGlide && ownerOf(el)?.playing === switchGlide) {
        if (!waiting)
          void switchGlide.finished.then((ended) => {
            waiting = false;
            cardHeight = was;
            if (ended) check();
          });
        waiting = true;
        return;
      }
      // (Where it's drawn, a glide of its own still going included.)
      const r = el.getBoundingClientRect();
      const now = cardHeight;
      const top = restTop(now);
      // (Where it stays, the fold's edge is its glide: glided again on top, the fold's clip was
      // cut off and its box showed its new height at once, motion:check checklist.)
      if (edge && !resizing && Math.abs(top - r.top) <= 0.5) return;
      const shown = resizing?.shown() ?? { t: r.top, b: r.top + (edge ? edge.seen : was) };
      // (Gliding to that box already, glideTo's with the keyboard: it goes on.)
      if (!movesTo(top, shown.t) && (resizing || Math.abs(top + now - shown.b) <= 0.5)) return;
      // (Moving, it glides on from what the fold's edge showed.)
      edge?.end();
      settle?.cancel();
      settle = null;
      restAt(top);
      // Its place and height moved with what it holds (a checklist folding, a line typed, a chip
      // added or gone): its surface and shadow glide from the box it had to the new one, every
      // edge, its bottom row riding its bottom edge, as layers moved, never drawn again. (A
      // keyboard ride still going, settle, is cancelled above: this goes on from where it drew it.)
      if (ms(1)) settle = glideResize(el, shown, { t: top, b: top + now }, resizeMs());
    };
    const ro = new ResizeObserver(([entry]) => {
      const h = entry?.borderBoxSize[0]?.blockSize ?? -1;
      const was = height;
      height = h;
      if (Math.abs(h - was) < 0.5) return;
      check();
    });
    const d = detail();
    if (d) ro.observe(d);
    // (A morph, a drag or full screen in between, even one its observer didn't hear of: the next
    // change starts from the card's height after it, not before. Not a card laid out again as a
    // card, restAt: the keyboard's place taken in the tap that added a checklist, its height
    // already the new one, glided from that, its bottom row dropped by the checklist at once.)
    const mo = new MutationObserver((records) => {
      if (records.every((m) => m.oldValue === el.getAttribute(m.attributeName!))) return;
      if (el.dataset.state !== 'card' || 'morphing' in el.dataset || 'dragged' in el.dataset)
        restingBefore = false;
      else {
        restingBefore = true;
        cardHeight = el.offsetHeight;
      }
    });
    mo.observe(el, {
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ['data-state', 'data-morphing', 'data-dragged'],
    });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  });

  // Dragging: anywhere outside a scrolled part (and in it, down from its top), by touch; with a
  // mouse, by its grip. Card: up, full screen; down, closed. Full screen: down, a card again.
  type Gesture = {
    id: number;
    x: number;
    y: number;
    mode: 'pending' | 'drag' | 'ignore';
    target: Element;
    from: 'rest' | 'full';
    /** How far below the card's top it was pressed */
    inTop: number;
    morphing: boolean;
    /** Full screen dragged down on a phone: made the card as it's dragged */
    shrinking: boolean;
    /** Phones, the card dragged up past full screen: its text scrolled on by that much, from
     * `scroll0` (where it was as the morph began), the same finger (FloatTune `upEnlarges`) */
    over: number;
    scroll0: number;
    p: number;
    t: number;
    /** How far it's been dragged (+ down) */
    dy: number;
    /** Where it lands if let go now (a tick as that changes), and why */
    to: FloatLanding;
    why: string;
    /** When it was pressed (vaul's speed is the whole drag's) */
    t0: number;
    /** Where full screen, the card and closed are along the drag (as it starts) */
    places: Places | null;
    samples: { t: number; y: number }[];
  };
  type Places = Omit<FloatSwipe, 'dy' | 'v' | 'avg' | 'morphing'>;
  let g: Gesture | null = null;
  let swipedAway = false;
  /** Swiped away up, off the top (full screen, pulled past the end of what it holds) */
  let upward = false;
  /** px/ms it was flung at as a swipe closed it (+ down; it goes on that way at that speed) */
  let flung = 0;

  const editable = (el: Element | null) =>
    !!el && (el.matches('input, textarea') || (el as HTMLElement).isContentEditable);
  /** The part that scrolls where the touch is (the nearest with more than it shows). None on the
   * stuck title (stick-title.ts): it stays where it is over what scrolls, so a drag on it moves
   * the card, as on a sheet's top (down from full screen back to the card, hBvJP1vi). */
  function scrollPart(el: Element | null): HTMLElement | null {
    for (; el && el !== card; el = el.parentElement) {
      const h = el as HTMLElement;
      if (h.matches('[data-stick][data-stuck]')) return null;
      if (h.scrollHeight > h.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(h).overflowY))
        return h;
    }
    return null;
  }
  /** Its scrolled part takes the drag (not the card): full screen, or a card as tall as there's
   * room for; with `max`, unless the lab's tune says the card moves first */
  const scrolls = () => g?.from === 'full' || !max || floatTune().scrollFirst;

  function onpointerdown(e: PointerEvent) {
    stopGlide();
    if (!e.isPrimary || e.button !== 0 || !card) return;
    if (cardState.state !== 'rest' && cardState.state !== 'full') return;
    // (The side panel isn't dragged: its ⤡ or Escape.)
    if (panel && cardState.state === 'full') return;
    const target = e.target as Element;
    const touch = e.pointerType !== 'mouse';
    if (target.closest('[data-sheet-no-drag], [role=menu], [role=dialog], [role=listbox]')) return;
    if (!touch && !target.closest('[data-float-grab]')) return;
    // (A mouse's drag would select the text it passes over; it leaves the grip at once, off the
    // card's top edge: held from the press.)
    if (!touch) {
      e.preventDefault();
      card.setPointerCapture(e.pointerId);
    }
    // What's being typed in keeps its own drags (selecting, its caret). Not its title: it opens
    // with the caret in it, and has nothing to scroll; a drag there still moves the card.
    const active = document.activeElement;
    if (
      touch &&
      editable(active) &&
      active!.contains(target) &&
      !active!.matches('[data-detail-title]')
    )
      return;
    g = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      mode: 'pending',
      target,
      from: cardState.state === 'full' ? 'full' : 'rest',
      inTop: e.clientY - card.getBoundingClientRect().top,
      morphing: false,
      shrinking: false,
      over: 0,
      scroll0: 0,
      p: cardState.state === 'full' ? 1 : 0,
      t: 0,
      dy: 0,
      to: cardState.state === 'full' ? (panel ? 'panel' : 'full') : 'card',
      why: '',
      t0: e.timeStamp,
      places: null,
      samples: [{ t: e.timeStamp, y: e.clientY }],
    };
  }
  /** The touch should be left to the browser (a scrolled part scrolling) */
  function native(dy: number) {
    if (!g) return true;
    const part = scrollPart(g.target);
    if (!part || !scrolls()) return false;
    if (dy > 0) return part.scrollTop > 0;
    // Up anywhere on the card: full screen first, its text scrolls there (as a sheet does).
    if (g.from === 'rest' && phone && floatTune().upEnlarges) return false;
    // Up from its title (its text at the top): the card goes full screen, the text doesn't scroll.
    if (g.from === 'rest' && part.scrollTop <= 0 && g.inTop < floatTune().grab) return false;
    // At its text's end: on up the card goes full screen, growing upwards over its text, which
    // stays where it is (Crm7Wu2r; `morph.scrolled`, it jumped: z3SpbGtv). Full screen, up past
    // the end closes it off the top (VBFnoNnj).
    return part.scrollTop + part.clientHeight < part.scrollHeight - 1;
  }
  function onpointermove(e: PointerEvent) {
    if (!g || e.pointerId !== g.id || g.mode === 'ignore') return;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    g.samples.push({ t: e.timeStamp, y: e.clientY });
    if (g.samples.length > 8) g.samples.shift();
    if (g.mode === 'pending') {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      // (A checklist line held still that long drags itself, to another place in the list.)
      const held =
        !!g.target.closest('[data-hold-drag]') && e.timeStamp - g.t0 >= CHECKLIST_HOLD_MS;
      if (held || Math.abs(dx) > Math.abs(dy) || native(dy)) {
        g.mode = 'ignore';
        return;
      }
      g.mode = 'drag';
      // (Its glide to a new height's place, if any, ends where it is: the finger has it now.)
      settle?.cancel(); // (its end is written under it: where the glide ends)
      settle = null;
      // From here, so it doesn't jump by the slop.
      g.y = e.clientY;
      g.places = places(g.from);
      card!.setPointerCapture(e.pointerId);
      // Phones: a layer of its own while the finger moves it, moved frame by frame without being
      // drawn again (pulled down from full screen, it drew the whole card on every move, jlmcOMlQ).
      if (phone) card!.dataset.dragged = '';
      const active = document.activeElement;
      if (active instanceof HTMLElement && card!.contains(active) && editable(active))
        active.blur();
      go('drag');
      return;
    }
    move(e.clientY - g.y);
  }
  function move(dy: number) {
    if (!g || !card) return;
    g.dy = dy;
    follow(dy);
    // Where it goes if held still and let go here.
    const { to, why } = landing(g, 0, 0);
    g.why = why;
    if (to !== g.to) {
      g.to = to;
      if (floatTune().buzz) tick();
    }
    report(g, velocity(), false);
  }
  /** For a drag starting now: where full screen, the card and closed are along it */
  function places(from: Gesture['from']): Places {
    const r = card!.getBoundingClientRect();
    const F = fullBox();
    const common = { low: F.top + F.height / 2 - r.top, dpr: devicePixelRatio };
    if (from === 'rest') {
      // (Into the side panel: no way to go, a nominal one.)
      const up = panel ? 160 : Math.max(160, r.top - F.top);
      return {
        ...common,
        from: 'card',
        at: { full: -up, card: 0, closed: r.height },
        peek: r.height,
        screen: F.height,
      };
    }
    const rest = restBox();
    return {
      ...common,
      from: 'full',
      at: { full: 0, card: Math.max(160, rest.top - r.top), closed: r.height },
      peek: rest.height,
      screen: r.height,
    };
  }
  function follow(dy: number) {
    if (!g || !card) return;
    if (g.from === 'rest') {
      if (panel && dy < 0) {
        // Up toward the side panel, held back; it goes there on letting go.
        g.t = dy;
        card.style.translate = `0 ${(dy * 0.3).toFixed(1)}px`;
        return;
      }
      if (dy >= 0 && !g.morphing) {
        g.t = dy;
        card.style.translate = `0 ${dy}px`;
        return;
      }
      if (!g.morphing) {
        g.morphing = true;
        card.style.translate = '';
        beginMorph();
        g.scroll0 = textScroll()?.scrollTop ?? 0;
      }
      const m = morph!;
      const dist = Math.max(160, m.C.top - m.F.top);
      g.p = Math.min(1, Math.max(0, -dy / dist));
      g.t = Math.max(0, dy);
      // Full screen and still going up: its text scrolls on under the same finger (as iOS's
      // sheets do); back down, it scrolls back before the card shrinks.
      const text = phone && floatTune().upEnlarges ? textScroll() : null;
      if (text) {
        const over = Math.max(0, -dy - dist);
        if (over !== g.over) {
          g.over = over;
          text.scrollTop = g.scroll0 + over;
        }
      }
      if (phone) applyMoves(m, g.p, g.t);
      else apply(between(m.C, m.F, g.p, g.t, m.scrolled));
      return;
    }
    // Phones, down: the card as it's dragged, its top edge under the finger, its bottom where it
    // is; past the card's place the card goes on down with the finger (to close).
    if (g.shrinking || (dy > 0 && phone && !panel)) {
      if (!g.shrinking) {
        g.shrinking = true;
        card.style.translate = '';
        beginMorph();
      }
      const m = morph!;
      const dist = Math.max(160, m.C.top - m.F.top);
      const y = Math.max(0, dy);
      g.p = Math.max(0, 1 - y / dist);
      g.t = Math.max(0, y - dist);
      applyMoves(m, g.p, g.t);
      return;
    }
    // Full screen: down like a sheet; up (past the end of what it holds: else that scrolls) with
    // the finger too, toward closing off the top (VBFnoNnj).
    g.t = dy;
    card.style.translate = `0 ${g.t}px`;
  }
  /** px/ms, + down: as the app's swipe to close measures it (its last ~100 ms before `now`) */
  function velocity(gst: Gesture | null = g, now?: number) {
    const s = gst?.samples ?? [];
    const trail = s.map((x): [number, number] => [x.t, x.y]);
    return releaseSpeed(trail, now ?? s.at(-1)?.t ?? 0, 'top');
  }

  /** Where a drag lands if let go now at `v` (px/ms, + down; `avg`: the whole drag's) */
  function landing(gst: Gesture, v: number, avg: number): { to: FloatLanding; why: string } {
    if (!gst.places) return { to: gst.to, why: '' };
    // (Pulled down into the card and back up past where it began: full screen again.)
    if (gst.shrinking && gst.dy <= 0) return { to: 'full', why: 'back up' };
    if (gst.from === 'full' && gst.dy < 0)
      return upClose({ dy: gst.dy, v, screen: gst.places.screen });
    const d = decide(floatTune(), { ...gst.places, dy: gst.dy, v, avg, morphing: gst.morphing });
    return { to: d.to === 'full' && panel ? 'panel' : d.to, why: d.why };
  }
  /** For the lab: where it is and where it's going */
  function report(gst: Gesture, v: number, done: boolean, to = gst.to, why = gst.why) {
    const detail: FloatDrag = {
      from: gst.from === 'full' ? 'full' : 'card',
      dy: Math.round(gst.dy),
      v: Math.round(v * 100) / 100,
      to,
      why,
      done,
    };
    window.dispatchEvent(new CustomEvent('float-drag', { detail }));
  }
  function onpointerup(e: PointerEvent) {
    if (!g || e.pointerId !== g.id) return;
    const gesture = g;
    g = null;
    if (gesture.mode !== 'drag' || !card) return;
    // (What it does next lays it out or plays on it: its motions are layers of their own.)
    delete card.dataset.dragged;
    // (After `g` let go of: its own samples, up to the lift.)
    const v = velocity(gesture, e.timeStamp);
    const avg = Math.abs(gesture.dy) / Math.max(1, e.timeStamp - gesture.t0);
    const { to, why } = landing(gesture, v, avg);
    report(gesture, v, true, to, why);
    if (gesture.from === 'rest' && panel && !gesture.morphing && gesture.dy < 0) {
      if (to === 'panel') void toPanel(true);
      else {
        go('rest');
        const t = parseFloat(card.style.translate.split(' ')[1] ?? '0') || 0;
        card.style.translate = '';
        if (ms(1)) moveCard(card, { ty: t }, {}, ms(MOTION.sheet), CURVES.sheet);
      }
      return;
    }
    if (gesture.from === 'rest') {
      if (gesture.morphing) {
        const text = gesture.over > 0 ? textScroll() : null;
        if (to === 'full') {
          void toFull(gesture.p, gesture.t, v);
          // Flung on up while it scrolled: the text goes on (as a scroller let go does).
          if (text && v < 0 && floatTune().upMomentum) glide(text, -v);
        } else {
          if (text) text.scrollTop = gesture.scroll0;
          void toCard(gesture.p, gesture.t);
        }
        return;
      }
      if (to === 'closed') {
        swipedAway = true;
        flung = v;
        go('rest');
        dismiss();
        return;
      }
      go('rest');
      card.style.translate = '';
      if (ms(1)) moveCard(card, { ty: gesture.t }, {}, ms(MOTION.sheet), CURVES.sheet);
      return;
    }
    if (gesture.shrinking) {
      if (to === 'full') void toFull(gesture.p, gesture.t, v);
      else if (to === 'card') void toCard(gesture.p, gesture.t);
      else void shrinkAway(gesture, v);
      return;
    }
    if (to === 'closed') {
      swipedAway = true;
      upward = gesture.dy < 0;
      flung = v;
      go('full');
      dismiss();
      return;
    }
    if (to === 'card') {
      void toCard(1, gesture.t);
      return;
    }
    go('full');
    card.style.translate = '';
    if (ms(1)) moveCard(card, { ty: gesture.t }, {}, ms(MOTION.sheet), CURVES.sheet);
  }
  /**
   * Full screen made the card as it was dragged, then let go to close: the card from there, swiped
   * away (still on its way to the card, a hard flick: it gets there first)
   */
  async function shrinkAway(gesture: Gesture, v: number) {
    if (gesture.p > 0) {
      await toCard(gesture.p, gesture.t);
      if (cardState.state !== 'rest') return;
    } else {
      const m = morph!;
      stopAnims();
      restAt(m.C.top);
      delete card!.dataset.morphing;
      morph = null;
      go('rest');
      card!.style.translate = `0 ${gesture.t}px`;
    }
    swipedAway = true;
    upward = false;
    flung = v;
    dismiss();
  }
  /** The text scrolling on after the finger, `v` px/ms down its text, slowing as iOS's scrollers do */
  let stopGlide = () => {};
  function glide(el: HTMLElement, v: number) {
    stopGlide();
    stopGlide = scrollGlide(el, v, { slowing: 0.998, longest: 64 });
  }
  $effect(() => () => stopGlide());
  function onpointercancel(e: PointerEvent) {
    if (!g || e.pointerId !== g.id) return;
    const was = g;
    g = null;
    if (was.mode !== 'drag') return;
    delete card!.dataset.dragged;
    // Put back where it was.
    if (was.shrinking) void toFull(was.p, was.t);
    else if (was.from === 'rest' && was.morphing) {
      const text = was.over > 0 ? textScroll() : null;
      if (text) text.scrollTop = was.scroll0;
      void toCard(was.p, was.t);
    } else {
      card!.style.translate = '';
      go(was.from === 'full' ? 'full' : 'rest');
    }
  }
  // Touch: the browser mustn't scroll while it's being dragged (or about to be, outside a
  // scrolled part). Pointer events come first, so the gesture knows by then.
  $effect(() => {
    const el = card;
    if (!el) return;
    const ontouchmove = (e: TouchEvent) => {
      if (!g || g.mode === 'ignore' || !e.cancelable) return;
      if (g.mode === 'drag' || !scrollPart(g.target) || !scrolls()) e.preventDefault();
    };
    el.addEventListener('touchmove', ontouchmove, { passive: false });
    return () => el.removeEventListener('touchmove', ontouchmove);
  });
</script>

<Portal to={target}>
  <!-- Fixed until it's placed too (its layout sets where, and how wide): unplaced in the page's
       flow, its scroller's bleed widened a phone's page by 8 px, and the keyboard's place there
       was lost with the width (floating-card-keyboard.spec). -->
  <div
    bind:this={card}
    class="text-foreground fixed top-0 left-0 z-(--z-dock) flex flex-col overscroll-contain"
    style:visibility="hidden"
    data-float-card
    data-phone={phone || undefined}
    data-cal={inCalendar || undefined}
    data-float-task={id}
    data-floating={draft?.floating ? 'true' : undefined}
    data-testid={draft
      ? 'new-task-card'
      : open
        ? peekAt
          ? 'task-peek'
          : nextTo
            ? 'card-detail'
            : 'inline-detail'
        : undefined}
    data-on-board={onBoard || undefined}
    data-side-of-card={nextTo ? side : undefined}
    data-tall={tall !== null || undefined}
    role="region"
    aria-label={task?.title ?? m.new_task()}
    {onpointerdown}
    {onpointermove}
    {onpointerup}
    {onpointercancel}
    {onfocusin}
  >
    <!-- (Phones, growing or shrinking: it cuts what it holds at the card's bottom edge, morph.ts
         `moves`; laid out as its column otherwise.) -->
    <div bind:this={cutBox} class="flex min-h-0 flex-auto flex-col" data-float-cut>
      <div bind:this={col} class="relative flex min-h-0 flex-auto flex-col" data-float-col>
        {#if (max || full) && !(panel && full)}
          <!-- The grip: a mouse drags it here (a finger anywhere). -->
          <div
            bind:this={grab}
            style:top="-{PAD.top}px"
            class="absolute inset-x-0 z-20 flex h-[14px] cursor-grab touch-none items-start select-none justify-center pt-[5px] active:cursor-grabbing"
            data-float-grab
            aria-hidden="true"
          >
            <span class="bg-muted-foreground/35 block h-1 w-9 rounded-full"></span>
          </div>
        {/if}
        <!-- Beside its task: the floating card's look (its title a card's size, not its row's), and
           its ⤢ the app's side panel as before (the calendar's setting, a board's enlarged task). -->
        {#if draft}
          {@render draft.body({ expanded: full, toggle })}
        {:else if task}
          <TaskDetailPane
            {task}
            inSheet={false}
            inline={!nextTo}
            card={nextTo}
            {peek}
            float={nextTo ? undefined : { expanded: full, toggle, panel: asPanel }}
          />
        {/if}
      </div>
    </div>
    {#if panel && full}
      <!-- In the side panel: its edges resize it, as the app's own panel's (DetailCard; the same
           width): the left one, and the right one in the islands' centred and left layouts. -->
      {#each edges as edge (edge)}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
        <div
          class={[
            'group/grip absolute inset-y-6 z-30 flex w-3 cursor-col-resize touch-none items-center justify-center outline-none',
            edge === 'start' ? 'start-0' : 'end-0',
          ]}
          role="separator"
          aria-orientation="vertical"
          aria-label={m.detail_width()}
          aria-valuenow={shell.detailWidth}
          aria-valuemin={shell.detailMin}
          aria-valuemax={shell.detailMax}
          tabindex="0"
          data-testid={edge === 'start' ? 'detail-resize' : 'detail-resize-end'}
          onpointerdown={(e) => {
            e.stopPropagation();
            shell.resizeDetail(e, edge);
          }}
          onkeydown={(e) => shell.resizeDetailKey(e, edge)}
          ondblclick={shell.resetDetailWidth}
        >
          <span
            class={[
              'h-10 w-1 rounded-full transition-colors',
              shell.resizing
                ? 'bg-ring'
                : 'group-hover/grip:bg-ring/70 group-focus-visible/grip:bg-ring bg-transparent',
            ]}
          ></span>
        </div>
      {/each}
    {/if}
    {#if nextTo && !full}
      <!-- Its four edges resize it (ASjd9HR9): the sides its width, the side towards its task
           widening it away from there; the top and bottom its height. -->
      {#each EDGES as edge (edge)}
        {@const at = edgeSide(edge)}
        {@const across = at === 'top' || at === 'bottom'}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
        <div
          class={[
            'group/grip absolute z-30 flex touch-none items-center justify-center outline-none',
            across ? 'inset-x-8 h-2 cursor-row-resize' : 'inset-y-6 w-3 cursor-col-resize',
            { start: 'start-0', end: 'end-0', top: 'top-0', bottom: 'bottom-0' }[at],
          ]}
          role="separator"
          aria-orientation={across ? 'horizontal' : 'vertical'}
          aria-label={across ? m.detail_height() : m.detail_width()}
          aria-valuenow={across ? (tall === null ? undefined : tallPx(tall)) : width}
          aria-valuemin={across ? TALL_MIN : WIDE.min}
          aria-valuemax={across ? undefined : WIDE.max}
          tabindex="0"
          data-testid={edge === 'out' ? 'card-resize' : `card-resize-${edge}`}
          onpointerdown={(e) => resize(e, edge)}
          onkeydown={(e) => resizeKey(e, edge)}
          ondblclick={() => resetEdge(edge)}
        >
          <span
            class={[
              'rounded-full transition-colors',
              across ? 'h-1 w-10' : 'h-10 w-1',
              (across ? draggedTall : dragged) !== null
                ? 'bg-ring'
                : 'group-hover/grip:bg-ring/70 group-focus-visible/grip:bg-ring bg-transparent',
            ]}
          ></span>
        </div>
      {/each}
    {/if}
  </div>
</Portal>

<style>
  /* Beside its task, a height set by its edges (ASjd9HR9): what it holds fills it, its buttons at
     its bottom. */
  :global([data-float-card][data-tall] [data-float-col] > [data-task-detail]),
  :global([data-float-card][data-tall] [data-task-detail] > [data-follows-title]) {
    flex: 1 1 auto;
  }
  /* Phones, growing or shrinking (`surf`, morph.ts `moves`): it cuts what it holds at its edge, its
     colour and shadow are the stand-in's meanwhile (over the islands' own: html in the selector,
     and !important as theirs). No transition: its colour goes at once, as the stand-in's comes. */
  :global(html [data-float-card][data-morph-moves][data-morphing]) {
    overflow: clip !important;
    background: transparent !important;
    box-shadow: none !important;
    transition: none !important;
  }
  /* (Its bottom edge: as tall as the card, `surf`) */
  :global([data-float-card][data-morph-moves][data-morphing] [data-float-cut]) {
    overflow: clip;
  }
  /* Its height gliding (glideResize): its colour and shadow are the stand-in's, it cuts what it
     holds at the stand-in's bottom edge (the cut's), not at its own. */
  :global(html [data-float-card][data-resizing]) {
    background: transparent !important;
    box-shadow: none !important;
    transition: none !important;
    overflow: visible !important;
  }
  /* (Its bottom row, moved up over what it holds, covers it: over islands.css's see-through row.
     Not where what scrolls is cut at the row's bottom: below.) */
  :global(
    html
      [data-float-card][data-float-card][data-resizing='grow']:not(:has([data-scroll-cut]))
      [data-detail-foot][data-detail-foot]
  ) {
    background: var(--card-solid) !important;
  }
  /* Phones, while its stand-in draws it (the morph, a glide): what scrolls is cut at the bottom
     row's bottom edge (TaskDetail [data-scroll-cut], moved with the row) and fades out behind
     its buttons there, as at rest (the scroller's own fade, layout.css, is where its box ends,
     which the row has left). Nothing in the card then covers what's under the row: the row is
     clear, its band drawn by the stand-in (standInBand), all of it in the stand-in's shape. */
  /* (Under the band nothing of it at all, at rest too: TaskDetail `footHide`.) */
  :global([data-float-card] [data-scroll-cut]) {
    mask-image: linear-gradient(
      to top,
      transparent var(--foot-hide, 0px),
      black var(--foot-hide, 0px)
    );
  }
  :global([data-float-card][data-standin] [data-scroll-cut]) {
    mask-image: linear-gradient(
      to top,
      transparent var(--foot-hide, 0px),
      var(--fade-bottom-floor, transparent) var(--foot-hide, 0px),
      var(--fade-bottom-floor, transparent) var(--foot-clear, calc(var(--under-foot) / 2)),
      black
        calc(
          var(--foot-clear, calc(var(--under-foot) / 2)) +
            var(--foot-fade, var(--under-foot) / 2 + 1.25rem)
        )
    );
  }
  :global(
    html
      [data-float-card][data-float-card][data-standin]:has([data-scroll-cut])
      [data-detail-foot][data-detail-foot]
  ) {
    background: transparent !important;
  }
  :global(
    [data-float-card][data-float-card][data-standin]:has([data-scroll-cut])
      [data-detail-foot][data-foot-over]::before
  ),
  :global(
    [data-float-card][data-float-card][data-standin]:has([data-scroll-cut])
      [data-detail-foot][data-detail-foot]::after
  ) {
    display: none;
  }
  :global([data-float-card][data-standin] [data-place-band]::before) {
    visibility: hidden;
  }
  :global(
    [data-float-card][data-float-card][data-resizing='grow']:not(:has([data-scroll-cut]))
      [data-place-band]::before
  ) {
    visibility: visible;
  }
  :global([data-float-card][data-standin] [data-testid='inline-scroll']) {
    mask-image: none !important;
  }
  :global([data-float-card][data-resizing='grow'] [data-float-cut]) {
    overflow: visible clip;
  }
  :global(
    [data-float-card][data-resizing] :is([data-float-cut], [data-float-col], [data-detail-foot])
  ) {
    will-change: translate;
  }
  /* Moved frame by frame, never drawn again (jlmcOMlQ): layers of their own while it morphs or
     a finger moves it. (In CSS, under what the runtime keeps inline.) */
  :global([data-float-card][data-dragged]),
  :global([data-float-card][data-morph-moves]),
  :global(
    [data-float-card][data-morph-moves]
      :is([data-float-cut], [data-float-col], [data-detail-foot], [data-float-grab])
  ) {
    will-change: transform;
  }
  :global([data-float-unmasked]) {
    mask-image: none !important;
    -webkit-mask-image: none !important;
  }
  /* (Global: `data-state` is set as it changes layout, out of Svelte's sight.) */
  :global([data-float-card]) {
    background: var(--background);
  }
  :global(.dark [data-float-card]) {
    background: var(--card);
  }
  /* The details fill the card: as tall as they are up to its height, its scroller taking the rest
     (full screen: the bottom row at the bottom, like a sheet's). */
  :global([data-float-card] [data-testid='task-detail']) {
    flex: 0 1 auto;
    min-height: 0;
    max-height: none;
  }
  :global([data-float-card][data-state='full'] [data-testid='task-detail']) {
    flex: 1 1 auto;
  }
  :global([data-float-card][data-state='full'] [data-testid='inline-scroll']),
  :global([data-float-card][data-state='full'] [data-inline-scroll-wrap]) {
    flex: 1 1 auto;
  }
  /* A board's card reaches the bottom: its details fill it, the bottom row at the bottom. */
  :global([data-float-card][data-on-board] [data-float-col]),
  :global([data-float-card][data-on-board] [data-testid='task-detail']),
  :global([data-float-card][data-on-board] [data-testid='inline-scroll']),
  :global([data-float-card][data-on-board] [data-inline-scroll-wrap]) {
    flex: 1 1 auto;
  }
  /* Its content's scroll doesn't run on into the board's: a trackpad's slightly sideways
     scroll would move the board, and the card with it (boardWheel, VuAcoFf5). No stretch past
     its ends either, as in a list (TaskDetail, hBvJP1vi). */
  :global([data-float-card][data-on-board] [data-testid='inline-scroll']) {
    overscroll-behavior: none;
  }
  /* Its bottom row covers what scrolls under it while the card grows or shrinks. */
  :global([data-float-card] [data-detail-foot]) {
    background: var(--background);
    position: relative;
    z-index: 5;
  }
  :global(.dark [data-float-card] [data-detail-foot]) {
    background: var(--card);
  }
  /* While it grows or shrinks the bottom row isn't at the card's bottom yet: what's below it
     (the card's padding, then where the screen's bottom will be) mustn't show the text scrolling
     under it. The card's clip cuts it at the card's edge. */
  :global([data-float-card][data-morphing] [data-detail-foot]::after) {
    content: '';
    position: absolute;
    inset-inline: -12px;
    top: 100%;
    height: 80px;
    background: inherit;
  }
  /* Phones: what scrolls runs on under the bottom row, fading out behind its buttons (TaskDetail,
     the scroller's mask, gone at its buttons' middle). Growing or shrinking, that mask is where full screen has its end, out of
     the card: the row draws the same fade over what's under it instead (its top's stays), from its bottom up to a
     little above it, so the fade is there all the way and nothing comes in at the end. */
  :global([data-float-card][data-morphing] [data-testid='inline-scroll']) {
    mask-image: none !important;
  }
  /* (Its top's fade stays: layout.css [data-fade][data-fade-top].) */
  :global([data-float-card][data-morphing] [data-testid='inline-scroll'][data-fade-top]) {
    mask-image:
      linear-gradient(
        to bottom,
        black var(--fade-top-from),
        transparent var(--fade-top-from),
        black calc(var(--fade-top-from) + var(--fade-top-len))
      ),
      linear-gradient(black, black) !important;
  }
  :global(html [data-float-card][data-morphing] [data-detail-foot][data-foot-over]) {
    background: transparent !important;
  }
  :global([data-float-card][data-morphing] [data-detail-foot][data-foot-over]::before) {
    content: '';
    position: absolute;
    inset-inline: -12px;
    bottom: 0;
    height: calc(100% + 1.25rem);
    z-index: -1;
    pointer-events: none;
    /* (Solid up to its buttons' middle, as the mask's --fade-bottom-clear.) */
    background: linear-gradient(to top, var(--card-solid) calc((100% - 1.25rem) / 2), transparent);
  }
  :global([data-float-card][data-morphing] [data-detail-foot][data-foot-over]::after) {
    background: var(--card-solid);
  }
  :global([data-float-card]) {
    --card-solid: var(--island-solid, var(--background));
  }
  :global(.dark [data-float-card]) {
    --card-solid: var(--island-solid, var(--card));
  }
</style>
