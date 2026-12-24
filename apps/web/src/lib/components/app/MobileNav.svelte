<script module lang="ts">
  import { part } from '#lib/lazy.svelte.js';
  /** The outline where a task dragged in with + would go: not needed until the first drag */
  const dropGhostPart = part(() => import('./DropGhost.svelte'));
</script>

<script lang="ts">
  import { MOTION, reducedMotion } from '#lib/motion.svelte.js';
  import { motionIn, motionOut } from '#lib/motion/runtime/transitions.js';
  import { CURVES, REST, curveOf, type Box } from '#lib/motion/runtime/plan.js';
  import { play, type Playing } from '#lib/motion/runtime/play.js';
  import { fadeFollow } from '#lib/mobile-nav/fade-follow.js';
  import { tick as settled, untrack } from 'svelte';
  import { m } from '#lib/i18n.js';
  import Inbox from '@lucide/svelte/icons/inbox';
  import Rows3 from '@lucide/svelte/icons/rows-3';
  import { SectionIcon } from '#lib/section-icon.js';
  import Plus from '@lucide/svelte/icons/plus';
  import SelectionBar from './SelectionBar.svelte';
  import { cardBar } from '#lib/card-bar.svelte.js';
  import type { Tool } from '#lib/workspace/navigation.svelte.js';
  import X from '@lucide/svelte/icons/x';
  import type { Task, View } from '#lib/tasks.js';
  import { cn } from '#lib/utils.js';
  import { Checkbox } from '#lib/components/ui/checkbox/index.js';
  import { ROW_CHECKBOX, ROW_NOTE_MARK, TASK_CHECKBOX } from '#lib/checkbox.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { app } from '#lib/app.svelte.js';
  import { afterClose, backCloses, closeOnBack } from '#lib/back.svelte.js';
  import { feedback, showTarget } from '#lib/feedback.svelte.js';
  import UndoCard from './UndoCard.svelte';
  import MobileNavMenu from './MobileNavMenu.svelte';
  import SheetMenu from './SheetMenu.svelte';
  import SheetMenuItem from './SheetMenuItem.svelte';
  import StickyNote from '@lucide/svelte/icons/sticky-note';
  import Repeat from '@lucide/svelte/icons/repeat';
  import {
    imeMotion,
    keyboardOnFocus,
    keyboardOverlaid,
    primeKeyboard,
  } from '#lib/keyboard.svelte.js';
  import ArrangeSheet from './ArrangeSheet.svelte';
  import ViewSheet from './ViewSheet.svelte';
  import ListIcon from './ListIcon.svelte';
  import Layers from '@lucide/svelte/icons/layers';
  import ListFilter from '@lucide/svelte/icons/list-filter';
  import { addDrag, type DropTarget, type HoldSlide } from '#lib/mobile-nav/add-drag.svelte.js';
  import { SPOT_GAP, TASK_SHARE } from '#lib/mobile-nav/add-spots.js';
  import NoteMark from './NoteMark.svelte';
  import { navItems, type Item } from '#lib/mobile-nav/items.svelte.js';
  import { MENU, navMenu, viewSheet } from '#lib/mobile-nav/menu.svelte.js';
  import { pillSurface } from '#lib/mobile-nav/pill.svelte.js';
  import { shownSync } from '#lib/sync-status.svelte.js';
  import Search from '@lucide/svelte/icons/search';
  import MenuIcon from '@lucide/svelte/icons/menu';
  import { pullSearchOpens, stopPeek } from '#lib/pull-search.js';
  import FloatSearch from './FloatSearch.svelte';
  import { DRAG_PX } from '#lib/mobile-nav/add-drag.svelte.js';
  import { tick as buzz, press } from '#lib/haptics.js';
  import { tips } from '#lib/tips.svelte.js';
  import { slowed } from '#lib/animation-speed.js';
  import { jumpMenu } from '#lib/jump-menu.svelte.js';
  import { fitBarLabels } from '#lib/mobile-nav/fit-labels.js';

  /** What the bar's small parts do as they come and go: a straight fade in MOTION.fade */
  const fadeMotion = {
    preset: {
      away: { ...REST, opacity: 0 },
      inMs: MOTION.fade,
      outMs: MOTION.fade,
      curve: CURVES.linear,
      outCurve: CURVES.linear,
    },
  };

  /**
   * Phones: a floating bar at the bottom (KC1gRcmG): Me · Places · + · Go to · View, each with its name under its icon. Each button
   * opens its card upward, as wide as the screen: Me your profile menu (your picture, the sync
   * badge only when sync fails), Places the places and lists in one column with the five tools by
   * the thumb, Go to (a lightning bolt) recent tasks, recent lists, the list's sections, Inbox ·
   * Today · Upcoming and Search, View how the list is shown (a tool's own views). The open button
   * keeps its icon, lit. The list's own actions are the header's ⋯ (ListSheet).
   * Tapped, a card stays open; pressed, the finger slides up and lets go on an item, in one
   * motion. The bar itself grows up into the card and shrinks back into the pill: one surface, so
   * nothing hands over. + adds a task (tapped: at the top of the first section in sight; dragged
   * into the list: where it's let go); while it's dragged the bar gives way to its Cancel target.
   */
  let {
    tool,
    current,
    inboxId,
    view,
    droppable,
    sections,
    groups = [],
    listName,
    ontasks,
    onselect,
    onsearch,
    onopentask,
    onadd,
    onaddat,
    onaddkind,
    missed = 0,
  }: {
    tool: Tool;
    /** The view shown: a list's ID or a smart view */
    current: string;
    /** The Inbox list, opened like any other list */
    inboxId: string | null;
    /** What Places lists, as the sidebar does (lib/nav) */
    view: View;
    /** + can be dragged into the view shown (a list, not a smart view) */
    droppable: boolean;
    /** The sections of the list shown (none in a smart view), with their open tasks */
    sections: { id: string; name: string; count: number }[];
    /** A smart view's groups with a heading: the jump menu's in place of sections (uiGXiAgG) */
    groups?: { id: string; name: string; count: number }[];
    /** The list shown, for its sections' heading */
    listName: string;
    ontasks: () => void;
    onselect: (view: string) => void;
    onsearch: () => void;
    /** Opens a task where it is (its list shown) */
    onopentask: (task: Task) => void;
    onadd: () => void;
    onaddat: (target: Exclude<DropTarget, { calendar: string }>, kind?: 'note') => void;
    /** + held: a note or a habit instead of a task (iDxDy60T) */
    onaddkind: (kind: 'note' | 'habit') => void;
    /** Reminders that fired and still wait: a badge on Places and on Reminders */
    missed?: number;
  } = $props();

  // The bar's parts, in lib/mobile-nav: what the menus hold (items), the surface that morphs
  // between the pill, a menu's card and the batch bar (pill), the menus' gestures (menu), and +
  // dragged into the list (add-drag). Made in this order: their effects run in it, and the
  // surface's batch-bar $effect.pre runs as it's made (it reads `picking` and the menu).

  const {
    sel,
    addBar,
    drag: taskDrag,
    data,
    nav: workspaceNav,
    shell: workspaceShell,
  } = getWorkspace();

  const sync = shownSync();

  /**
   * A task open in place holds its own buttons (lib/card-bar): the bar steps aside while it's the
   * one selected, so it comes back as soon as the card starts to close. A new task's card is never
   * selected: while it's the new card (iDcuiHdM). It sinks and fades away as the card opens, and
   * rises back as it closes (on the compositor: translate and opacity only).
   */
  const away = $derived(
    !!cardBar.current &&
      (cardBar.current.draft ? !!addBar.newCard : sel.selectedId === cardBar.current.id),
  );

  /**
   * Tasks picked: the pill is the action surface for what the screen is about, so it turns into
   * the batch bar (PMaHQbbZ): its surface morphs to the batch bar's shape, its own buttons fade
   * out over the batch's coming in, and back once nothing is picked. (Desktops keep their own
   * bar, MainPane.)
   */
  const picking = $derived(sel.picked.size > 0);

  // (Its entry once the card's first frame is drawn: pushed in the tap, it cost the card's styles
  // there, yuIfXSys.)
  closeOnBack(
    () => menu.open !== null,
    () => menu.closeMenu(),
    backCloses,
    true,
  );
  // The Android app's quick add, shortcuts, widget or a notification asked to show something: an
  // open card would cover it (as the sidebar's drawer closes for it).
  $effect(() => {
    if (
      app.nativeDraft ||
      app.nativeAddToInbox ||
      app.nativeView ||
      app.nativeSettings !== null ||
      app.focus
    )
      untrack(() => menu.closeMenu());
  });
  const items = navItems({
    get tool() {
      return tool;
    },
    get current() {
      return current;
    },
    get inboxId() {
      return inboxId;
    },
    get view() {
      return view;
    },
    get sections() {
      return sections;
    },
    get groups() {
      return groups;
    },
    get missed() {
      return missed;
    },
    get listName() {
      return listName;
    },
    get recentsShown() {
      return menu.shown === 'go' || !!floatSearch?.isOpen();
    },
    ontasks: () => ontasks(),
    onselect: (id) => onselect(id),
    onsearch: () => onsearch(),
    onopentask: (task) => onopentask(task),
    onlift: () => floatSearch?.lift() ?? false,
  });
  // The jump menu (lib/jump-menu, Te60Nzzu) takes the list's sections from here
  $effect(() => {
    jumpMenu.items = items;
    return () => {
      if (jumpMenu.items === items) jumpMenu.items = null;
    };
  });
  /** The floating search: Search's second tap hands over to it */
  let floatSearch = $state<FloatSearch>();
  const menu = navMenu({
    items,
    get surface() {
      return surface;
    },
    get dragging() {
      return !!add.drag;
    },
  });
  /**
   * The bar's buttons dim (and the open one lights) on the card's time as a menu opens and closes
   * (W1ffgI9n: on their own 240 ms they were still fading after the card was there).
   */
  const menuMs = $derived(menu.open || menu.shown ? 'duration-(--motion-sheet)' : null);

  /**
   * The open item's grey (iaCy6q3W): the place you're in, or
   * Search or Browse while its card is open. That grey is one layer under the bar's buttons
   * (`hereEl`) that glides from the old item to the new one.
   */
  /** The pull (ListColumn) opens the floating search, on its own (no card first) */
  function openSearchFromPull() {
    if (menu.open) menu.closeMenu();
    floatSearch?.liftFree();
  }
  $effect(() => {
    const lifted = () => floatSearch?.focusField();
    pullSearchOpens.current = openSearchFromPull;
    pullSearchOpens.lifted = lifted;
    return () => {
      if (pullSearchOpens.current === openSearchFromPull) pullSearchOpens.current = null;
      if (pullSearchOpens.lifted === lifted) pullSearchOpens.lifted = undefined;
    };
  });
  // (A card opening over the list: the pull's hint, if it's playing, goes)
  $effect(() => {
    if (menu.open) untrack(stopPeek);
  });
  /** The open item's button (`data-nav-button`): Browse's or Search's card, else the place you're in */
  const hereKey = $derived.by(() => {
    if (menu.open === 'places' || menu.open === 'cell') return 'places';
    if (menu.open === 'go') return 'go';
    const i = items.slotItems.findIndex((x) => x.on && !x.search);
    return i >= 0 ? `slot-${i}` : null;
  });
  /** The grey dims with its button while another card is open (a slot's picker, View) */
  const hereDimmed = $derived(!!menu.open && hereKey !== 'places' && hereKey !== 'go');
  let hereEl = $state<HTMLElement>();
  /** Where the oval rests (px in the row) since the last placing, or null: not shown */
  let hereAt: Box | null = null;
  /** Where the oval is laid out: its rest, or while it slides the span of both buttons */
  let hereLaid: Box | null = null;
  /** The oval's slide while it plays (null: at rest) */
  let hereGlide: Playing | null = null;
  /**
   * The open item's button, in the row's coordinates: the oval is exactly its box (every button and every oval the same width; overlapping neighbours' is right).
   * From the drawn boxes (offset* round to whole pixels), in the row's own pixels (a lab scales it).
   */
  function hereBox(row: HTMLElement, key: string): Box | null {
    const button = row.querySelector<HTMLElement>(`:scope > [data-nav-button="${key}"]`);
    if (!button?.offsetWidth) return null;
    // (Inset from its button by /dev/pill-plus's knob)
    const inset = parseFloat(getComputedStyle(row).getPropertyValue('--pp-inset')) || 0;
    const r = row.getBoundingClientRect();
    const b = button.getBoundingClientRect();
    const scale = r.width / row.offsetWidth || 1;
    return {
      x: (b.left - r.left) / scale - row.clientLeft + inset,
      y: (b.top - r.top) / scale - row.clientTop + inset,
      w: Math.max(0, b.width / scale - 2 * inset),
      h: Math.max(0, b.height / scale - 2 * inset),
    };
  }
  function layHere(el: HTMLElement, box: Box) {
    el.style.width = `${box.w}px`;
    el.style.height = `${box.h}px`;
    el.style.left = `${box.x}px`;
    el.style.top = `${box.y}px`;
    hereLaid = box;
  }
  /** What of `laid` shows `box`, as a clip with round ends */
  const clipTo = (laid: Box, box: Box) => ({
    top: box.y - laid.y,
    bottom: laid.y + laid.h - (box.y + box.h),
    left: box.x - laid.x,
    right: laid.x + laid.w - (box.x + box.w),
    r: box.h / 2,
  });
  /**
   * Puts the oval on the open item. `glide`: it slides there from where it's drawn now (mid-slide
   * too), its leading edge ahead and its trailing edge behind, so it stretches on the way and
   * settles on the button (Morphe's bar). Laid out over both
   * buttons, a round clip moves from one to the other in two plays: the stretch, then the catch
   * up. Reduced motion, or nothing shown before: at once (a first showing fades in).
   */
  function placeHere(glide: boolean) {
    const row = surface.rowEl;
    const el = hereEl;
    if (!row || !el) return;
    const to = hereKey ? hereBox(row, hereKey) : null;
    // Where it's drawn now: its rest, or what its clip shows mid-slide
    let from: Box | null = hereAt;
    const d = hereGlide?.drawn();
    if (d?.clip && hereLaid)
      from = {
        x: hereLaid.x + d.clip.left,
        y: hereLaid.y + d.clip.top,
        w: hereLaid.w - d.clip.left - d.clip.right,
        h: hereLaid.h - d.clip.top - d.clip.bottom,
      };
    hereGlide?.cancel();
    hereGlide = null;
    el.style.clipPath = '';
    if (!to) {
      hereAt = null;
      el.dataset.shown = 'false';
      return;
    }
    el.dataset.shown = 'true';
    hereAt = to;
    const moved = from && (Math.abs(from.x - to.x) > 0.5 || Math.abs(from.w - to.w) > 0.5);
    if (!glide || !from || !moved || reducedMotion()) {
      layHere(el, to);
      return;
    }
    const laid = {
      x: Math.min(from.x, to.x),
      y: to.y,
      w: Math.max(from.x + from.w, to.x + to.w) - Math.min(from.x, to.x),
      h: to.h,
    };
    layHere(el, laid);
    // (/dev/pill-plus's knobs: how long, and how far the edges part on the way, 0 none)
    const css = getComputedStyle(row);
    const knob = (name: string, fallback: number) => {
      const v = parseFloat(css.getPropertyValue(name));
      return Number.isFinite(v) ? v : fallback;
    };
    const ms = knob('--pp-slide-ms', 350);
    const stretch = knob('--pp-stretch', 0.55);
    const right = to.x > from.x;
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
    const lead = 0.5 + stretch / 2;
    const trail = 0.5 - stretch / 2;
    const l = lerp(from.x, to.x, right ? trail : lead);
    const r = lerp(from.x + from.w, to.x + to.w, right ? lead : trail);
    const mid = { x: l, y: to.y, w: r - l, h: to.h };
    const step = (key: string, a: Box, b: Box, part: number, easing: string) =>
      play(
        el,
        {
          key,
          // (A pose: it ends on its clip, which is what's written under it; at rest after)
          kind: 'pose',
          from: { ...REST, clip: clipTo(laid, a) },
          to: { ...REST, clip: clipTo(laid, b) },
          duration: ms * part,
          delay: 0,
          curve: curveOf(easing),
        },
        { name: 'pill-here' },
      );
    const first = step('pill-here', from, mid, 0.45, 'cubic-bezier(0.4, 0, 1, 1)');
    hereGlide = first;
    void first.finished.then((done) => {
      if (!done || hereGlide !== first) return;
      const second = step('pill-here-settle', mid, to, 0.55, 'cubic-bezier(0, 0, 0.2, 1)');
      hereGlide = second;
      void second.finished.then((done) => {
        if (!done || hereGlide !== second) return;
        hereGlide = null;
        // At rest: laid out as its button, no clip (what the clip showed)
        el.style.clipPath = '';
        layHere(el, to);
      });
    });
  }
  // A switch: the grey glides there (after the buttons are laid out for it).
  $effect(() => {
    void hereKey;
    // (A place's name or icon changed, Search moved: the open item's box may have moved)
    void items.slotItems.map((x) => `${x.label}|${x.search}`);
    untrack(() => placeHere(true));
  });
  // The row laid out anew (its width, the fonts): the grey there at once, unless it's gliding.
  $effect(() => {
    const row = surface.rowEl;
    if (!row) return;
    const ro = new ResizeObserver(() => {
      if (!hereGlide) placeHere(false);
    });
    ro.observe(row);
    // (A lab's knob moved the buttons inside a row of the same size: it says so by a resize.)
    const moved = () => placeHere(false);
    window.addEventListener('resize', moved);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', moved);
    };
  });
  const surface = pillSurface({
    get open() {
      return !!menu.open;
    },
    get picking() {
      return picking;
    },
    dismissMenu: () => menu.dismiss(),
  });

  /**
   * Undo and notes on a card right above the bar (UndoCard, ScOtX8Qb). Not a note while a task open
   * in place or the task sheet has the screen: MainApp's dock shows that one right above the card's
   * bottom row (an Undo waits above the bar, hidden with it, until the card closes: c1iH8zyZ).
   */
  const undoEntry = $derived.by(() => {
    const e = feedback.shown;
    if (!e) return null;
    // (Under the task sheet none: it waits, and a note shows over the sheet. Hidden with the bar
    // while a card is open in place, an Undo waits there.)
    if (feedback.phoneNav.sheet) return null;
    if (feedback.phoneNav.away && !e.undo) return null;
    return e;
  });
  /** Where a task the card speaks of went, if not in sight: its Follow opens that list */
  const follow = $derived(undoEntry ? showTarget(undoEntry.to, current, data.view.lists) : null);
  function followIt() {
    const to = undoEntry?.to;
    if (to) workspaceNav.follow(to);
  }

  /**
   * The on-screen keyboard is up: the page got shorter while a field had focus (app.html resizes
   * the page for the keyboard). Typing in a task open in place hides the buttons (layout.css); when the
   * field lets go, the keyboard still takes its time to go down, and the buttons wait for it
   * instead of showing on top of it meanwhile.
   */
  let keyboardUp = $state(false);
  $effect(() => {
    // window's, not svelte/reactivity/window's: read in the handler, not tracked by the effect
    let width = window.innerWidth;
    let full = innerHeight;
    const update = () => {
      // A turned phone starts over.
      if (window.innerWidth !== width) {
        width = window.innerWidth;
        full = 0;
      }
      full = Math.max(full, innerHeight);
      // Only the keyboard shrinks the page while something is typed in (not a smaller window).
      const typing = document.activeElement?.matches('input, textarea, [contenteditable="true"]');
      if (full - innerHeight <= 150) keyboardUp = false;
      else if (typing) keyboardUp = true;
    };
    addEventListener('resize', update);
    return () => removeEventListener('resize', update);
  });
  // The app, the keyboard over the page (holdOverlay: a task open in place, a sheet): the page
  // never resizes, so the app's word on the keyboard (its `ime` as it starts to move) says it
  // instead (kvTrJycN). Up once the keyboard has slid over the bar (gone at its start, it went
  // a moment before the keyboard got there), down as it starts to go (uncovering the bar).
  $effect(() => {
    const m = imeMotion.current;
    if (!keyboardOverlaid.current || !m) return;
    const typing = untrack(() =>
      document.activeElement?.matches('input, textarea, [contenteditable="true"]'),
    );
    if (m.top === null || !typing) {
      keyboardUp = false;
      return;
    }
    const t = setTimeout(() => (keyboardUp = true), Math.max(0, m.at + m.ms - performance.now()));
    return () => clearTimeout(t);
  });
  // The Undo button in the other corner makes way for the Inbox target, and hides with the keyboard.
  $effect(() => {
    feedback.phoneNav.dragging = !!add.drag;
    feedback.phoneNav.keyboard = keyboardUp;
    feedback.phoneNav.away = away;
    feedback.phoneNav.height = surface.rowHeight;
    feedback.hold('drag', !!add.drag);
    feedback.hold('keyboard', keyboardUp);
    // An Undo waits with the bar while a task open in place or the task sheet covers it
    // (c1iH8zyZ), its time too: else it ran out under a sheet left open after a move, and the
    // Undo and the way to the list never showed (bJcSv1Do). A note shows over them and runs.
    feedback.hold('covered', (away || feedback.phoneNav.sheet) && !!feedback.shown?.undo);
  });
  $effect(() => () => {
    feedback.phoneNav.dragging = false;
    feedback.phoneNav.keyboard = false;
    feedback.phoneNav.away = false;
    feedback.phoneNav.height = 0;
    feedback.hold('drag', false);
    feedback.hold('keyboard', false);
    feedback.hold('covered', false);
  });
  const add = addDrag({
    get tool() {
      return tool;
    },
    get droppable() {
      return droppable;
    },
    get notesOnly() {
      return workspaceNav.notesOnly;
    },
    onadd: () => onadd(),
    onaddat: (target, kind) => onaddat(target, kind),
    // Tasks only (in Habits + adds a habit anyway).
    get onhold() {
      if (tool !== 'tasks') return undefined;
      return () => {
        // (FFDjCKKn: the hold menu right above +, slid to and let go; its first hold may come
        // before its code has loaded: the sheet then.)
        if (holdMenu) return holdMenu.slide();
        kindsOpen = true;
        return { move() {}, up() {}, cancel: () => (kindsOpen = false) };
      };
    },
  });
  /**
   * The list's scroll button (JumpMenu) sits left of +: it steps out of + dragged's way, and
   * aside with the bar while a task is open in place (`away`, 2wG5UzbB)
   */
  const jumpAway = $derived(!!add.drag || !!add.landing || away);
  $effect(() => {
    const root = document.documentElement;
    root.toggleAttribute('data-jump-away', jumpAway);
    return () => root.removeAttribute('data-jump-away');
  });
  const { ghostOut } = add;
  // (The outline's code: a part of its own, there by the first drag.)
  $effect(() => {
    if (add.drag) void dropGhostPart.load().catch(() => {});
  });
  // (Gone mid-demo, turned to a desktop: it ends, its listeners with it.)
  $effect(() => () => add.endDemo());
  /** The drop outline's two landing spots, left to right */
  const ZONES = ['task', 'note'] as const;
  /** + over the habits above the tasks (xE8ETN9X), or among the Routines page's (YwdvASCZ): the
   * outline is one spot, a new routine's */
  const habitDrop = $derived(
    !!add.target &&
      ('habits' in add.target || 'routine' in add.target || 'routineCategory' in add.target),
  );
  /** (A notebook and the Notes view make notes alone: New note is the one spot, GiCPzQ4c.) */
  const zones = $derived(
    habitDrop ? (['habit'] as const) : workspaceNav.notesOnly ? (['note'] as const) : ZONES,
  );
  /** + held's kinds left out: Task where only notes are made, Routine in the Notes view */
  const holdOmits = $derived<('task' | 'habit')[]>([
    ...(workspaceNav.notesOnly ? (['task'] as const) : []),
    ...(workspaceNav.current === 'notes' ? (['habit'] as const) : []),
  ]);
  /** + held: what else it adds, from the bottom (phones have no other +, iDxDy60T) */
  let kindsOpen = $state(false);
  function addKind(kind: 'note' | 'habit') {
    kindsOpen = false;
    primeKeyboard();
    onaddkind(kind);
  }
  /** + held (FFDjCKKn): its menu, loaded in Tasks */
  let holdMenu = $state<{ slide(): HoldSlide; keys(e: KeyboardEvent): void; context(): void }>();
  let holdOpen = $state(false);
  const holdMenuCode = $derived(tool === 'tasks' ? import('./AddHoldMenu.svelte') : null);
  // (Gone, it's closed: back, it doesn't open at once.)
  $effect(() => {
    if (!holdMenuCode) holdOpen = false;
  });

  /**
   * Places' New and Arrange: sheets of their own, which stay when the card closes (opened once
   * the card has left its history entry, or going back from it would close them).
   */
  let newOpen = $state(false);
  let arrangeOpen = $state(false);
  const { lists: listActions } = getWorkspace();
  function create(what: 'list' | 'area' | 'filter') {
    // The sheet's name field gets the keyboard (it must open within the tap, except in the app:
    // there the sheet focuses it once it has slid in).
    if (what !== 'filter' && !keyboardOnFocus) primeKeyboard();
    newOpen = false;
    if (what === 'filter') listActions.creatingFilter = true;
    else {
      listActions.creatingArea = what === 'area';
      listActions.creating = true;
    }
  }

  /*
   * The bar (Ovy1Kd6n): Inbox · Today ·
   * + · Search · Browse. A slot opens its place at a tap (Today's again: Upcoming); held, its card
   * picks another; slid right, the places no slot opens take the bar. Search opens its card at a
   * tap (tapped again, Search itself), the list's sections in it; held, it picks its place too
   * (the third, iaCy6q3W); slid left, the recent lists take
   * the bar and the finger lets go on one. Browse opens the desktop's sidebar; slid left, the
   * list's sections take the bar.
   */
  const HOLD_MS = 420;
  /** A slot or Go to pressed: what the finger is doing with it */
  let bp: {
    id: number;
    which: 'go' | number | 'browse';
    x: number;
    y: number;
    mode: null | 'hold' | 'up' | 'recent' | 'moved';
    timer: ReturnType<typeof setTimeout> | undefined;
  } | null = null;
  /** Go to slid left: the recent lists in the bar, the one under the finger lit */
  let recentOpen = $state(false);
  /**
   * The one-time demo of dragging + (Z7WmLOS6): after the third task added by tapping it, once
   * the bar is back and nothing is open over the list, a moment later.
   */
  const demoCalm = $derived(
    add.demoDue &&
      tips.on &&
      // (The bar back, `away`: not cardBar itself, which a new task's closed card keeps set while
      // it stays built for the next one, so the demo never played on a phone writing new tasks
      // in place, jXzXN1xa. The card starts closing as `away` goes, and is gone well within the
      // wait below.)
      !keyboardUp &&
      !away &&
      !surface.batchBar &&
      !floatSearch?.lifted() &&
      !menu.open &&
      !menu.shown &&
      !recentOpen &&
      !picking &&
      !kindsOpen &&
      !newOpen &&
      !arrangeOpen &&
      !feedback.phoneNav.sheet &&
      !tips.current &&
      !add.drag,
  );
  $effect(() => {
    if (!demoCalm) return;
    const timer = setTimeout(() => void add.playDemo(), slowed(700));
    return () => clearTimeout(timer);
  });
  /**
   * Who opened the strip: Go to (slid left: the recent lists, left of it), Browse (slid left: the
   * list's sections) or a slot (slid right: the places no slot opens, right of it)
   */
  let stripFrom = $state<'go' | number | 'browse'>('go');
  /** Strips that open to the left of their button (Go to's recent lists, Browse's sections) */
  const stripLeftward = $derived(stripFrom === 'go' || stripFrom === 'browse');
  let stripLeft = $state(0);
  /**
   * Where the label above the thumb sits (its middle, from the bar's left): over the button pressed
   * at first, then over the lit item; it glides between them, for either strip.
   */
  let hotX = $state(0);
  let originX = 0;
  /** An element's middle from the bar's left, kept inside the bar's width (long names) */
  function labelAt(el: HTMLElement) {
    const bar = surface.barEl?.getBoundingClientRect();
    if (!bar) return 0;
    const r = el.getBoundingClientRect();
    return Math.min(Math.max((r.left + r.right) / 2 - bar.left, 72), bar.width - 72);
  }
  let recentHot = $state<string | null>(null);
  /** How many recent lists fit beside Go to (at least 3), and where the strip ends */
  let recentN = $state(3);
  let stripRight = $state(0);
  /**
   * More sections than fit beside Browse scroll in while the finger rests at either end of the
   * strip. The strip opens
   * against Browse, the last sections in sight and no fade on that side.
   */
  const stripItems = $derived(
    stripFrom === 'go'
      ? items.recentItems.slice(0, recentN)
      : stripFrom === 'browse'
        ? items.sectionItems
        : items.peekItems.slice(0, recentN),
  );
  /** Browse's sections scrolling: how far they've moved right (px), and how far they can */
  let stripScroll = $state(0);
  let stripMax = $state(0);
  let stripInner = $state<HTMLElement>();
  let scrollFrame = 0;
  let fingerX = 0;
  const scrolling = $derived(stripFrom === 'browse');
  /** Once the strip is laid out: how far it can scroll */
  async function measureStrip() {
    await settled();
    const outer = stripEl?.getBoundingClientRect();
    const first = stripInner?.firstElementChild?.getBoundingClientRect();
    if (!outer || !first) return;
    stripMax = Math.max(0, Math.ceil(outer.left - first.left) + 4);
  }
  /** The finger near the strip's far end (or back near Browse): it scrolls, faster the closer */
  function scrollStep() {
    scrollFrame = 0;
    if (!recentOpen || !scrolling || !stripEl) return;
    const r = stripEl.getBoundingClientRect();
    const ZONE = 40;
    let v = 0;
    if (fingerX < r.left + ZONE) v = ((r.left + ZONE - fingerX) / ZONE) * 7;
    else if (fingerX > r.right - ZONE && fingerX <= r.right)
      v = -((fingerX - (r.right - ZONE)) / ZONE) * 7;
    const next = Math.min(stripMax, Math.max(0, stripScroll + v));
    if (next !== stripScroll) {
      stripScroll = next;
      const hot = recentAt(fingerX);
      if (hot !== recentHot && hot) buzz();
      recentHot = hot;
      const chip = hot ? stripEl.querySelector<HTMLElement>(`[data-recent="${hot}"]`) : null;
      hotX = chip ? labelAt(chip) : originX;
    }
    if (v) scrollFrame = requestAnimationFrame(scrollStep);
  }
  const hotItem = $derived(stripItems.find((x) => x.id === recentHot) ?? null);
  let stripEl = $state<HTMLElement>();
  let goEl = $state<HTMLElement>();
  function showRecent(from: 'go' | 'browse' = 'go') {
    const el =
      from === 'go' ? goEl : surface.rowEl?.querySelector<HTMLElement>('[data-nav-button=places]');
    const row = surface.rowEl?.getBoundingClientRect();
    const at = el?.getBoundingClientRect();
    if (row && at) {
      stripRight = row.right - at.left + 4;
      recentN = Math.max(3, Math.floor((at.left - row.left - 14) / 64));
    }
    stripFrom = from;
    if (el) hotX = originX = labelAt(el);
    if (from === 'browse') {
      stripScroll = 0;
      stripMax = 0;
      void measureStrip();
    }
    recentHot = null;
    recentOpen = true;
    // (No buzz here: the press already ticked, and the first section or list lit ticks next.)
  }
  /** A slot slid right: the places no slot opens, from beside it to the bar's end */
  function showPlaces(i: number, slotEl: HTMLElement) {
    const row = surface.rowEl?.getBoundingClientRect();
    const at = slotEl.getBoundingClientRect();
    if (row) {
      stripLeft = at.right - row.left + 4;
      recentN = Math.max(1, Math.floor((row.right - at.right - 14) / 64));
    }
    stripFrom = i;
    hotX = originX = labelAt(slotEl);
    recentHot = null;
    recentOpen = true;
    buzz();
  }
  function recentAt(x: number) {
    const chips = stripEl ? [...stripEl.querySelectorAll<HTMLElement>('[data-recent]')] : [];
    if (!chips.length) return null;
    // (The one nearest the button pressed: Browse's sections end by it, in the list's order.)
    const first = (
      stripFrom === 'browse' ? chips[chips.length - 1]! : chips[0]!
    ).getBoundingClientRect();
    // (Still over Go to, or the slot: none yet.)
    if (stripLeftward ? x > first.right + 6 : x < first.left - 6) return null;
    // The chip whose middle is nearest the finger: in a gap that's a neighbour, never the far end
    // (it lit the last chip and buzzed twice).
    let best = chips[0]!;
    let far = Infinity;
    for (const c of chips) {
      const r = c.getBoundingClientRect();
      const d = Math.abs(x - (r.left + r.right) / 2);
      if (d < far) [best, far] = [c, d];
    }
    return best.dataset.recent ?? null;
  }
  function barDown(e: PointerEvent, which: 'go' | number | 'browse') {
    if (e.button !== 0 || add.drag) return;
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // A synthetic press: nothing to capture.
    }
    const start = { pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY };
    const b: NonNullable<typeof bp> = {
      id: e.pointerId,
      which,
      x: e.clientX,
      y: e.clientY,
      mode: null,
      timer: undefined,
    };
    // Search and Browse tick when pressed, as the bar's other buttons do.
    if (which === 'go' || which === 'browse') press();
    b.timer = setTimeout(() => {
      if (bp !== b || b.mode) return;
      b.mode = 'hold';
      // (Search is a place like the others, held its picker; its card has the list's sections)
      if (which === 'browse') menu.holdOpen('places', start);
      else {
        items.slotPicking =
          which === 'go'
            ? Math.max(
                0,
                items.slotItems.findIndex((x) => x.search),
              )
            : which;
        menu.holdOpen('slot', start);
      }
    }, HOLD_MS);
    bp = b;
  }
  function barMove(e: PointerEvent) {
    const b = bp;
    if (!b || b.id !== e.pointerId) return;
    const dx = e.clientX - b.x;
    const dy = e.clientY - b.y;
    if (!b.mode && Math.hypot(dx, dy) >= DRAG_PX) {
      clearTimeout(b.timer);
      if (b.which === 'go' && dx < 0 && Math.abs(dx) > Math.abs(dy)) {
        b.mode = 'recent';
        menu.closeMenu();
        showRecent();
      } else if (
        typeof b.which === 'number' &&
        dx > 0 &&
        Math.abs(dx) > Math.abs(dy) &&
        items.peekItems.length
      ) {
        b.mode = 'recent';
        menu.closeMenu();
        showPlaces(b.which, e.currentTarget as HTMLElement);
      } else if (
        b.which === 'browse' &&
        dx < 0 &&
        Math.abs(dx) > Math.abs(dy) &&
        items.sectionItems.length
      ) {
        b.mode = 'recent';
        menu.closeMenu();
        showRecent('browse');
      } else if ((b.which === 'go' || b.which === 'browse') && dy < 0) {
        b.mode = 'up';
        menu.holdOpen(b.which === 'go' ? 'go' : 'places', {
          pointerId: b.id,
          clientX: b.x,
          clientY: b.y,
        });
      } else b.mode = 'moved';
    }
    // Held a moment before sliding (its card already open): a slide left still takes the strip,
    // so a slower second try works like the first.
    if (
      b.mode === 'hold' &&
      (b.which === 'go' || (b.which === 'browse' && items.sectionItems.length)) &&
      dx <= -DRAG_PX &&
      Math.abs(dx) > Math.abs(dy) * 1.5
    ) {
      b.mode = 'recent';
      menu.menuCancel();
      menu.closeMenu();
      showRecent(b.which === 'go' ? 'go' : 'browse');
    }
    if (b.mode === 'recent' && scrolling) {
      fingerX = e.clientX;
      if (!scrollFrame) scrollFrame = requestAnimationFrame(scrollStep);
    }
    if (b.mode === 'recent') {
      const hot = recentAt(e.clientX);
      if (hot !== recentHot && hot) buzz();
      recentHot = hot;
      const chip = hot ? stripEl?.querySelector<HTMLElement>(`[data-recent="${hot}"]`) : null;
      hotX = chip ? labelAt(chip) : originX;
    } else if (b.mode === 'hold' || b.mode === 'up') menu.menuMove(e);
  }
  function barUp(e: PointerEvent) {
    const b = bp;
    if (!b || b.id !== e.pointerId) return;
    bp = null;
    clearTimeout(b.timer);
    if (b.mode === 'recent') {
      const hot = recentHot;
      const picked = stripItems.find((x) => x.id === hot);
      cancelAnimationFrame(scrollFrame);
      scrollFrame = 0;
      recentOpen = false;
      recentHot = null;
      if (!hot) return;
      if (stripFrom === 'go') menu.pick(hot);
      else picked?.run();
      return;
    }
    if (b.mode === 'hold' || b.mode === 'up') return menu.menuUp(e);
    if (!b.mode) tapBar(b.which, true);
  }
  function barCancel() {
    if (bp) clearTimeout(bp.timer);
    bp = null;
    cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
    recentOpen = false;
    recentHot = null;
    menu.menuCancel();
  }
  /** `pressed`: a finger's or the mouse's press, which ticked already (barDown) */
  function tapBar(which: 'go' | number | 'browse', pressed = false) {
    if (which === 'browse') {
      if (menu.open === 'places') menu.closeMenu();
      else void menu.openMenu('places');
      return;
    }
    if (which !== 'go') {
      // The place you're on, tapped while a card is open over it (Search, Browse): the card
      // closes and you stay. Today's again (Upcoming) is for a tap on Today itself.
      if (menu.open && items.slotItems[which]?.on) {
        menu.closeMenu();
        return;
      }
      menu.pick(`bar-slot:${which}`);
      return;
    }
    // (A press ticked already: one tick, not two; mjX6FMyu.)
    if (menu.open === 'go') menu.pick('search', pressed);
    else void menu.openMenu('go');
  }

  // The header's View sheet lives here: gone with the bar (a phone turned wide), it's closed, or
  // the next phone layout would open it by itself.
  $effect(() => () => (viewSheet.open = false));

  /** Browse's New: the card closes (and leaves its history entry), then the sheet opens */
  function createFromBrowse(what: 'list' | 'area' | 'filter') {
    if (what !== 'filter' && !keyboardOnFocus) primeKeyboard();
    void afterClose(() => {
      if (what === 'filter') listActions.creatingFilter = true;
      else {
        listActions.creatingArea = what === 'area';
        listActions.creating = true;
      }
    });
  }

  const fab =
    'pointer-events-auto flex touch-none items-center justify-center select-none [-webkit-touch-callout:none]';
</script>

{#snippet badge(n: number)}
  <span
    class={cn(
      'bg-primary text-primary-foreground min-w-5 shrink-0 rounded-full px-1.5 text-center text-micro leading-5 font-semibold tabular-nums',
      'pointer-events-none absolute top-0.5 right-1',
    )}
    data-testid="reminders-badge">{n > 99 ? '99+' : n}</span
  >
{/snippet}

<!-- A button of the bar: its icon and its name under it; while its card is open, lit. -->
<!-- Browse: the desktop's sidebar in a card; slid left, the list's sections take the bar. -->
{#snippet browseButton()}
  {@const on = menu.open === 'places' || menu.open === 'cell'}
  {@const stripOrigin = recentOpen && stripFrom === 'browse'}
  <button
    type="button"
    class={cn(
      'pill-side relative flex touch-none flex-col items-center justify-center select-none [-webkit-touch-callout:none]',
      'transition-[opacity,background-color] duration-(--motion-move) ease-(--ease-out)',
      menuMs,
      // (Open, it looks like the place you're in, the grey gliding to it)
      on && 'pill-here',
      menu.open && !on && 'opacity-60',
      // (+ dragged out: the bar's buttons go as fast as its shape does, not at a move's pace)
      (add.drag || add.landing) && 'pointer-events-none opacity-0 duration-(--motion-fade)',
      surface.batchBar && 'hidden',
      recentOpen && !stripOrigin && 'pointer-events-none opacity-0',
      stripOrigin && 'text-primary',
    )}
    aria-label={m.nav_browse()}
    aria-haspopup="menu"
    aria-expanded={on}
    data-testid="fab-places"
    data-nav-button="places"
    onpointerdown={(e) => barDown(e, 'browse')}
    onpointermove={barMove}
    onpointerup={barUp}
    onpointercancel={barCancel}
    oncontextmenu={(e) => e.preventDefault()}
    onclick={(e) => {
      // Keys (a press already did it).
      if (e.detail !== 0) return;
      tapBar('browse');
    }}
  >
    <!-- The icon stays when its card opens (lit), its name under it. -->
    <span class="pill-icon-box flex items-center">
      <!-- (One icon, wherever you are: the title row already says where; from the lab's icons.) -->
      <span class="pill-dip">
        <MenuIcon class="size-6" />
      </span>
      <!-- (Also while in Updates: the badge goes only when what it counts is seen, OrmvtmCK.) -->
      {#if missed}{@render badge(missed)}{/if}
      {#if !app.local && sync.current === 'error'}
        <!-- No Me in the bar: Browse carries the sync failure, as a dot. -->
        <span
          class="bg-destructive ring-popover pointer-events-none absolute top-2 left-[calc(50%+0.5rem)] size-2.5 rounded-full ring-2"
          aria-hidden="true"
          data-testid="browse-sync-dot"
        ></span>
      {/if}
    </span>
    <span class="pill-label">{m.nav_browse()}</span>
  </button>
{/snippet}

<!-- The slot bar: a slot, its place's icon and name; held, its card picks another place. -->
{#snippet slot(item: Item, i: number)}
  {@const picking = menu.open === 'slot' && items.slotPicking === i}
  <button
    type="button"
    class={cn(
      'pill-side relative flex touch-none flex-col items-center justify-center select-none [-webkit-touch-callout:none]',
      'transition-[opacity,background-color] duration-(--motion-move) ease-(--ease-out)',
      menuMs,
      picking && 'bg-accent',
      // (Slid: lit without a fill, like the strip's own buttons)
      recentOpen && stripFrom === i && 'text-primary',
      menu.open && !picking && 'opacity-60',
      // (Where you are: ink, with a soft background behind its icon; no orange, no underline, Z7WmLOS6)
      hereKey === `slot-${i}` && 'pill-here',
      // (+ dragged out: the bar's buttons go as fast as its shape does, not at a move's pace)
      (add.drag || add.landing) && 'pointer-events-none opacity-0 duration-(--motion-fade)',
      surface.batchBar && 'hidden',
      recentOpen && stripFrom !== i && 'pointer-events-none opacity-0',
    )}
    aria-label={item.label}
    aria-current={item.on ? 'page' : undefined}
    data-testid="fab-slot-{i}"
    data-nav-button="slot-{i}"
    data-value={items.placeValues[i]}
    data-inbox={item.list?.inbox || undefined}
    data-list-id={item.listId}
    onpointerdown={(e) => barDown(e, i)}
    onpointermove={barMove}
    onpointerup={barUp}
    onpointercancel={barCancel}
    oncontextmenu={(e) => e.preventDefault()}
    onclick={(e) => {
      if (e.detail === 0) tapBar(i);
    }}
  >
    <!-- (Without their colours, as the desktop's sidebar draws them) -->
    <span class="pill-icon-box flex items-center" data-testid={item.on ? 'slot-here' : undefined}>
      <span class="pill-dip">
        {#if item.list}
          <ListIcon list={{ ...item.list, color: null }} />
        {:else if item.icon}
          <item.icon />
        {/if}
      </span>
    </span>
    <span class="pill-label max-w-full truncate px-1">{item.label}</span>
  </button>
{/snippet}

<!-- The slot bar's Go to, named Search; it works as Go to for now. -->
{#snippet goButton()}
  {@const searching = menu.open === 'go'}
  {@const on = searching}
  {@const picking = menu.open === 'slot' && !!items.slotItems[items.slotPicking]?.search}
  <button
    bind:this={goEl}
    type="button"
    class={cn(
      'pill-side relative flex touch-none flex-col items-center justify-center select-none [-webkit-touch-callout:none]',
      'transition-[opacity,background-color] duration-(--motion-move) ease-(--ease-out)',
      menuMs,
      // (Open, it looks like the place you're in, the grey gliding to it)
      on && 'pill-here',
      // (Held, its place picker open, lit as a held place is)
      picking && 'bg-accent',
      recentOpen && stripFrom === 'go' && 'text-primary',
      menu.open && !on && !picking && 'opacity-60',
      // (+ dragged out: the bar's buttons go as fast as its shape does, not at a move's pace)
      (add.drag || add.landing) && 'pointer-events-none opacity-0 duration-(--motion-fade)',
      surface.batchBar && 'hidden',
      recentOpen && stripFrom !== 'go' && 'pointer-events-none opacity-0',
    )}
    aria-label={m.view_search()}
    aria-haspopup="menu"
    aria-expanded={searching}
    data-testid="fab-go"
    data-nav-button="go"
    onpointerdown={(e) => barDown(e, 'go')}
    onpointermove={barMove}
    onpointerup={barUp}
    onpointercancel={barCancel}
    oncontextmenu={(e) => e.preventDefault()}
    onclick={(e) => {
      if (e.detail === 0) tapBar('go');
    }}
  >
    <span class="pill-icon-box flex items-center">
      <span class="pill-dip"><Search class="size-6" /></span>
    </span>
    <span class="pill-label">{m.view_search()}</span>
  </button>
{/snippet}

<!-- + is followed by the window, not only by its capture: Android's WebView can drop a pointer
     capture mid-press, and its moves and lift then go elsewhere, which left + stuck mid-drag with
     nothing added (lJpkbOZ4). In the capture phase, so nothing under the finger can stop them. -->
<svelte:window
  onkeydown={(e) => {
    if (e.key === 'Escape' && menu.open) menu.closeMenu();
  }}
  onpointermovecapture={add.addMove}
  onpointerupcapture={add.addUp}
  onpointercancelcapture={add.addCancel}
/>

<!-- A tap beside the menu closes it (only a finger sliding up from the bar picks by height).
     Handed over to a sheet (Search), it fades as the sheet's shade comes, on the sheet's time.
     Kept, see-through while no card is up, its fade a CSS transition the compositor plays (only
     `opacity`: a `visibility` one is played on the main thread): a Svelte `fade` read its styles in
     the tap that opened the card (12–25 ms at 4×, yuIfXSys). -->
<button
  type="button"
  class={cn(
    'fixed inset-0 z-(--z-dock) bg-scrim/60 transition-opacity ease-out',
    !menu.shaded && 'pointer-events-none opacity-0',
  )}
  style:transition-duration="{menu.shaded || !menu.handed ? MENU.ms : MOTION.sheet}ms"
  aria-label={m.close_details()}
  tabindex={menu.shaded ? undefined : -1}
  aria-hidden={menu.shaded ? undefined : 'true'}
  data-testid={menu.shaded ? 'nav-scrim' : undefined}
  bind:this={menu.scrimEl}
  onclick={() => menu.closeMenu()}
></button>

<FloatSearch
  bind:this={floatSearch}
  {items}
  {view}
  onselect={(id) => onselect(id)}
  onopentask={(task) => onopentask(task)}
/>

<!-- Where a task dragged in with + would go: a task still to be written, between the rows, as two
     landing spots side by side (t7gbqbHx): New task, and a narrower Note on the right; the
     one under the finger is lit, and letting go there adds that kind. Under the Inbox target,
     which stays readable over the list. -->
{#if dropGhostPart.current}<dropGhostPart.current
    room={add.room}
    spots={zones.map((zone) => ({
      key: zone,
      label: zone === 'note' ? m.add_kind_note() : zone === 'habit' ? m.habit_new() : m.new_task(),
      on: zone === 'habit' || (zone === 'note') === add.note,
      testid: `add-drop-${zone}`,
      basis: zone === 'task' ? `calc(${TASK_SHARE * 100}% - ${SPOT_GAP / 2}px)` : undefined,
    }))}
    mark={kindMark}
    {ghostOut}
    testid="add-drop-line"
    data-note={add.note || undefined}
    data-habit={habitDrop || undefined}
  />{/if}

<!-- While + is dragged: the Inbox by the bottom left corner, lit while it's over it. Let go
     where it started (or anywhere without a place), + goes back. -->
{#if add.drag && inboxId}
  {@const on = !!add.target && 'inbox' in add.target}
  <div
    in:motionIn={{
      preset: {
        away: { ...REST, opacity: 0, sx: 0.85, sy: 0.85 },
        inMs: reducedMotion() ? 0 : MOTION.move,
        outMs: MOTION.popOut,
        curve: CURVES.out,
      },
      reduced: false,
      delay: 60,
    }}
    out:motionOut={{
      preset: {
        away: { ...REST, opacity: 0 },
        inMs: MOTION.move,
        outMs: MOTION.popOut,
        curve: CURVES.out,
        // (Svelte's `fade` it was: linear.)
        outCurve: CURVES.linear,
      },
      reduced: false,
    }}
    class="add-drop-inbox-at pointer-events-none fixed left-1/2 z-(--z-overlay) flex -translate-x-1/2 gap-3"
  >
    <div
      class={cn(
        // Hit-tested while + is held (the press stays with +, so it takes no taps).
        'pointer-events-auto flex h-14 items-center gap-2 rounded-full border px-4 text-sm font-semibold shadow-md transition-colors',
        on
          ? 'bg-primary text-primary-foreground border-primary'
          : 'bg-popover text-popover-foreground',
      )}
      data-add-drop="inbox"
      data-testid="add-drop-inbox"
    >
      <Inbox class="size-5" />
      {m.list_inbox()}
    </div>
  </div>
{/if}

<nav
  class={cn(
    'pointer-events-none fixed inset-x-0 bottom-[max(var(--pill-bottom,22px),calc(env(safe-area-inset-bottom)+0.75rem))] z-(--z-overlay) flex justify-center px-3 [view-transition-name:mobile-nav]',
    // A task dragged: Quick edit takes the pill's place.
    taskDrag.dragging && !taskDrag.columnIds && !!taskDrag.dragSource && 'opacity-0',
  )}
  aria-label={m.nav_main()}
  use:fadeFollow={taskDrag.dragging && !taskDrag.columnIds && !!taskDrag.dragSource}
  data-fabs
  data-pill-plus
  data-card-open={away || undefined}
  data-batch-bar={surface.batchBar || undefined}
>
  <!-- Typing (a sheet's field): it fades out of the way of the sheet coming up. A task open in
       place: it sinks and fades away, and rises back as the card closes (`away`). -->
  <div
    class={cn(
      // (The list's width, 12 px from the window's edges, Z7WmLOS6)
      'pill-away pointer-events-auto relative w-full',
      away && 'translate-y-4',
      (keyboardUp || away || floatSearch?.lifted()) && 'pointer-events-none invisible opacity-0',
    )}
    data-away={away || undefined}
    data-keyboard={keyboardUp || undefined}
    data-search-lifted={floatSearch?.lifted() || undefined}
    style:--card-radius="{MENU.radius}px"
    bind:this={surface.barEl}
    data-testid="nav-bar"
    data-card={menu.open || menu.shown ? '' : undefined}
    data-add-demo={add.demoing || undefined}
    data-unseen-motion
  >
    <!-- The bar's surface: the pill at rest, the open menu's card (the items inside it, so it
         uncovers them as it grows and covers them as it shrinks). One element all along.
         Laid out in a box that holds where it is and where it goes,
         clipped to its shape; its edge is a layer under it, its shadow the box's. The box is
         sized in the layout but moved by `translate`: its top-left stays put, so a shape change
         that no tap started isn't a layout shift (8flN8qv7). -->
    <!-- (Faded away while + is dragged, its glass with it: under that opacity a blur sees only
         the pill, the screenshots' blurBlocked.) -->
    {#if recentOpen}
      <!-- What the strip holds, above the bar at its far end (the thumb covers the bar itself); once the finger is over one, that one, above it, whole, like a
           keyboard's key popping up over the thumb. -->
      <div
        class={cn(
          'surface-float rounded-pill pointer-events-none absolute bottom-full mb-2 flex max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-1.5 px-3 py-1 font-semibold whitespace-nowrap',
          // motion-exception: the label's x follows the finger via `left` (its translate is the -50% centring)
          'transition-[left] duration-(--motion-pop) ease-(--ease-out)',
          hotItem ? 'text-foreground text-sm' : 'text-muted-foreground text-xs',
        )}
        style:left="{hotX}px"
        data-testid="nav-strip-label"
        in:motionIn={fadeMotion}
        out:motionOut={fadeMotion}
      >
        {#if hotItem}
          {#if hotItem.list}
            <ListIcon list={{ ...hotItem.list, color: null }} class="size-4.5" />
          {:else if hotItem.icon}
            <hotItem.icon class="size-4.5" />
          {:else}
            <Rows3 class="size-4.5" />
          {/if}
          <span class="truncate">{hotItem.label}</span>
          {#if !hotItem.list && !hotItem.icon}
            <span class="text-muted-foreground text-xs tabular-nums">{hotItem.count ?? 0}</span>
          {/if}
        {:else}
          {stripFrom === 'go'
            ? m.nav_strip_recent()
            : stripFrom === 'browse'
              ? m.nav_strip_sections()
              : m.nav_strip_quick()}
        {/if}
      </div>
    {/if}
    <UndoCard
      entry={undoEntry}
      {follow}
      section={!!follow && follow.list.id === current}
      hidden={!!menu.open || !!menu.shown || recentOpen || !!add.drag || !!add.landing}
      onfollow={followIt}
    />
    <!-- +'s shadow, drawn under the pill's shape as the pill's own is, so neither
         shadow falls on the other's surface (+ itself has none while it rests). -->
    <div
      class={cn(
        'plus-shadow pointer-events-none absolute rounded-full transition-opacity duration-(--motion-move)',
        (menu.open || recentOpen || add.drag || add.landing || surface.batchBar) && 'opacity-0',
      )}
      aria-hidden="true"
    ></div>
    <!-- The shadow and the shape, moved together while the card is pulled down (lib/mobile-nav/
         pill's pullEl). -->
    <div bind:this={surface.pullEl} class="pill-pull absolute inset-0">
      <!-- The bar's shadow: laid out as the shape, it grows and shrinks with it (lib/mobile-nav/
         pill's shadowEl). -->
      <div
        bind:this={surface.shadowEl}
        use:fadeFollow={add.drag || add.landing}
        class={cn(
          'pill-shadow pointer-events-none absolute inset-0 rounded-full',
          (add.drag || add.landing) && 'opacity-0',
        )}
        data-faded={add.drag || add.landing || undefined}
        aria-hidden="true"
      ></div>
      <div
        bind:this={surface.shapeEl}
        class={cn(
          'pill-shape absolute top-0 left-0 transition-opacity duration-(--motion-fade)',
          (add.drag || add.landing) && 'opacity-0',
        )}
        data-faded={add.drag || add.landing || undefined}
        style:width="calc(100% + {surface.box.l + surface.box.r}px)"
        style:height="calc(100% + {surface.box.t + surface.box.b}px)"
        style:translate="{-surface.box.l}px {-surface.box.t}px"
        data-rest={(!surface.box.l && !surface.box.t && !surface.box.r && !surface.box.b) ||
          undefined}
        data-landed={surface.landed || undefined}
        style:--pill-r="{surface.box.radius}px"
      >
        <div bind:this={surface.rimEl} class="pill-rim absolute inset-0"></div>
        <div bind:this={surface.edgeEl} class="pill-edge absolute inset-0"></div>
        <div
          bind:this={surface.surfaceEl}
          class="pill-surface-clip text-popover-foreground absolute inset-0 overflow-hidden"
          data-nav-surface
        >
          <MobileNavMenu
            {menu}
            {items}
            {surface}
            {tool}
            {current}
            {view}
            onnew={() => void afterClose(() => (newOpen = true))}
            onarrange={() => void afterClose(() => (arrangeOpen = true))}
            oncreate={createFromBrowse}
            {missed}
          />
        </div>
      </div>
    </div>

    <div
      class="pill-row relative flex items-center"
      {@attach fitBarLabels}
      bind:this={surface.rowEl}
      bind:offsetHeight={surface.rowHeight}
    >
      <!-- The open item's grey, under the buttons, gliding between them (placeHere) -->
      <div
        bind:this={hereEl}
        class={cn(
          'pill-here-glide pointer-events-none absolute top-0 left-0',
          (surface.batchBar || recentOpen || add.drag || add.landing) && 'invisible',
          hereDimmed && 'pill-here-dim',
        )}
        data-shown="false"
        aria-hidden="true"
        data-testid="pill-here-glide"
      ></div>
      <!-- Tasks picked: the batch bar's buttons; the bar's own wait hidden meanwhile. -->
      {#if surface.batchBar}<SelectionBar inPill />{/if}
      {#each items.slotItems.slice(0, 2) as item, i (item.id)}
        {#if item.search}{@render goButton()}{:else}{@render slot(item, i)}{/if}
      {/each}

      <!-- While dragged + follows the finger; where it was, a Cancel target of the same shape
           (let go there, nothing is added), lit while it's over it. -->
      <div
        class={cn(
          'pill-fab-slot relative',
          // (Its layer is a stacking context: dragged, + rides over the buttons after it only so.)
          add.drag && 'z-10',
          // (An open card reaches up under it: its items take the taps there, not + faded out)
          (menu.open || recentOpen) && 'pointer-events-none',
          surface.batchBar && 'hidden',
        )}
        bind:this={add.fabSlotEl}
      >
        {#if add.drag}
          <div
            in:motionIn={{
              preset: { ...fadeMotion.preset, inMs: MOTION.move, outMs: MOTION.popOut },
              reduced: false,
            }}
            out:motionOut={{
              preset: { ...fadeMotion.preset, inMs: MOTION.move, outMs: MOTION.popOut },
              reduced: false,
            }}
            class={cn(
              'pill-fab-cancel absolute inset-0 flex items-center justify-center transition-colors',
              add.atHome
                ? 'bg-foreground text-background shadow-md'
                : 'bg-muted text-muted-foreground shadow-sm',
            )}
            data-testid="add-drop-cancel"
            data-active={add.atHome || undefined}
            aria-hidden="true"
          >
            <X class="size-6" />
          </div>
        {/if}
        <button
          bind:this={add.fabEl}
          type="button"
          class={cn(
            fab,
            // (The brand's solid, lit from above, Z7WmLOS6)
            'pill-fab relative ease-out',
            // (Its scale by Web Animations only, `fabScale`.)
            'transition-[box-shadow,opacity] duration-(--motion-move)',
            menuMs,
            add.drag ? 'pill-fab-lifted z-10 scale-108' : add.pressed && 'pill-fab-pressed',
            menu.open && 'pointer-events-none opacity-0',
            recentOpen && 'pointer-events-none opacity-0',
          )}
          aria-label={tool === 'habits' ? m.habit_new() : m.add_task()}
          data-testid="fab-add"
          onpointerdown={add.addDown}
          onlostpointercapture={add.addLostCapture}
          aria-haspopup={holdMenu ? 'menu' : undefined}
          aria-expanded={holdMenu ? holdOpen : undefined}
          oncontextmenu={(e) => {
            e.preventDefault();
            // (A screen reader's long press: the hold's picks, as buttons; not mid-drag)
            if (!add.drag) holdMenu?.context();
          }}
          onkeydown={(e) => holdMenu?.keys(e)}
          onclick={add.addClick}
        >
          <!-- Over the New note spot it's a note that would be let go (t7gbqbHx). -->
          {#if add.note}
            <StickyNote class="pill-fab-icon shrink-0" />
          {:else if habitDrop}
            <Repeat class="pill-fab-icon shrink-0" />
          {:else}
            <Plus class="pill-fab-icon shrink-0" />
          {/if}
        </button>
      </div>

      <!-- The third and fourth places (Search and Routines unless others were picked) -->
      {#each items.slotItems.slice(2) as item, i (item.id)}
        {#if item.search}{@render goButton()}{:else}{@render slot(item, 2 + i)}{/if}
      {/each}
      {@render browseButton()}
      {#if recentOpen}
        <!-- Go to slid left: the recent lists; a slot slid right: the places no slot opens. The
               nearest by the finger. -->
        <div
          bind:this={stripEl}
          class={cn('absolute inset-y-1 overflow-hidden', stripLeftward ? 'left-2.5' : 'right-2.5')}
          style:mask-image={scrolling && stripMax
            ? `linear-gradient(to right, ${stripScroll < stripMax ? 'transparent, black 2.5rem' : 'black, black'}, black calc(100% - 2.5rem), ${stripScroll > 0 ? 'transparent' : 'black'})`
            : undefined}
          style:right={stripLeftward ? `${stripRight}px` : undefined}
          style:left={stripLeftward ? undefined : `${stripLeft}px`}
          data-testid={stripFrom === 'go'
            ? 'nav-recent-strip'
            : stripFrom === 'browse'
              ? 'nav-sections-strip'
              : 'nav-places-strip'}
          in:motionIn={fadeMotion}
          out:motionOut={fadeMotion}
        >
          <div
            bind:this={stripInner}
            class={cn(
              'flex h-full w-full gap-0.5',
              stripFrom === 'browse'
                ? 'flex-row justify-end'
                : stripLeftward
                  ? 'flex-row-reverse'
                  : 'flex-row',
            )}
            style:translate={scrolling ? `${stripScroll}px 0` : undefined}
          >
            <!-- (Like the bar's own buttons, without colours; the one under the finger lit like a
                 slot you're on: the brand's colour and the short line. Out of the button pressed,
                 one after another.) -->
            {#each stripItems as item, n (item.id)}
              {@const hot = recentHot === item.id}
              <div
                class={cn(
                  'relative flex h-full w-16 min-w-0 flex-col items-center justify-center gap-0.5 transition-colors duration-(--motion-fade)',
                  scrolling ? 'shrink-0' : 'shrink',
                  hot && 'text-primary',
                )}
                data-recent={item.id}
                data-hot={hot || undefined}
                in:motionIn={{
                  preset: {
                    away: {
                      ...REST,
                      opacity: 0,
                      tx:
                        (stripLeftward ? 1 : -1) *
                        (24 + (stripFrom === 'browse' ? stripItems.length - 1 - n : n) * 16),
                    },
                    inMs: MOTION.move,
                    outMs: MOTION.move,
                    curve: CURVES.out,
                    // (Svelte's `fly` with `cubicOut` it was, both ways.)
                    outCurve: CURVES.out,
                  },
                  reduced: false,
                  delay: (stripFrom === 'browse' ? stripItems.length - 1 - n : n) * 35,
                }}
              >
                <span class="pill-icon-box flex items-center">
                  {#if item.list}
                    <ListIcon list={{ ...item.list, color: null }} class="size-6" />
                  {:else if item.icon}
                    <item.icon class="size-6" />
                  {:else}
                    <!-- (A section: its icon, how many open tasks it holds small on its corner) -->
                    <span class="relative flex">
                      <Rows3 class="size-6" />
                      <span
                        class="bg-popover text-muted-foreground rounded-pill absolute -top-1.5 -right-2.5 min-w-4 px-0.5 text-center text-tiny leading-4 font-semibold tabular-nums"
                        >{item.count ?? 0}</span
                      >
                    </span>
                  {/if}
                </span>
                <span class="pill-label max-w-full truncate px-0.5">{item.label}</span>
                {#if hot}
                  <span
                    class="bg-primary pointer-events-none absolute bottom-0.5 left-1/2 h-[3px] w-4 -translate-x-1/2 rounded-full"
                    aria-hidden="true"
                  ></span>
                {/if}
              </div>
            {/each}
          </div>
        </div>
      {/if}
    </div>
    <!-- (Undo is the card above the bar, UndoCard; a note over a card is MainApp's dock.) -->
  </div>
</nav>

{#if holdMenuCode}
  {#await holdMenuCode then { default: AddHoldMenu }}
    <AddHoldMenu
      bind:this={holdMenu}
      bind:open={holdOpen}
      plus={add.fabEl}
      mark={kindMark}
      label={m.header_add()}
      closeLabel={m.close_details()}
      kindLabel={(k) =>
        k === 'task' ? m.add_kind_task() : k === 'note' ? m.add_kind_note() : m.add_kind_habit()}
      hint={droppable && !tips.seen('add-drag') ? m.add_drag_hint() : null}
      section={listActions.addsSection ? m.add_kind_section() : null}
      omit={holdOmits}
      onpick={(kind, at) => {
        if (kind === 'task') add.addTask(at);
        // (As the list's sheet and the header's Add add one: at the list's end, its name to type.)
        else if (kind === 'section') void listActions.addSection();
        else if (kind !== 'ask') addKind(kind);
      }}
    />
  {:catch}
    <!-- (Its code didn't load, offline after a release: holding + opens the sheet.) -->
  {/await}
{/if}

<!-- A kind's mark as a list row has it: the drop outline's spots, + held's menu (FFDjCKKn) -->
{#snippet kindMark(kind: string)}
  {#if kind === 'section'}
    <SectionIcon class="size-4 {ROW_NOTE_MARK}" aria-hidden="true" />
  {:else if kind === 'note'}
    <NoteMark class={ROW_NOTE_MARK} />
  {:else if kind === 'habit'}
    <Repeat class="size-4 {ROW_NOTE_MARK}" aria-hidden="true" />
  {:else}
    <Checkbox class={cn(TASK_CHECKBOX, ROW_CHECKBOX)} tabindex={-1} aria-hidden="true" />
  {/if}
{/snippet}

<SheetMenu bind:open={kindsOpen} title={m.header_add()} testid="fab-kinds">
  {#if droppable && !tips.seen('add-drag')}
    <!-- + held: that it can also be dragged, where it adds (
         jXzXN1xa): only where a drag finds its place (a list, not Today or a filter), gone once
         + has been dragged. Part of the sheet, not a tip: shown with tips off too. -->
    <p class="text-muted-foreground px-3 pb-2 text-meta" data-testid="add-drag-hint">
      {m.add_drag_hint()}
    </p>
  {/if}
  <SheetMenuItem testid="fab-add-note" onclick={() => addKind('note')}>
    {#snippet icon()}<StickyNote />{/snippet}
    {m.add_kind_note()}
  </SheetMenuItem>
  {#if !holdOmits.includes('habit')}
    <SheetMenuItem testid="fab-add-habit" onclick={() => addKind('habit')}>
      {#snippet icon()}<Repeat />{/snippet}
      {m.add_kind_habit()}
    </SheetMenuItem>
  {/if}
</SheetMenu>

<SheetMenu bind:open={newOpen} title={m.sidebar_new()} testid="new-sheet">
  <!-- The desktop New's rows, in its order: Area, List, Filter, no hairlines (zmhqYSSn; a board
       or notebook is picked in the New list dialog) -->
  <SheetMenuItem testid="new-area" onclick={() => create('area')}>
    {#snippet icon()}<Layers />{/snippet}
    {m.new_area()}
  </SheetMenuItem>
  <SheetMenuItem testid="new-list" onclick={() => create('list')}>
    {#snippet icon()}<ListIcon
        list={{ icon: null, color: null, inbox: false }}
        class="text-muted-foreground size-5!"
      />{/snippet}
    {m.new_list()}
  </SheetMenuItem>
  <SheetMenuItem testid="new-filter" onclick={() => create('filter')}>
    {#snippet icon()}<ListFilter />{/snippet}
    {m.new_filter()}
  </SheetMenuItem>
</SheetMenu>

<ArrangeSheet bind:open={arrangeOpen} {view} />

<ViewSheet
  bind:open={viewSheet.open}
  tasks={tool === 'tasks'}
  routines={tool === 'habits' ? { table: workspaceShell.habitsMode === 'table' } : null}
  title={tool === 'tasks'
    ? workspaceNav.list
      ? workspaceNav.list.name || m.untitled()
      : m.view_options()
    : (items.toolItems.find((t) => t.on)?.label ?? '')}
  items={items.viewMenuItems}
/>

<style>
  /* The pill's look: CSS variables, so /dev/pill-plus can try other values on the real thing. The
     fallbacks are the bar as it ships (the lab's "As built"). */
  /* The surface's look on its layers (no border or shadow to clip away). "Quiet solid" (fJcu4Nzj): lit from above, an edge brighter at the top, the
     bottom shaded a touch; dark: the top glows a little instead. The open card goes back to the
     plain popover colour. BatchBar has the same material. No filter on the shape (it changes every
     frame of a morph, and a drop-shadow is filtered anew each frame: pCn30Zj7): the shadow is its
     own layer (.pill-shadow); the hairline and the near shadow are the rim, a layer clipped along
     with the others. */
  .pill-rim {
    background: linear-gradient(to bottom, rgb(0 0 0 / 0.07), rgb(0 0 0 / 0.09));
  }
  .pill-edge {
    background: linear-gradient(to bottom, oklch(1 0 0), oklch(0.96 0 0));
  }
  .pill-surface-clip {
    --pill-fill: color-mix(in oklab, var(--popover) var(--pill-opacity, 100%), transparent);
    background: linear-gradient(
      to top,
      color-mix(
        in oklab,
        color-mix(in oklab, var(--muted) 45%, var(--popover)) var(--pill-opacity, 100%),
        transparent
      ),
      var(--pill-fill) 36px
    );
  }
  /* (Dark: a black hairline on a near-black page isn't seen; the edge's glow draws the pill.) */
  :global(.dark) .pill-rim {
    display: none;
  }
  :global(.dark) .pill-edge {
    background: linear-gradient(to bottom, oklch(1 0 0 / 0.14), oklch(1 0 0 / 0.05));
  }
  :global(.dark) .pill-surface-clip {
    background: linear-gradient(
      to bottom,
      color-mix(
        in oklab,
        color-mix(in oklab, var(--popover), white 3%) var(--pill-opacity, 100%),
        transparent
      ),
      var(--pill-fill) 36px
    );
  }
  [data-testid='nav-bar'][data-card] .pill-surface-clip {
    background: var(--pill-fill);
  }
  /* Stepping aside (a card open in place, the keyboard up) and back: opacity on a straight line,
     so no frame takes more than its share of it (an eased fade lost half of it in its first frame,
     a flash to motion:check); the sink on the app's curve. */
  /* Hidden (`invisible`) only once it has faded out, and shown at once as it comes back: a
     transition of visibility in the change itself keeps the fade and the sink on the main thread
     (Chrome composites no animation of an element that starts unseen; EgLKdD4K). */
  .pill-away {
    transition:
      opacity var(--motion-pop) linear,
      translate var(--motion-pop) var(--ease-out);
  }
  /* The list moving under a finger (lib/scroll-chrome.ts, Te60Nzzu): the pill and + step back,
     mostly see-through, as the header's pill does (islands.css), and come back once the finger's up. Not
     the Undo card over them. */
  .pill-pull,
  .pill-row {
    transition: opacity 160ms linear;
  }
  :global(html[data-glass-phone][data-chrome-moving])
    .pill-away:not([data-card])
    > :is(.pill-pull, .pill-row, .plus-shadow:not(:global(.opacity-0))) {
    opacity: 0.4;
    transition: opacity 90ms linear;
  }
  .pill-away:global(.invisible) {
    transition:
      opacity var(--motion-pop) linear,
      translate var(--motion-pop) var(--ease-out),
      visibility 0s var(--motion-pop);
  }
  /* The keyboard came up: the page got shorter by it at once, which took the bar from the screen's
     bottom to the keyboard's top. It's gone in that same frame, not fading there for 160 ms over the
     list (YHRwKuaI). It comes back with its fade once the keyboard
     has gone (the transition is back in the same change). */
  .pill-away[data-keyboard],
  /* The floating search lifted off it: gone in that frame too. Fading, its glass showed through
     the search's for a few frames and the card lit up. */
  .pill-away[data-search-lifted] {
    transition: none;
  }
  .pill-row {
    padding: var(--pill-pad, 5px) var(--pill-pad-x, 15px);
    gap: var(--pill-gap, 0px);
  }
  /* Names under the icons; an open button lit in the accent, as wide as its name. The buttons
     share the bar's width (it spans the list's). Idle ones grey, their names small and grey; the
     open tab ink (Z7WmLOS6). */
  .pill-side {
    flex: 1 1 var(--pill-side-w, 62px);
    min-width: 0;
    gap: var(--pill-label-gap, 1px);
    height: var(--pill-side-h, 56px);
    border-radius: var(--pill-side-radius, 24px);
  }
  /* (Not over the strip's lit origin, text-primary: scoped CSS beats the utilities' layer.) */
  .pill-side:not(.pill-here):not(:global(.text-primary)) {
    color: color-mix(in oklab, var(--foreground) 65%, var(--popover));
  }
  :global(.dark) .pill-side:not(.pill-here):not(:global(.text-primary)) {
    color: color-mix(in oklab, var(--foreground) 80%, var(--popover));
  }
  .pill-side.pill-here {
    color: var(--foreground);
  }
  /* The 5-tab bar (eL4NR16K, the pick in /dev/bar5): the four places and Browse in the
     pill, 22 px from the screen's sides and bottom; + a round button floating above the pill's
     right end, its right edge on the pill's (22 px from the screen's), --plus-lift above it.
     (Before, qmIbds9u: + the pill's height to its right.) */
  /* (The --pp-* knobs are /dev/pill-plus's sliders. + takes one size for its width and height,
     so it stays a circle.) */
  nav[data-pill-plus] {
    --plus-size: var(--pp-plus-size, 60px);
    /* (The undo card is as tall as + and as far over the pill, UndoCard) */
    --plus-lift: 13px;
    /* The pill's height */
    --pill-h: calc(var(--pill-side-h, 56px) + 2 * var(--pill-pad, 5px));
    --plus-gap: var(--pp-plus-gap, 12px);
    /* (Below 0 px between buttons they overlap by --pp-squeeze, the ends padded by as much again,
       so the end buttons keep their distance to the pill's ends.) */
    --pill-pad-x: calc(var(--pp-pad-x, var(--pill-pad, 5px)) - var(--pp-squeeze, -8px) / 2);
    padding-inline: var(--pp-edge, 22px);
  }
  nav[data-pill-plus] .pill-fab-slot {
    position: absolute;
    bottom: calc(100% + var(--plus-lift));
    right: 0;
    width: var(--plus-size);
    height: var(--plus-size);
    margin: 0;
  }
  nav[data-pill-plus] .pill-fab,
  nav[data-pill-plus] .pill-fab-slot > :global(.pill-fab-cancel) {
    width: var(--plus-size);
    height: var(--plus-size);
    border-radius: 999px;
  }
  /* (One shadow for both, each on a layer under both surfaces: .pill-shadow and .plus-shadow) */
  nav[data-pill-plus] {
    /* The shadow under both: --shadow-float's (light 0.12/0.11, dark 0.45/0.27), its strength,
       distance and softness the lab's knobs. */
    --pp-a1: 0.12;
    --pp-a2: 0.11;
    --pp-blur-base: 24px;
    --island-shadow:
      0 1px 2px rgb(0 0 0 / calc(var(--pp-a1) * var(--pp-sh-k, 0.8))),
      0 var(--pp-sh-y, 8px) var(--pp-sh-blur, var(--pp-blur-base))
        rgb(0 0 0 / calc(var(--pp-a2) * var(--pp-sh-k, 0.8)));
    /* One outline for both (the lab's Outline knob): a hairline in the text's colour, light or dark */
    --pp-line: color-mix(in oklab, var(--foreground) var(--pp-outline, 6%), transparent);
  }
  /* Pill plus: the pill and + drawn alike, flat, the same hairline round each, only their colours
     differ: no lit-from-above gradients, the same 1 px line inside each
     edge (the pill's edge layer, +'s inset shadow) and the same shadow under both. */
  /* At rest the pill's edge layer (1 px, round its surface) is that line, flat; no inner rim on
     the surface. Strong enough to beat islands.css's and glass.css's own (!important) rules. */
  :global(html)
    nav[data-pill-plus][data-fabs]
    [data-testid='nav-bar']:not([data-card])
    .pill-shape
    .pill-edge {
    /* (The line over the pill's own colour: see-through, the 1 px ring showed the shadow under
       it, a grey ring the + hasn't got.) */
    background:
      linear-gradient(var(--pp-line), var(--pp-line)), var(--island-bg, var(--popover)) !important;
  }
  :global(html) nav[data-pill-plus][data-fabs] .pill-shape .pill-surface-clip {
    box-shadow: none !important;
  }
  nav[data-pill-plus] .pill-fab {
    /* (The lab's "+ style": its fill, icon colour, a ring inside its edge and one round it) */
    background: var(--pp-plus-bg, var(--brand-solid));
    color: var(--pp-plus-ink, var(--brand-on));
  }
  nav[data-pill-plus] .pill-fab:not(.pill-fab-lifted) {
    box-shadow:
      inset 0 0 0 var(--pill-border, 1px) var(--pp-line),
      inset 0 0 0 var(--pp-plus-ring-w, 0px) var(--pp-plus-ring, transparent),
      var(--pp-plus-outer, 0 0 0 0 transparent);
  }
  /* + hidden while a new card grows out of it or shrinks back in (lib/motion/plus-grow.ts): its
     shadow with it, at once (8eKCER2Q) */
  nav[data-pill-plus]:has(:global([data-plus-on-card])) .plus-shadow {
    visibility: hidden;
  }
  .plus-shadow {
    bottom: calc(100% + var(--plus-lift));
    right: 0;
    width: var(--plus-size);
    height: var(--plus-size);
    /* The pill's shadow (--shadow-float), times --pp-plus-sh, its far part tinted towards the
       brand by --pp-plus-sh-tint: by the numbers the same shadow reads weaker beside a coloured
       disc than beside the white pill. At 1 and 0% it is the pill's. */
    --plus-sh-ink: color-mix(in oklab, var(--brand-solid) var(--pp-plus-sh-tint, 60%), black);
    --plus-k: calc(var(--pp-sh-k, 0.8) * var(--pp-plus-sh, 3.5));
    box-shadow:
      0 1px 2px rgb(0 0 0 / calc(var(--pp-a1) * var(--plus-k))),
      0 var(--pp-sh-y, 8px) var(--pp-sh-blur, var(--pp-blur-base))
        color-mix(
          in oklab,
          var(--plus-sh-ink) min(100%, calc(100% * var(--pp-a2) * var(--plus-k))),
          transparent
        );
  }
  /* Dark: the pill a shade lighter than the islands' material, 3 % of the ink in it (light keeps
     the page's white pill, 2026-12-01). --bar-pop: the material outside it, so the pill's
     own can be mixed from it. */
  nav[data-pill-plus] {
    --bar-pop: var(--island-bg, var(--popover));
  }
  :global(.dark) nav[data-pill-plus] :is(.pill-surface-clip, .pill-edge, .pill-rim) {
    --island-bg: color-mix(in oklab, var(--foreground) 3%, var(--bar-pop));
    --popover: var(--island-bg);
  }
  :global(.dark) nav[data-pill-plus] {
    --pp-a1: 0.45;
    --pp-a2: 0.27;
    --pp-blur-base: 24px;
  }
  /* The pill as wide as its buttons (the lab's Button width below "fill"): centred with + */
  nav[data-pill-plus] .pill-away {
    width: var(--pp-pill-w, 100%);
  }
  nav[data-pill-plus] .pill-side {
    flex-grow: var(--pp-grow, 1);
    margin-inline: calc(var(--pp-squeeze, -8px) / 2);
  }
  nav[data-pill-plus] .pill-side {
    border-radius: 999px;
  }
  nav[data-pill-plus] .pill-here-glide {
    background: color-mix(
      in oklab,
      var(--pp-hl, var(--foreground)) var(--pp-tint, 5%),
      var(--popover)
    );
    box-shadow: inset 0 0 0 var(--pp-ring-w, 0px)
      color-mix(in oklab, var(--pp-hl, var(--foreground)) var(--pp-ring, 0%), transparent);
  }
  /* (Dark: twice the tint, a third more ring, so it reads on the dark pill) */
  :global(.dark) nav[data-pill-plus] .pill-here-glide {
    background: color-mix(
      in oklab,
      var(--pp-hl, var(--foreground)) calc(2 * var(--pp-tint, 5%)),
      var(--popover)
    );
    box-shadow: inset 0 0 0 var(--pp-ring-w, 0px)
      color-mix(
        in oklab,
        var(--pp-hl, var(--foreground)) min(100%, calc(1.33 * var(--pp-ring, 0%))),
        transparent
      );
  }
  /* Where you are: a soft grey behind its icon, one layer gliding between the buttons */
  .pill-here-glide {
    border-radius: 999px;
    background: var(--muted);
    /* (On a layer of its own for good: its clip slides on the compositor) */
    will-change: transform;
    transition: opacity var(--motion-fade) var(--ease-out);
  }
  :global(.dark) .pill-here-glide {
    background: rgb(255 255 255 / 0.1);
  }
  .pill-here-glide[data-shown='false'] {
    opacity: 0;
  }
  .pill-here-glide.pill-here-dim:not([data-shown='false']) {
    opacity: 0.6;
  }
  .pill-side:not(:global(.bg-accent)) {
    background: color-mix(in oklab, var(--muted) var(--pill-side-fill, 0%), transparent);
  }
  /* (Every icon in a box as tall as your picture, so the names line up.) */
  .pill-icon-box {
    height: var(--pill-icon-box, 30px);
    padding-inline: 14px;
    border-radius: 999px;
    transition: background-color var(--motion-fade) var(--ease-out);
  }
  /* A press: the icon dips a little under the finger and springs back as it lifts. In a box of
     its own on a layer kept the whole time: an SVG's scale plays on the main thread, and a layer
     made only for the dip went as it ended (menu-cost.spec.ts, card-frames phone-menus;
     5wTskLWm). */
  .pill-dip {
    display: flex;
    will-change: transform;
    transition: scale var(--motion-move) var(--ease-out);
  }
  .pill-side:active > .pill-icon-box > .pill-dip {
    scale: 0.88;
    transition-duration: var(--motion-fade);
  }
  .pill-side > span > :global(svg),
  .pill-side > span > .pill-dip > :global(svg) {
    color: color-mix(in oklab, var(--foreground) var(--pill-icon-ink, 0%), currentcolor);
    width: var(--pill-icon, 26px);
    height: var(--pill-icon, 26px);
    stroke-width: var(--pill-stroke, 2);
  }
  /* + inside the bar: a rounded square, the bar's height less its padding, no overhang (Z7WmLOS6). */
  .pill-fab-slot {
    /* On a layer kept the whole time: a bar button's press dip (.pill-dip) playing beside it
       gave it one only for as long as that played, and as that went Chrome showed a frame
       without it (card-frames phone-menus, slot-hold; 5wTskLWm). */
    will-change: transform;
    flex: none;
    width: var(--pill-fab, 54px);
    height: var(--pill-fab-h, 54px);
    margin-block: calc(-1 * var(--pill-fab-overhang, 0px));
    margin-inline: var(--pill-fab-margin, 12px);
  }
  .pill-fab-slot > :global(.pill-fab-cancel),
  .pill-fab {
    border-radius: var(--pill-fab-radius, 18px);
  }
  /* "Lit from above": the brand's solid, lighter at the top, a little darker at the bottom, a
     highlight along its top and a small shadow in its own colour. */
  .pill-fab {
    width: var(--pill-fab, 54px);
    height: var(--pill-fab-h, 54px);
    color: var(--brand-on);
    background: linear-gradient(
      to bottom,
      color-mix(in oklab, var(--brand-solid), white var(--pill-fab-light, 2%)),
      color-mix(in oklab, var(--brand-solid), black var(--pill-fab-dark, 0%))
    );
    /* (The shadow's colour runs from the brand's solid, 0%, to black, 100%.) */
    box-shadow:
      inset 0 1px 0 rgb(255 255 255 / var(--pill-fab-rim, 0)),
      inset 0 -1px 0 rgb(0 0 0 / calc(0.08 * var(--pill-fab-line, 0))),
      inset 0 0 0 1px rgb(0 0 0 / var(--pill-fab-edge, 0.02)),
      0 1px 2px rgb(0 0 0 / calc(0.12 * var(--pill-fab-line, 0))),
      0 var(--pill-fab-shy, 4px) var(--pill-fab-shb, 8px) var(--pill-fab-shs, 0px)
        color-mix(
          in oklab,
          color-mix(in oklab, var(--brand-solid), black var(--pill-fab-shk, 100%))
            var(--pill-fab-sha, 16%),
          transparent
        );
  }
  :global(.dark) .pill-fab {
    box-shadow:
      inset 0 1px 0 rgb(255 255 255 / calc(var(--pill-fab-rim, 0) - 0.08)),
      inset 0 0 0 1px rgb(0 0 0 / var(--pill-fab-edge, 0.02)),
      0 1px 2px rgb(0 0 0 / calc(0.4 * var(--pill-fab-line, 0))),
      0 var(--pill-fab-shy, 4px) calc(var(--pill-fab-shb, 8px) + 2px) var(--pill-fab-shs, 0px)
        color-mix(
          in oklab,
          color-mix(in oklab, var(--brand-solid), black var(--pill-fab-shk, 100%))
            calc(var(--pill-fab-sha, 16%) * 0.875),
          transparent
        );
  }
  /* A finger on it: it rises a little and its shadow grows, before anything moves (the scale and
     the rise by Web Animations, lib/mobile-nav/add-drag's lift). */
  .pill-fab.pill-fab-pressed {
    scale: 1.06;
    translate: 0 -3px;
  }
  .pill-fab.pill-fab-pressed,
  .pill-fab.pill-fab-lifted {
    box-shadow:
      inset 0 1px 0 rgb(255 255 255 / 0.3),
      0 8px 20px rgb(0 0 0 / 0.22);
  }
  /* What a card's grow and shrink moves stays on its own compositor layer for good, not only
     while it moves: when those layers ended with the motion, Chrome folded them back into the
     bar's and drew it anew, and a real phone showed that frame half drawn, the card's fill
     gone above a line with the list through it (Iy2s83ov; docs/motion.md, "Layers that end with
     the motion…"). */
  .pill-shape,
  .pill-shadow,
  .pill-edge,
  .pill-surface-clip,
  .pill-row,
  .pill-side,
  .pill-fab,
  /* (+'s shadow fades with the menus: its layer went as each fade ended, and the pull's layer
     above it went with it, card-frames' phone-menus, AlLflFcu. Not the pull's holder itself: on its
     own layer its clip-path was painted anew on every move of a pull, menu-pull, DnhUzBei.) */
  .plus-shadow {
    will-change: transform;
  }
  /* The shadow is its own layer (it follows the card as it grows): none on the shape. */
  .pill-shadow {
    /* (The islands' with their ring, islands.css) */
    box-shadow: var(--island-shadow, var(--shadow-float));
  }
  /* + dragged: its Inbox target at the bottom's middle, where the bar was, level with its
     middle (the chip is 56 px, the pill --pill-h) */
  .add-drop-inbox-at {
    bottom: calc(
      max(var(--pill-bottom, 22px), calc(env(safe-area-inset-bottom) + 0.75rem)) +
        (var(--pill-side-h, 56px) + 2 * var(--pill-pad, 5px) - 56px) / 2
    );
  }
  /* + dragged: the shadow goes with the pill at once. Faded with it, the shadow outlived the
     fading pill by ~120 ms, a grey ghost of the bar (eL4NR16K). (!important beats fadeFollow's
     fade out; coming back it fades in with the pill.) */
  .pill-shadow[data-faded] {
    opacity: 0 !important;
  }
  :global(html) .pill-shape {
    box-shadow: none !important;
    filter: none !important;
  }
  /* Open, the glass rounds the edge layer (the card's material and its rim) like a sheet, 14 px,
     inside the card's 26 px clip: the rim's curve ran off the clip and every corner lost its
     edge line ("janky" corners in dark, where the rim is light). */
  :global(html) .pill-edge {
    border-radius: var(--card-radius) !important;
  }
  .pill-label {
    /* (Strength: 0% the idle grey, 100% the full ink; an open button is ink already.) */
    color: color-mix(in oklab, var(--foreground) var(--pill-label-ink, 0%), currentcolor);
    /* (At most 1.3× with the phone's font size: kit.css, "Large fonts") */
    font-size: calc(var(--pill-label, 11px) * var(--label-k));
    font-weight: var(--pill-label-weight, 500);
    line-height: 1.1;
    white-space: nowrap;
  }
  /* Names that don't fit (big fonts on a narrow phone: fit-labels.ts, sxMMh4jY): only the icons,
     the open tab keeping its name, free to run into its neighbours' empty room. */
  .pill-row:global([data-icons-only]) .pill-side:not(.pill-here) .pill-label {
    /* (Keeping its line: the icons stay level with the open tab's) */
    visibility: hidden;
  }
  .pill-row:global([data-icons-only]) .pill-here .pill-label {
    max-width: none;
    overflow: visible;
    text-overflow: clip;
  }
  /* (An open button's light a rounded box inside it, not the button's oval.) */
  .pill-side:global(.bg-accent) {
    isolation: isolate;
    background: transparent;
    color: var(--foreground);
  }
  .pill-side:global(.bg-accent)::before {
    content: '';
    position: absolute;
    top: 50%;
    left: 50%;
    z-index: -1;
    width: var(--pill-lit-w, 58px);
    height: var(--pill-lit-h, 50px);
    border-radius: var(--pill-lit-radius, 18px);
    background: color-mix(in oklab, var(--state) 10%, transparent);
    translate: -50% -50%;
  }
  .pill-fab :global(.pill-fab-icon) {
    width: var(--pill-fab-icon, 30px);
    height: var(--pill-fab-icon, 30px);
    stroke-width: var(--pill-fab-stroke, 2.5);
  }
</style>
