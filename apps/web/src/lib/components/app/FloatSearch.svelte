<script lang="ts">
  import { flushSync } from 'svelte';
  import { innerHeight } from 'svelte/reactivity/window';
  import { m } from '#lib/i18n.js';
  import Search from '@lucide/svelte/icons/search';
  import X from '@lucide/svelte/icons/x';
  import Circle from '@lucide/svelte/icons/circle';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import ListChecks from '@lucide/svelte/icons/list-checks';
  import ListFilter from '@lucide/svelte/icons/list-filter';
  import TagIcon from '@lucide/svelte/icons/tag';
  import User from '@lucide/svelte/icons/user';
  import { app } from '#lib/app.svelte.js';
  import { colorBg } from '#lib/lists.js';
  import {
    FILTER_PREFIXES,
    matchOptions,
    passesFilters,
    sameFilter,
    typedFilter,
    withoutTyped,
    type Filter,
    type FilterKind,
  } from '#lib/search-query.js';
  import MemberAvatar from './MemberAvatar.svelte';
  import TaskCheckbox from './TaskCheckbox.svelte';
  import NoteMark from './NoteMark.svelte';
  import ListIcon from './ListIcon.svelte';
  import SearchRecents from './SearchRecents.svelte';
  import { TASK_CHECKBOX } from '#lib/checkbox.js';
  import { priority } from '#lib/priority.js';
  import { cn } from '#lib/utils.js';
  import {
    heightWithoutKeyboard,
    holdKeyboardResize,
    holdOverlay,
    keyboardComing,
    imeMotion,
  } from '#lib/keyboard.svelte.js';
  import { MENU } from '#lib/mobile-nav/menu.svelte.js';
  import { backEntry, openAfterClose } from '#lib/back.svelte.js';
  import { letGoSpeed, settleSheet, sheetRises, track, type DragSamples } from '#lib/sheet.js';
  import { highlight, queryWords } from '#lib/search-hits.js';
  import { forgetSearch } from '#lib/search-warm.js';
  import type { Component } from 'svelte';
  import Hash from '@lucide/svelte/icons/hash';
  import SettingsIcon from '@lucide/svelte/icons/settings';
  import {
    allTags,
    searchLists,
    searchTags,
    searchTasks,
    type Task,
    type View,
  } from '#lib/tasks.js';
  import { ui } from '#lib/ui.svelte.js';
  import { isNative } from '#lib/native/platform.js';
  import { askFlag } from '#lib/dev-flags.svelte.js';
  import type { RelatedByMeaning } from '#lib/meaning/related.svelte.js';
  import { MOTION, reducedMotion } from '#lib/motion.svelte.js';
  import { bezier } from '#lib/composite.js';
  import {
    CURVES,
    REST,
    continueFrom,
    length,
    velocity,
    type Curve,
    type Track,
  } from '#lib/motion/runtime/plan.js';
  import { play, type Playing } from '#lib/motion/runtime/play.js';
  import { VIEW_COLOURS } from '#lib/lists.js';
  import { VIEW_ICONS, viewTitles } from '#lib/workspace/views.js';
  import { recentSearches } from '#lib/mobile-nav/recent-searches.svelte.js';
  import { calendarDot } from '#lib/calendars.js';
  import { eventWhen, prepareEventSearchIdle, searchEvents } from '#lib/search-events.js';
  import type { CalendarEvent } from '#lib/workspace/calendars.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import AskIcon from '@lucide/svelte/icons/message-circle-question-mark';
  import { openAsk } from '#lib/ai/ask-ui.svelte.js';
  import type { Item, NavItems } from '#lib/mobile-nav/items.svelte.js';

  /**
   * Go to's search, floating on the keyboard.
   * The first tap on Go to opens the bar's card as before, holding SearchRecents and a search
   * field by the thumb (MobileNavMenu). The second tap (on Search, or on the field) calls `lift`:
   * this layer takes the card's place, the same rows at the same spot, with a real field that
   * takes the focus within the tap; the card shrinks back into the bar behind it and this rides up
   * onto the keyboard. Nothing in it changes until you type; then the results take the recents'
   * place. Back: the keyboard first (the browser's), then this. When the keyboard goes away with
   * the search still open (Android's Back), it glides back onto the bar and the card opens again
   * under it (`ondock`): it re-attaches.
   *
   * The page resizes for the keyboard, as everywhere in the app (holdKeyboardResize: Brave reports
   * an overlaying keyboard 48 px too high), and this goes straight to where the keyboard ended
   * last time (keyboardComing), so it doesn't wait for the resize.
   */
  let {
    items,
    view,
    onselect,
    onopentask,
  }: {
    items: NavItems;
    view: View;
    onselect: (id: string) => void;
    onopentask: (task: Task) => void;
  } = $props();
  const { calendars, nav } = getWorkspace();

  // The spacing tuned in /dev/float-search, on the same address (the lab's "Open the app itself").
  $effect(() => {
    try {
      const vars = JSON.parse(localStorage.getItem('float-search-lab:vars') ?? 'null') as Record<
        string,
        string
      > | null;
      for (const [k, v] of Object.entries(vars ?? {}))
        document.documentElement.style.setProperty(k, v);
    } catch {
      // The defaults.
    }
  });

  export function isOpen() {
    return open;
  }
  /** Typing: the field has the keyboard (or is taking it); not when resting above the bar */
  let engaged = $state(false);

  let open = $state(false);
  let query = $state('');
  let input = $state<HTMLInputElement>();
  /** Where the card's part was when it came loose (px; `bottom` from the window's bottom) */
  let at = $state({ left: 12, width: 300, bottom: 96, edge: 0 });
  /** The first frames: still at the card's place, so it rides from there */
  let rising = $state(false);
  /** Where the keyboard is about to start (px from the window's top), from last time */
  let guessTop = $state<number | null>(null);
  /**
   * Tried in the lab only (`float-search-lab:keyboard` = overlay; resizing worked better on a
   * real phone): the keyboard overlays the page (the VirtualKeyboard API): the page isn't
   * resized, so no blank band shows where the keyboard is about to be (
   * "slide up with the keyboard instead of jumping there, the keyboard area with a white bg"), and
   * this glides up on its own to where the keyboard will end. `kbHeight`: the keyboard's height
   * (0 once gone), first as last time, then as the browser reports it.
   */
  let kbOverlay = $state(false);
  let kbHeight = $state<number | null>(null);
  /** The browser reported the keyboard since `lift` (kbHeight may be last time's until then) */
  let kbReported = $state(false);
  const KB_HEIGHT = 'ensydo:keyboard-height';
  type VK = EventTarget & { overlaysContent: boolean; boundingRect: DOMRect };
  /**
   * A CSS easing as a runtime curve: the app's `--ease-sheet`, a keyboard's `cubic-bezier()` or the
   * Android IME's own `linear()` (its points are evenly spaced). Played as the string it is.
   */
  function curveOf(css: string): Curve {
    const b = /^cubic-bezier\(([^)]*)\)$/.exec(css);
    if (b) {
      const [x1, y1, x2, y2] = b[1]!.split(',').map(Number) as [number, number, number, number];
      return bezier(x1, y1, x2, y2);
    }
    const l = /^linear\(([^)]*)\)$/.exec(css);
    const ys = l ? l[1]!.split(',').map(parseFloat) : [];
    if (ys.length < 2) return bezier(0, 0, 0.58, 1);
    const y = (x: number) => {
      if (x <= 0) return ys[0]!;
      if (x >= 1) return ys[ys.length - 1]!;
      const at = x * (ys.length - 1);
      const i = Math.floor(at);
      return ys[i]! + (ys[i + 1]! - ys[i]!) * (at - i);
    };
    return { css, y, slope: (x: number) => (y(x + 1e-3) - y(x - 1e-3)) / 2e-3 };
  }

  function overlayKeyboard(): (() => void) | null {
    const k = (navigator as Navigator & { virtualKeyboard?: VK }).virtualKeyboard;
    kbOverlay = false;
    kbHeight = null;
    kbReported = false;
    let mode: string | null = null;
    try {
      mode = localStorage.getItem('float-search-lab:keyboard');
      const r = JSON.parse(localStorage.getItem(KB_HEIGHT) ?? 'null') as {
        width: number;
        height: number;
      } | null;
      if (r?.width === innerWidth) kbHeight = r.height;
    } catch {
      // Not remembered: it waits for the browser's word.
    }
    // (Only a top-level page can have the keyboard overlay it: in the lab's frame the page resizes.)
    if (!k || mode !== 'overlay' || window.top !== window) return null;
    kbOverlay = true;
    const before = k.overlaysContent;
    k.overlaysContent = true;
    const update = () => {
      const h = Math.round(k.boundingRect.height);
      kbHeight = h;
      kbReported = true;
      if (h > 80)
        try {
          localStorage.setItem(KB_HEIGHT, JSON.stringify({ width: innerWidth, height: h }));
        } catch {
          // Not remembered.
        }
    };
    k.addEventListener('geometrychange', update);
    return () => {
      k.removeEventListener('geometrychange', update);
      k.overlaysContent = before;
      kbOverlay = false;
    };
  }
  /**
   * The Android app: the keyboard slides over the page instead of shrinking it (ImeMotion.hold),
   * and this rides up with the `ime` event's timing. Shrunk, the page was cut off right at the
   * tap, this with it, and the list re-laid out behind while the keyboard rose (jumpy during most actions).
   */
  function nativeOverlay(): (() => void) | null {
    return isNative ? holdOverlay() : null;
  }

  /**
   * Where the keyboard starts (px from the window's top), overlaying: the window's height without
   * it (its tallest: Brave hides its bottom toolbar as the keyboard comes, which makes the window
   * taller; the keyboard's top stays put) less the keyboard's height.
   */
  const overlayTop = $derived.by(() => {
    if (!kbOverlay || !kbHeight || kbHeight < 80) return null;
    return Math.max(innerHeight.current ?? 0, heightWithoutKeyboard()) - kbHeight;
  });
  /** The keyboard has been up since `lift` (its going away re-attaches this) */
  let kbSeen = false;
  /** Gliding back onto the bar, the card opening under it */
  let docking = $state(false);
  let release: (() => void) | null = null;
  let leave: (() => void) | null = null;
  let dockTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * The bar card's part this stands in for (its rows and field, `[data-fs-card]`), hidden as long as
   * this is open: as the card shrinks away under it, and as it grows back under it on docking, up
   * to the frame this goes. Only that part: hiding the card's whole contents for a set time also
   * hid the bar's own buttons, which then popped in at once ("the
   * entire card blinks at the end").
   */
  $effect(() => {
    if (!open) return;
    const root = document.documentElement;
    root.dataset.fsFloat = '';
    return () => delete root.dataset.fsFloat;
  });

  /**
   * Off the bar (not gliding back onto it): MobileNav hides the bar meanwhile, so its card shrinking
   * back into the pill behind this isn't seen ("the weird closing animation
   * of the pill").
   */
  export function lifted() {
    return open && engaged && !docking && !gone;
  }

  /**
   * When it lifted: the tap's own click lands on the shade a moment later (the bar under it is
   * hidden by then), and mustn't close it
   */
  let liftedAt = $state(0);

  /** The second tap: come loose from Go to's card and take the keyboard. False: not ours. */
  export function lift(): boolean {
    const card = document.querySelector<HTMLElement>('[data-testid="nav-menu-go"] [data-fs-card]');
    const r = card?.getBoundingClientRect();
    // The card's own box (its surface), around the rows: this takes exactly its place.
    const box = card?.closest('[data-testid="nav-slide"]')?.parentElement?.getBoundingClientRect();
    if (r && box && r.width) {
      const inset = r.left - box.left;
      at = {
        left: box.left,
        width: box.width,
        bottom: window.innerHeight - r.bottom - inset,
        // (Its bottom edge from the window's top: a resize for the keyboard doesn't move that.)
        edge: r.bottom + inset,
      };
    }
    query = recentSearches.next ?? '';
    filters = [];
    menu = null;
    recentSearches.next = null;
    open = rising = true;
    prepareEventSearchIdle(view.calendars, calendars.occurrences);
    engage();
    keepFocus();
    // The bar card's shade hands over to this one: the same strength, swapped in one frame (it
    // faded out while this one faded in, and the page lit up for a moment).
    sheetRises();
    const barShade = document.querySelector<HTMLElement>('[data-testid="nav-scrim"]');
    if (barShade) {
      barShade.style.transition = 'none';
      barShade.style.opacity = '0';
      setTimeout(() => {
        barShade.style.transition = barShade.style.opacity = '';
      }, MENU.ms + 120);
    }
    requestAnimationFrame(() => requestAnimationFrame(() => (rising = false)));
    void openAfterClose(() => {
      if (open && !leave) leave = backEntry(onBack);
    });
    return true;
  }

  /**
   * Pull down to search (iaCy6q3W): pulled down on a list, the same search opens with
   * no bar card to come loose from: it starts where the bar's card would stand (just above the
   * bar, its width), fading in whole, and rides up onto the keyboard as `lift`'s does.
   */
  /** The shade fades in (opened by the pull; `lift` swaps the bar card's in at once) */
  let shadeIn = $state(true);
  export function liftFree(): boolean {
    const bar = document.querySelector<HTMLElement>('[data-testid="nav-bar"]');
    const r = bar?.getBoundingClientRect();
    if (r && r.width) {
      const gap = 8;
      // As wide as the bar's own cards, MENU.margin from the screen's sides (KJ4Ax2lI: the pill
      // alone was narrower than Search tapped; since eL4NR16K the pill is 22 px in, the cards 12)
      const w = window.innerWidth;
      at = {
        left: MENU.margin,
        width: w - 2 * MENU.margin,
        bottom: window.innerHeight - r.top + gap,
        edge: r.top - gap,
      };
    }
    query = recentSearches.next ?? '';
    filters = [];
    menu = null;
    recentSearches.next = null;
    rising = false;
    // (Where the keyboard ended last time is set again by engage, after its first frame: the
    // card is drawn above the bar first and rides up from there, not already at the keyboard)
    guessTop = null;
    // (No bar card's shade hands over: this one fades in)
    shadeIn = false;
    open = true;
    // (The events' texts folded in idle moments, for the first letter typed)
    prepareEventSearchIdle(view.calendars, calendars.occurrences);
    // The model loaded for the first words (search by meaning, n232y15P)
    void import('#lib/meaning/meaning.svelte.js').then(({ meaning }) => meaning.warm());
    engage();
    keepFocus();
    sheetRises();
    requestAnimationFrame(() => {
      shadeIn = true;
      if (!floatEl || reducedMotion()) return;
      // (Opacity only, on the runtime as its ride is: the ride taking over goes on fading in)
      play(floatEl, {
        key: 'fs-pull-in',
        kind: 'enter',
        from: { ...REST, opacity: 0 },
        to: REST,
        duration: MOTION.pop,
        delay: 0,
        curve: CURVES.out,
      });
    });
    void openAfterClose(() => {
      if (open && !leave) leave = backEntry(onBack);
    });
    return true;
  }

  /**
   * The pull opened this from a finger's move, which doesn't let a field bring the keyboard up:
   * the same touch's lift focuses the field again (pull-search.ts `onEnd`)
   */
  export function focusField() {
    if (!open || docking || !input) return;
    // (Focused already, without a keyboard: a focus again does nothing unless it left first)
    if (document.activeElement === input) input.blur();
    input.focus({ preventScroll: true });
  }

  /** The keyboard's part: the field takes the focus (within the tap) and this rides on it */
  function engage() {
    clearTimeout(dockTimer);
    docking = false;
    kbSeen = false;
    engaged = true;
    liftedAt = performance.now();
    flushSync();
    release?.();
    release = nativeOverlay() ?? overlayKeyboard() ?? holdKeyboardResize();
    // (The app hears where the keyboard ends as it starts: no guess, ImeMotion.kt.)
    guessTop = kbOverlay || isNative ? null : keyboardComing();
    if (document.activeElement !== input) input?.focus({ preventScroll: true });
  }

  /**
   * A tap on the bar's Search reaches us on pointerup; the browser's emulated mousedown that follows
   * on a touch screen would give the focus back to that button, and the keyboard never comes (as
   * cjdRIi5y found for fields focused from pointerup). Swallowed, that one.
   */
  function keepFocus() {
    const swallow = (e: MouseEvent) => {
      if (e.target !== input) e.preventDefault();
    };
    document.addEventListener('mousedown', swallow, { capture: true, once: true });
    setTimeout(() => document.removeEventListener('mousedown', swallow, { capture: true }), 600);
  }

  // (Gone, a lock or a sign-out: what search kept of the tasks goes too)
  $effect(() => forgetSearch);
  function close(byBack = false) {
    if (!open) return;
    gone = false;
    open = false;
    forgetSearch();
    engaged = false;
    query = '';
    filters = [];
    menu = null;
    docking = false;
    clearTimeout(dockTimer);
    input?.blur();
    release?.();
    release = null;
    if (!byBack) leave?.();
    leave = null;
  }

  /**
   * Back. With the keyboard up (or just gone), it was the keyboard's: Android hides it and also
   * sends the page a Back, in either order (the search vanished at
   * once, the keyboard still up). It goes down into the bar with the keyboard then.
   */
  function onBack() {
    leave = null;
    if (docking) return;
    if (kbUp) {
      // (The keyboard is going: this follows it, `collapse` from the effect below; if no word of
      // it comes, it goes anyway.)
      input?.blur();
      clearTimeout(dockTimer);
      dockTimer = setTimeout(() => open && !docking && collapse(), 400);
    } else collapse();
  }

  /** A tap on the shade: the keyboard goes, and this with it into the bar */
  function dismiss() {
    if (docking) return;
    if (kbUp) input?.blur();
    else collapse();
  }

  /**
   * The keyboard went away (option B): the search glides down into the
   * bar with it, fading as it lands, and is gone. No card re-attaches: nothing is handed over.
   */
  function collapse() {
    docking = true;
    input?.blur();
    release?.();
    release = null;
    clearTimeout(dockTimer);
    // (Its history entry goes a moment later, unless the keyboard's Back took it meanwhile.)
    dockTimer = setTimeout(() => {
      leave?.();
      leave = null;
    }, 300);
    requestAnimationFrame(() => {
      const d = rideTrack ? rideMs : MENU.ms;
      const done = () => {
        if (!docking) return;
        docking = open = engaged = false;
        query = '';
      };
      if (!floatEl || reducedMotion()) return done();
      // The sheet may still be riding the keyboard down: it goes on with that, as the fade starts
      // (one owner: both are one track, the ride's glide on from where it's drawn at the speed it has).
      const riding = ride && rideTrack && ride.time() < length({ tracks: [rideTrack] });
      const from = riding ? ride!.drawn() : REST;
      const left = riding ? length({ tracks: [rideTrack!] }) - ride!.time() : 0;
      const track: Track = {
        key: 'fs-dock',
        kind: 'leave',
        from: { ...REST, ty: from.ty },
        to: { ...REST, opacity: 0 },
        duration: left,
        delay: 0,
        curve: riding
          ? continueFrom(from, velocity(rideTrack!, ride!.time()), left)
          : CURVES.linear,
        fade: { curve: bezier(0.42, 0, 1, 1), duration: d * 0.6, delay: d * 0.4 },
      };
      ride?.cancel();
      ride = null;
      rideTrack = null;
      void play(floatEl, track).finished.then(done, () => {});
    });
  }

  function pickItem(item: Item) {
    close();
    item.run();
  }
  /** The page got shorter for the keyboard: this sits at its new bottom */
  const resized = $derived(heightWithoutKeyboard() - (innerHeight.current ?? 0) > 80);
  /** The OS's word on the keyboard's motion since `lift` (the Android app), or null */
  const ime = $derived(
    imeMotion.current && imeMotion.current.at >= liftedAt ? imeMotion.current : null,
  );
  /** The keyboard is up (by the OS's or browser's word, not a guess) */
  const kbUp = $derived(
    ime
      ? ime.top !== null
      : (kbOverlay && kbReported && kbHeight !== null && kbHeight > 80) || resized,
  );
  $effect(() => {
    if (!open || docking || !engaged || gone) return;
    if (kbUp) kbSeen = true;
    else if (kbSeen) {
      collapse();
    }
  });
  /** Joined to the bar: at the card's place, its look */
  const joined = $derived(rising || docking);
  /**
   * Where its bottom edge is, in px from the window's top. From the top, not the bottom: as the
   * keyboard comes, Brave first hides its bottom toolbar (the window grows ~50 px) and only then
   * resizes the page; anchored at the bottom, this rode up with the toolbar and back down with the
   * resize. The keyboard's top stays put from the window's top.
   */
  /** Where the keyboard starts (px from the window's top), when this sits on it */
  const kbTop = $derived.by(() => {
    // Pulled away: it slides on down from where the finger left it. Let go of the keyboard's top,
    // it jumped back onto it and slid down from there.
    if (gone) return goneTop;
    if (joined || !engaged) return null;
    const h = innerHeight.current ?? 0;
    // (Overlaying, and the browser resized the page after all: where it ends.)
    return ime ? ime.top : resized ? h : kbOverlay ? overlayTop : guessTop;
  });
  const top = $derived(
    kbTop === null
      ? `${at.edge || (innerHeight.current ?? 0) - at.bottom}px`
      : `calc(${kbTop}px - var(--fs-lift, 0.5rem))`,
  );
  const roomTop = $derived(kbTop ?? at.edge + 8);

  /**
   * It moves by one transform animation from where it was drawn to its new place whenever `top`
   * changes (FLIP), on the compositor; with the keyboard's own duration and curve when the OS told
   * them just now (riding up or down with it in step), else the lab's ride-up time.
   */
  let floatEl = $state<HTMLElement>();

  /**
   * Pulled down like a sheet, by its grip or anywhere not scrolled ("keep the
   * sheet handle at the top and still dismiss on swipe down like a sheet"): it follows the finger,
   * the shade lightening with it; let go, it goes or springs back on the sheets' rule (lib/sheet's
   * settleSheet, as the bar's cards: a flick, or 30% of the way down). Going, it slides on down
   * and fades, the keyboard going with it.
   */
  let gone = $state(false);
  /** Where it sat on the keyboard as it was pulled away (`kbTop`) */
  let goneTop: number | null = null;
  let scrimEl = $state<HTMLElement>();
  /** Something between the touch and this is scrolled down (a pull down scrolls it first) */
  function scrolledBack(el: Element | null) {
    for (; el && el !== floatEl; el = el.parentElement) if (el.scrollTop > 0) return true;
    return false;
  }
  $effect(() => {
    const el = floatEl;
    if (!el) return;
    let s: {
      x: number;
      y: number;
      mode: 'pending' | 'drag' | 'ignore';
      target: Element;
      samples: DragSamples;
      pulled: number;
      height: number;
    } | null = null;
    const start = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t || e.touches.length !== 1 || docking || gone) return void (s = null);
      s = {
        x: t.clientX,
        y: t.clientY,
        mode: 'pending',
        target: e.target as Element,
        samples: [{ t: e.timeStamp, y: t.clientY }],
        pulled: 0,
        height: el.getBoundingClientRect().height,
      };
    };
    const move = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!s || s.mode === 'ignore' || !t) return;
      const dx = t.clientX - s.x;
      const dy = t.clientY - s.y;
      if (s.mode === 'pending') {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        // Sideways, up, or results scrolled down: not a pull.
        if (Math.abs(dx) > Math.abs(dy) || dy < 0 || scrolledBack(s.target)) {
          s.mode = 'ignore';
          return;
        }
        s.mode = 'drag';
        // From here, so it doesn't jump by the slop.
        s.y = t.clientY;
        ride?.cancel();
        ride = null;
        rideTrack = null;
        // (Marked for the motion probe: it moves with the finger.)
        el.toggleAttribute('data-pulled', true);
      }
      if (e.cancelable) e.preventDefault();
      s.pulled = Math.max(0, t.clientY - s.y);
      el.style.transform = `translateY(${s.pulled}px)`;
      if (scrimEl) {
        // (Its own fade, a CSS transition, would trail the finger.)
        scrimEl.style.transition = 'none';
        scrimEl.style.opacity = String(1 - s.pulled / Math.max(1, s.height));
      }
      track(s.samples, e.timeStamp, t.clientY);
    };
    const end = (e: TouchEvent) => {
      const d = s;
      s = null;
      if (!d || d.mode !== 'drag') return;
      el.removeAttribute('data-pulled');
      const { closes, ms } = settleSheet(d.pulled, letGoSpeed(d.samples, e.timeStamp), [
        0,
        d.height,
      ]);
      el.style.transform = '';
      // The shade's own fade again, from where the finger left it.
      if (scrimEl) scrimEl.style.transition = scrimEl.style.opacity = '';
      if (closes) return pullAway(d.pulled, d.height, ms);
      play(el, {
        key: 'fs-settle',
        kind: 'move',
        from: { ...REST, ty: d.pulled },
        to: REST,
        duration: ms,
        delay: 0,
        curve: bezier(0.2, 0, 0, 1),
      });
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  });
  /** Pulled away: on down from where the finger left it, fading, the keyboard going too */
  function pullAway(y: number, height: number, ms: number) {
    goneTop = kbTop;
    gone = true;
    input?.blur();
    release?.();
    release = null;
    clearTimeout(dockTimer);
    const done = () => {
      if (!gone) return;
      gone = docking = engaged = open = false;
      query = '';
      leave?.();
      leave = null;
    };
    if (!floatEl || reducedMotion()) return done();
    void play(floatEl, {
      key: 'fs-pull-away',
      kind: 'leave',
      from: { ...REST, ty: y },
      to: { ...REST, ty: height, opacity: 0 },
      duration: ms,
      delay: 0,
      curve: bezier(0.3, 0.6, 0.6, 1),
    }).finished.then(done, () => {});
  }
  let fromRect: DOMRect | null = null;
  let ride: Playing | null = null;
  /** What `ride` plays, and its length without delay (ms) */
  let rideTrack: Track | null = null;
  let rideMs = 0;
  $effect.pre(() => {
    void top;
    fromRect = floatEl?.getBoundingClientRect() ?? null;
  });
  $effect(() => {
    void top;
    const el = floatEl;
    const was = fromRect;
    fromRect = null;
    if (!el || !was) return;
    ride?.cancel();
    ride = null;
    rideTrack = null;
    const dy = was.bottom - el.getBoundingClientRect().bottom;
    if (Math.abs(dy) < 1 || reducedMotion()) return;
    const fresh = ime && performance.now() - ime.at < 250 ? ime : null;
    const cs = getComputedStyle(el);
    const ms = fresh?.ms ?? (parseFloat(cs.getPropertyValue('--fs-ms')) || 280);
    const delay = fresh ? 0 : parseFloat(cs.getPropertyValue('--fs-delay')) || 0;
    const easing = fresh?.easing ?? (cs.getPropertyValue('--ease-sheet').trim() || 'ease-out');
    rideMs = ms;
    rideTrack = {
      key: 'fs-ride',
      kind: 'move',
      from: { ...REST, ty: dy },
      to: REST,
      duration: ms,
      delay,
      curve: curveOf(easing),
    };
    ride = play(el, rideTrack);
  });

  /** The chips under the results (the filter button, `#`, `in:`, `@`, `is:`: search-query.ts) */
  let filters = $state<Filter[]>([]);
  /** The filter button's sheet in place of the results: the kinds, or one kind's values */
  let menu = $state<'kinds' | FilterKind | null>(null);
  /** A filter being typed at the end of the field ("in:gro"): its values show above the results */
  const typing = $derived(typedFilter(query));
  /** A typed tag still finds the tags (to open) and the tasks with it, as before */
  const tagTyping = $derived(typing?.kind === 'tag');
  /** What's searched for: the field without the filter being typed */
  const fieldText = $derived(typing && !tagTyping ? withoutTyped(query) : query);
  /** What search by meaning is asked for */
  const relatedText = $derived(open && !tagTyping && fieldText.trim() ? fieldText : null);
  /**
   * What the results are for: the field's text once its related tasks are in (ult3oach: rows
   * came a moment after the rest and pushed them about), so the list changes once. Enter takes
   * the field's text at once (`pickFirst`).
   */
  let text = $state('');
  const words = $derived(queryWords(text));
  const typed = $derived(text.trim().length > 0 || filters.length > 0);
  /** With filters on, only tasks are found (the filters are about tasks) */
  const tasksOnly = $derived(filters.length > 0);
  const pickKind = $derived(menu && menu !== 'kinds' ? menu : (typing?.kind ?? null));
  const pickRest = $derived(menu && menu !== 'kinds' ? '' : (typing?.rest ?? ''));
  const me = $derived(app.me?.id ?? null);
  /** Who can be a person filter: this user and the members of their shared lists */
  const people = $derived.by(() => {
    if (pickKind !== 'person') return [];
    const found: Record<string, string | null> = me ? { [me]: app.me?.email ?? null } : {};
    for (const l of view.lists) for (const u of app.membersOf(l.id)) found[u.id] ??= u.email;
    return Object.entries(found).map(([id, email]) => ({
      id,
      name: id === me ? m.comment_you() : app.nameOf(id, email) || email || m.comment_someone(),
    }));
  });
  /** Every tag of the shown tasks: once per view, not per letter typed (eZLsZ4zG) */
  const viewTags = $derived(allTags(view));
  type Option = { filter: Filter; label: string; key: string };
  /** The values a kind can take, those that match what follows its prefix, minus the chips on */
  const options = $derived.by((): Option[] => {
    if (!pickKind) return [];
    const opts: Option[] =
      pickKind === 'tag'
        ? matchOptions(viewTags, (t) => t.tag, pickRest).map((t) => ({
            filter: { kind: 'tag', tag: t.tag },
            label: t.tag,
            key: `tag:${t.tag}`,
          }))
        : pickKind === 'list'
          ? matchOptions(
              view.lists.filter((l) => l.kind !== 'area' && !l.forRoutine),
              (l) => listName(l.id),
              pickRest,
            ).map((l) => ({
              filter: { kind: 'list', listId: l.id, name: listName(l.id) },
              label: listName(l.id),
              key: `list:${l.id}`,
            }))
          : pickKind === 'person'
            ? matchOptions(people, (p) => p.name, pickRest).map((p) => ({
                filter: { kind: 'person', userId: p.id, name: p.name },
                label: p.name,
                key: `person:${p.id}`,
              }))
            : matchOptions(
                [
                  { done: false, label: m.search_status_open() },
                  { done: true, label: m.search_done() },
                ],
                (x) => x.label,
                pickRest,
              ).map((x) => ({
                filter: { kind: 'status', done: x.done },
                label: x.label,
                key: `status:${x.done}`,
              }));
    return opts.filter((o) => !filters.some((f) => sameFilter(f, o.filter)));
  });
  const kindLabel = (kind: FilterKind) =>
    ({
      tag: m.search_filter_tag,
      list: m.search_filter_list,
      person: m.search_filter_person,
      status: m.search_filter_status,
    })[kind]();
  const kindExample = (kind: FilterKind) =>
    ({
      tag: m.search_filter_eg_tag,
      list: m.search_filter_eg_list,
      person: m.search_filter_eg_person,
      status: m.search_filter_eg_status,
    })[kind]();
  const kindIcon = { tag: TagIcon, list: ListChecks, person: User, status: CircleCheck };
  /** What a chip shows: the prefix (muted) and the value */
  const chipParts = (f: Filter): [string, string] =>
    f.kind === 'tag'
      ? ['#', f.tag]
      : f.kind === 'list'
        ? ['in:', f.name]
        : f.kind === 'person'
          ? ['@', f.name]
          : ['is:', f.done ? m.search_done() : m.search_status_open()];
  function addFilter(f: Filter) {
    if (!filters.some((x) => sameFilter(x, f))) filters.push(f);
    if (typing) query = withoutTyped(query);
    if (query) query += ' ';
    menu = null;
    input?.focus({ preventScroll: true });
  }
  function removeFilter(i: number) {
    filters.splice(i, 1);
    input?.focus({ preventScroll: true });
  }

  /** One row of results: a place, a list, a saved filter, a tag or a task */
  type Hit = {
    key: string;
    label: string;
    /** Muted after the label: a task's list, a list's matching section, a tag's open tasks */
    sub?: string;
    icon?: Component<{ class?: string }> | null;
    iconClass?: string;
    list?: { icon: string | null; color: string | null; inbox: boolean };
    task?: Task;
    event?: CalendarEvent;
    run: () => void;
  };
  const byName = <T,>(all: T[], label: (x: T) => string) =>
    searchLists(
      all.map((x) => ({ name: label(x), x })),
      text,
    ).map((e) => e.x);
  /**
   * Where you can go, by name: the Inbox and every smart view (Anytime and Someday too, hidden from
   * the bar: "I can't find Upcoming and the other default lists"), the tools,
   * Settings.
   */
  const places = $derived.by<Hit[]>(() => {
    if (!typed || tasksOnly) return [];
    const titles = viewTitles();
    const shown = items.placeItems.map((i) => i.id.replace(/^place:/, ''));
    const views: Hit[] = [
      ...items.placeItems.map((i) => ({
        key: i.id,
        label: i.label,
        icon: i.icon,
        iconClass: i.iconClass,
        list: i.list,
        run: i.run,
      })),
      ...['today', 'upcoming', 'anytime', 'someday']
        .filter((v) => !shown.includes(v))
        .map((v) => ({
          key: `place:${v}`,
          label: titles[v]!,
          icon: VIEW_ICONS[v],
          iconClass: VIEW_COLOURS[v],
          run: () => onselect(v),
        })),
      ...items.toolItems
        .filter((i) => i.id !== 'tasks')
        .map((i) => ({ key: i.id, label: i.label, icon: i.icon, run: i.run })),
      {
        key: 'settings',
        label: m.settings_title(),
        icon: SettingsIcon,
        run: () => void openAfterClose(() => (ui.settings = true)),
      },
    ];
    return byName(views, (h) => h.label).slice(0, 4);
  });
  const listName = (id: string) => {
    const l = view.lists.find((x) => x.id === id);
    return l ? (l.inbox ? m.list_inbox() : l.name || m.untitled()) : '';
  };
  /** Lists by name, or by a section's (named after it), and saved filters */
  const lists = $derived.by<Hit[]>(() => {
    if (!typed || tasksOnly) return [];
    const own = view.lists.filter((l) => l.kind !== 'area' && !l.inbox && !l.forRoutine);
    const named = new Set(searchLists(own, text).map((l) => l.id));
    const found: Hit[] = own.flatMap((l): Hit[] => {
      const section = named.has(l.id) ? null : searchLists(l.sections, text)[0];
      if (!named.has(l.id) && !section) return [];
      return [
        {
          key: `list:${l.id}`,
          label: l.name || m.untitled(),
          sub: section ? m.search_list_section({ name: section.name }) : undefined,
          list: l,
          run: () => {
            remember();
            onselect(l.id);
          },
        },
      ];
    });
    const filters: Hit[] = byName(view.filters, (f) => f.name || m.untitled()).map((f) => ({
      key: `filter:${f.id}`,
      label: f.name || m.untitled(),
      list: { icon: f.icon ?? 'lucide:list-filter', color: null, inbox: false },
      run: () => {
        remember();
        onselect(`filter:${f.id}`);
      },
    }));
    // (Named ones before those found by a section.)
    return [...found.filter((h) => !h.sub), ...filters, ...found.filter((h) => h.sub)].slice(0, 4);
  });
  /** Tags whose name has what's typed (with or without its #): their view */
  const tags = $derived.by<Hit[]>(() =>
    !typed || tasksOnly
      ? []
      : searchTags(viewTags, text)
          .slice(0, 5)
          .map((t) => ({
            key: `tag:${t.tag}`,
            label: t.tag,
            sub: t.open ? String(t.open) : undefined,
            icon: Hash,
            run: () => {
              remember();
              onselect(`tag:${t.tag}`);
            },
          })),
  );
  /** Tasks related by meaning to the words typed */
  // (Loaded apart: this search is part of the app's start)
  let related = $state.raw<RelatedByMeaning | null>(null);
  // `text` follows the field once its related tasks are in. Here, after `related`: a pre effect
  // runs as the component sets up, and read it before it was declared (the app's start crashed).
  $effect.pre(() => {
    const f = fieldText;
    if (!related || related.settled(relatedText)) text = f;
  });
  $effect(() => {
    let r: RelatedByMeaning | null = null;
    let gone = false;
    void import('#lib/meaning/related.svelte.js').then(({ RelatedByMeaning }) => {
      if (gone) return;
      related = r = new RelatedByMeaning(() => relatedText);
    });
    return () => {
      gone = true;
      r?.stop();
      related = null;
    };
  });
  const taskHit = (t: Task): Hit => ({
    key: `task:${t.id}`,
    label: t.title || m.untitled(),
    sub: listName(t.listId),
    task: t,
    run: () => {
      remember();
      close();
      onopentask(t);
    },
  });
  /** A related task, with what it matched by in place of its list (ult3oach) */
  const nearHit = (t: Task): Hit => {
    const why = related?.why(text, t);
    if (!why) return taskHit(t);
    const where =
      why.kind === 'title'
        ? m.search_why_title()
        : why.kind === 'file'
          ? (why.name ?? m.search_why_file())
          : why.kind === 'body'
            ? m.search_in_description()
            : m.search_in_checklist();
    const score = related!.scores ? ` ${why.score.toFixed(3)}` : '';
    return {
      ...taskHit(t),
      sub: why.kind === 'title' ? where + score : `${where}: ${why.text}${score}`,
    };
  };
  /** The shown lists' IDs */
  const shownLists = $derived(new Set(view.lists.map((l) => l.id)));
  /**
   * The tasks search looks in: the same array for every letter typed, so the kernel reads them
   * once and not again per letter (eZLsZ4zG: at 10 000 tasks that was most of a letter's time)
   */
  const searchable = $derived(
    [...view.tasks.values()].filter((t) => !t.deletedAt && shownLists.has(t.listId)),
  );
  /** The tasks the words find, and those related by meaning they don't (n232y15P) */
  const tasks = $derived.by<{ found: Hit[]; near: Hit[] }>(() => {
    if (!typed) return { found: [], near: [] };
    const fits = (t: Task) => !tasksOnly || passesFilters(t, filters);
    const hits = (text.trim() ? searchTasks(searchable, text).tasks : searchable).filter(fits);
    const found = [
      ...hits.filter((t) => !t.completedAt),
      ...hits.filter((t) => t.completedAt),
    ].slice(0, tasksOnly ? 30 : 8);
    const near = related
      ? related.rowsAfter(
          text,
          found.map((t) => t.id),
          (id) => view.tasks.get(id),
          (t) => !t.deletedAt && shownLists.has(t.listId) && fits(t),
          tasksOnly ? 10 : 5,
        )
      : [];
    return { found: found.map(taskHit), near: near.map(nearHit) };
  });
  /** The shown calendars' events it finds (zwPKuwNj): title, location, notes */
  const events = $derived.by<Hit[]>(() =>
    !typed || tasksOnly
      ? []
      : searchEvents(view.calendars, calendars.occurrences, words, Date.now(), 5).map((e) => ({
          key: `event:${e.calendar.id}:${e.key}`,
          label: e.title || m.untitled(),
          sub: eventWhen(e, nav.today),
          event: e,
          run: () => {
            remember();
            // (Its sheet after the search's Back: openAfterClose)
            void openAfterClose(() => calendars.open(e));
          },
        })),
  );
  /** Ask's question check, loaded with Ask's flag on (not part of the start: the start budget).
   * Loaded as the search mounts, so it's here before anything is typed. */
  let readsLikeQuestion = $state.raw<((text: string) => boolean) | null>(null);
  $effect(() => {
    if (!askFlag.on()) return void (readsLikeQuestion = null);
    void import('#lib/ai/question.js').then((q) => (readsLikeQuestion = q.readsLikeQuestion));
  });
  /** Ask (cNWkU9Bm, behind Ask's flag): on top when the words read like a question
   * (from the text alone, so the row Enter opens doesn't change after the fact) */
  const ask = $derived.by<Hit[]>(() => {
    if (!readsLikeQuestion || !typed || tagTyping || !readsLikeQuestion(text)) return [];
    // Kept as shown: picking closes the search first, which empties its text
    const question = text.trim();
    return [
      {
        key: 'ask:',
        label: m.ask_row({ question }),
        icon: AskIcon,
        run: () => openAsk(question),
      },
    ];
  });
  const groups = $derived(
    [
      { label: m.ask_title(), hits: ask },
      { label: m.nav_bar_places(), hits: places },
      { label: m.nav_lists(), hits: lists },
      { label: m.tags(), hits: tags },
      { label: m.tool_tasks(), hits: tasks.found },
      { label: m.search_events(), hits: events },
      // The related tasks, under a heading of their own at the end (ult3oach), so the row Enter
      // opens doesn't change as they come.
      { label: m.search_related(), hits: tasks.near },
    ].filter((g) => g.hits.length),
  );
  /** What Enter opens: the first row */
  const first = $derived(groups[0]?.hits[0]);
  function remember() {
    recentSearches.remember(query);
  }
  function pick(h: Hit) {
    if (h.task) return h.run();
    // (Places don't count as a search to remember: the name of a view isn't one.)
    close();
    h.run();
  }
</script>

{#snippet hl(text: string)}
  {#each highlight(text, words) as p, i (i)}{#if p.hit}<mark
        class="bg-highlight text-foreground rounded-xs">{p.text}</mark
      >{:else}{p.text}{/if}{/each}
{/snippet}

<!-- A kind's values, or what can follow a typed prefix: a tap turns one into a chip -->
{#snippet optionRows(kind: FilterKind)}
  <div class="flex flex-col" data-testid="fs-options">
    <div class="fs-label text-muted-foreground px-2.5 font-semibold">{kindLabel(kind)}</div>
    {#each options as o (o.key)}
      <button
        type="button"
        class="fs-row text-row flex w-full items-center gap-2.5 rounded-xl px-2.5 text-left"
        data-testid="fs-option"
        onpointerdown={(e) => e.preventDefault()}
        onclick={() => addFilter(o.filter)}
      >
        {#if o.filter.kind === 'tag'}
          <span class="grid size-5 shrink-0 place-items-center" aria-hidden="true"
            ><span class="size-2.5 rounded-full {colorBg(app.tagColor(o.filter.tag))}"></span></span
          >
        {:else if o.filter.kind === 'list'}
          {@const id = o.filter.listId}
          {@const l = view.lists.find((x) => x.id === id)}
          {#if l}<ListIcon
              list={l}
              class={cn('size-5', l.inbox && !l.color && 'text-inbox')}
            />{/if}
        {:else if o.filter.kind === 'person'}
          <MemberAvatar
            userId={o.filter.userId}
            email={o.filter.userId === me ? (app.me?.email ?? null) : null}
            class="size-5"
          />
        {:else if o.filter.done}
          <CircleCheck class="text-muted-foreground size-5 shrink-0" />
        {:else}
          <Circle class="text-muted-foreground size-5 shrink-0" />
        {/if}
        <span class="min-w-0 flex-1 truncate">{o.label}</span>
      </button>
    {/each}
    {#if !options.length}
      <p class="text-muted-foreground py-4 text-center text-sm">{m.search_none()}</p>
    {/if}
  </div>
{/snippet}

{#if open}
  <button
    type="button"
    class={cn(
      'bg-scrim/60 fixed inset-0 z-(--z-overlay) duration-(--motion-sheet) transition-opacity',
      (docking || gone || !shadeIn) && 'pointer-events-none opacity-0',
    )}
    aria-label={m.close_details()}
    data-testid="fs-scrim"
    bind:this={scrimEl}
    onclick={() => {
      if (performance.now() - liftedAt > 500) dismiss();
    }}
  ></button>
  <div
    class={cn(
      'fs-float text-popover-foreground fixed flex flex-col overflow-hidden',
      // (Not while it docks: it fades out where it is, whole, and the top-only corners of the
      // bar's card showed square bottom ones as it went.)
      !rising && 'fs-settled',
    )}
    style:left="{at.left}px"
    style:width="{at.width}px"
    style:top
    style:max-height="calc({roomTop}px - env(safe-area-inset-top) - var(--fs-lift, 0.5rem) -
    0.75rem)"
    data-fs-float-card
    role="dialog"
    aria-label={m.view_search()}
    data-testid="fs-float"
    bind:this={floatEl}
  >
    <!-- (No grip: it still goes with a swipe down, the effect above) -->
    <div class="fs-scroll flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
      {#if menu === 'kinds'}
        <!-- The filter button: the kinds with an example each, and how the terms work -->
        <div class="flex flex-col" data-testid="fs-filter-kinds">
          <div class="fs-label text-muted-foreground px-2.5 font-semibold">
            {m.search_filter_by()}
          </div>
          {#each FILTER_PREFIXES as [kind] (kind)}
            {@const Icon = kindIcon[kind]}
            <button
              type="button"
              class="fs-row text-row flex w-full items-center gap-2.5 rounded-xl px-2.5 text-left"
              data-testid="fs-filter-kind"
              onpointerdown={(e) => e.preventDefault()}
              onclick={() => (menu = kind)}
            >
              <Icon class="text-muted-foreground size-5 shrink-0" />
              <span class="min-w-0 flex-1 truncate">{kindLabel(kind)}</span>
              <span class="text-muted-foreground shrink-0 text-sm">{kindExample(kind)}</span>
            </button>
          {/each}
          <div
            class="text-muted-foreground mt-1 flex flex-col gap-1 border-t px-2.5 pt-2.5 pb-1 text-sm"
          >
            <p>{m.search_filter_help_type()}</p>
            <p>{m.search_filter_help_example()}</p>
            <p>{m.search_filter_help_rule()}</p>
          </div>
        </div>
      {:else if menu}
        {@render optionRows(menu)}
      {:else if !typed && !typing}
        <SearchRecents
          {items}
          searches={recentSearches.current}
          onitem={pickItem}
          onsearch={(q) => {
            query = q;
            input?.focus({ preventScroll: true });
          }}
        />
      {:else}
        {#if typing && options.length}{@render optionRows(typing.kind)}{/if}
        <div class="fs-results flex flex-col" data-testid="fs-results">
          {#each groups as g (g.label)}
            <div class="flex flex-col">
              <div class="fs-label text-muted-foreground px-2.5 font-semibold">{g.label}</div>
              {#each g.hits as h (h.key)}
                <button
                  type="button"
                  class={cn(
                    'fs-row text-row flex w-full items-center gap-2.5 rounded-xl px-2.5 text-left',
                    first === h && 'bg-accent',
                  )}
                  data-testid="fs-result"
                  data-fs-kind={h.key.split(':')[0]}
                  onclick={() => pick(h)}
                >
                  {#if h.task}
                    {@const t = h.task}
                    <span class="grid size-5 shrink-0 place-items-center">
                      {#if t.kind === 'note'}
                        <NoteMark priority={t.priority} aria-label={m.note()} />
                      {:else}
                        <TaskCheckbox
                          mark
                          checked={!!t.completedAt}
                          cancelled={t.cancelled}
                          class={cn(
                            TASK_CHECKBOX,
                            t.priority &&
                              !t.completedAt &&
                              `${priority(t.priority).border} ${priority(t.priority).fill}`,
                          )}
                        />
                      {/if}
                    </span>
                  {:else if h.event}
                    <span class="grid size-5 shrink-0 place-items-center" aria-hidden="true"
                      ><span class="size-2.5 rounded-full {calendarDot(h.event.calendar.color)}"
                      ></span></span
                    >
                  {:else if h.list}
                    <ListIcon
                      list={h.list}
                      class={cn('size-5', h.list.inbox && !h.list.color && 'text-inbox')}
                    />
                  {:else if h.icon}
                    <h.icon class={cn('size-5 shrink-0', h.iconClass ?? 'text-muted-foreground')} />
                  {/if}
                  <span
                    class={cn(
                      'min-w-0 flex-1 truncate',
                      h.task?.completedAt && 'text-muted-foreground',
                    )}>{@render hl(h.label)}</span
                  >
                  {#if h.sub}
                    <span class="max-w-[40%] shrink-0 truncate text-xs opacity-60">{h.sub}</span>
                  {/if}
                </button>
              {/each}
            </div>
          {/each}
          {#if !groups.length}
            <p class="text-muted-foreground py-6 text-center text-sm">{m.search_none()}</p>
          {/if}
        </div>
      {/if}
    </div>
    {#if filters.length}
      <!-- (The field at the card's top, its filters under it) -->
      <div class="-order-1 flex shrink-0 flex-wrap gap-1.5 px-1" data-testid="fs-filter-chips">
        {#each filters as f, i (i)}
          {@const [prefix, value] = chipParts(f)}
          <button
            type="button"
            class="bg-fill-quiet flex h-8 max-w-48 items-center gap-1.5 rounded-full ps-3 pe-2.5 text-sm"
            data-testid="fs-filter-chip"
            aria-label={m.search_remove_filter({ name: `${prefix}${value}` })}
            onpointerdown={(e) => e.preventDefault()}
            onclick={() => removeFilter(i)}
          >
            <span class="truncate"><span class="text-muted-foreground">{prefix}</span>{value}</span>
            <X class="text-muted-foreground size-3 shrink-0" />
          </button>
        {/each}
      </div>
    {/if}
    <label
      class="fs-field bg-fill-quiet text-row order-first flex shrink-0 items-center gap-2.5 rounded-full ps-3 pe-1.5"
    >
      <Search class="text-muted-foreground size-5 shrink-0" />
      <input
        bind:this={input}
        bind:value={query}
        type="search"
        enterkeyhint="search"
        autocomplete="off"
        class="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-base outline-none [&::-webkit-search-cancel-button]:hidden"
        placeholder={m.search_placeholder()}
        aria-label={m.view_search()}
        data-testid="fs-input"
        oninput={() => (menu = null)}
        onkeydown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            close();
          } else if (e.key === 'Enter' && menu === 'kinds') {
            e.preventDefault();
          } else if (
            e.key === 'Enter' &&
            options[0] &&
            (menu || (typing && (!tagTyping || tasksOnly)))
          ) {
            e.preventDefault();
            addFilter(options[0].filter);
          } else if (e.key === 'Enter') {
            // The first row for what's typed, not the list held for its related tasks
            flushSync(() => (text = fieldText));
            if (!first) return;
            e.preventDefault();
            pick(first);
          } else if (e.key === 'Backspace' && !query && filters.length) {
            e.preventDefault();
            filters.pop();
          }
        }}
      />
      {#if query}
        <button
          type="button"
          class="text-muted-foreground grid size-8 shrink-0 place-items-center rounded-full"
          aria-label={m.action_clear()}
          onclick={() => {
            query = '';
            input?.focus({ preventScroll: true });
          }}><X class="size-4" /></button
        >
      {/if}
      <button
        type="button"
        class={cn(
          'text-muted-foreground grid size-8 shrink-0 place-items-center rounded-full',
          (menu || filters.length > 0) && 'bg-accent text-foreground',
        )}
        aria-label={m.search_filter()}
        aria-pressed={menu !== null}
        data-testid="fs-filter-button"
        onpointerdown={(e) => e.preventDefault()}
        onclick={() => (menu = menu ? null : 'kinds')}><ListFilter class="size-4" /></button
      >
    </label>
  </div>
{/if}

<style>
  .fs-float {
    /* Over the bar: its card shrinks back (and grows again) under this. */
    translate: 0 -100%;
    transform-origin: 50% 100%;
    z-index: calc(var(--z-overlay) + 1);
    background: var(--popover);
    padding: var(--fs-pad, 0.375rem);
    gap: var(--fs-field-gap, 0.375rem);
    /* Its grip and rows where the bar's card has them (MobileNavMenu: the card's padding, the grip,
       its 1px gap and the Go to card's own padding), so the second tap moves nothing at the top. */
    padding-top: round(0.375rem, 1px);
    border-radius: var(--fs-radius, 26px) var(--fs-radius, 26px) 0 0;
    transition:
      border-radius var(--fs-ms, 280ms) var(--ease-sheet),
      box-shadow var(--fs-ms, 280ms);
  }
  .fs-float.fs-settled {
    border-radius: var(--fs-radius, 26px);
    /* (surface-float's edge and shadow; the islands give it their material: islands.css) */
    box-shadow:
      0 0 0 1px var(--outline),
      var(--shadow-float);
  }
  :global(html[data-fs-float] [data-testid='nav-menu-go'] [data-fs-card]) {
    visibility: hidden;
  }
  .fs-results {
    gap: var(--fs-group, 0.5rem);
  }
  .fs-row {
    height: var(--fs-row, 2.375rem);
    flex: none;
  }
  .fs-label {
    font-size: var(--fs-label, 0.75rem);
    padding-top: var(--fs-label-top, 0.125rem);
    padding-bottom: var(--fs-label-bottom, 0.125rem);
  }
  .fs-field {
    height: var(--fs-field, 2.75rem);
  }
  /* (Animations off: the system's setting or Settings › Appearance, both in <html data-motion>) */
  :global(:where(html[data-motion='reduced'])) .fs-float {
    transition: none;
  }
</style>
