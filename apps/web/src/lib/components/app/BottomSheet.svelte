<script lang="ts" module>
  import { part } from '#lib/lazy.svelte.js';

  /** Phones' scrollbar in a sheet (osXbhT2k): loaded as the first sheet opens, not with the start */
  const indicatorPart = part(() => import('./SheetScrollIndicator.svelte'));

  /**
   * Open sheets, the newest last: Escape closes only the top one. Not one sliding away: Escape
   * right after ⋯'s item on a phone (Comment) did nothing (fjBZ4plg).
   */
  const stack: symbol[] = [];

  /**
   * Sheets open now (not closing). From when the first has slid in until the last starts to go,
   * `<html data-sheets>`: under it a card open in place lets go of its inner layers (layout.css),
   * so what's under the sheet holds less for the GPU to keep (F0RPFlqQ). Both while the backdrop
   * dims the page, and not in between when a sheet opens another (⋯ → Activity).
   */
  const up: symbol[] = [];
  /** Takes `id` out of `list`; whether it was there */
  function drop(list: symbol[], id: symbol) {
    const i = list.indexOf(id);
    if (i >= 0) list.splice(i, 1);
    return i >= 0;
  }
  function covered() {
    document.documentElement.toggleAttribute('data-sheets', up.length > 0);
  }
</script>

<script lang="ts">
  import { thud } from '#lib/haptics.js';
  import { shadeBars } from '#lib/bar-colour.js';
  import { EASE as SHEET_EASE, MOTION, reducedMotion } from '#lib/motion.svelte.js';
  import {
    SHEET_HALF,
    letGoSpeed,
    settleSheet,
    sheetRises,
    track,
    type DragSamples,
  } from '#lib/sheet.js';
  import { slowed } from '#lib/animation-speed.js';
  import { Portal } from 'bits-ui';
  import { tick, untrack, type Snippet } from 'svelte';
  import { closeOnBack } from '#lib/back.svelte.js';
  import {
    focusOwner,
    hasOverlayHost,
    heightWithoutKeyboard,
    holdKeyboardResize,
    holdOverlay,
    imeMotion,
    keyboardOverlaid,
  } from '#lib/keyboard.svelte.js';
  import { cn } from '#lib/utils.js';
  import { animateLayout } from '#lib/motion/runtime/self-check.js';
  import { tabbable } from 'tabbable';
  import { CHECKLIST_HOLD_MS } from '#lib/dnd.js';

  /**
   * A bottom sheet for phones, with its own touch handling (vaul's snap points snapped back too
   * often). Two kinds:
   *
   * - `detents`: the full screen high, resting half open or (`expanded`) all the way up. Focusing
   *   something to type in expands it. An element marked `data-sheet-footer` stays at the bottom
   *   of the screen in both places (a `sheetexpand` event from inside expands it); `data-sheet-scroll` marks the part that scrolls (only while
   *   expanded: half open, a drag anywhere moves the sheet).
   * - otherwise as high as its content, for pickers and menus. It floats like Browse's card:
   *   inset from the sides and the bottom (layout.css `--sheet-float-*`), all corners round.
   *   `edge`: one that fills the screen's height (Settings) stays edge to edge, round on top.
   *
   * Dragging: anywhere outside a scrolled part (and in it, down from its top). On letting go, a
   * flick goes on to the next place in its direction; a slow drag to the nearest, where closing
   * wins from 30% of the way down. `data-sheet-no-drag` opts out.
   */
  let {
    open = $bindable(false),
    expanded = $bindable(false),
    detents = false,
    rest = null,
    edge = false,
    back = true,
    instant = false,
    label,
    ref = $bindable(null),
    class: className = '',
    testid,
    children,
    onopened,
    onclosed,
  }: {
    open: boolean;
    /** With `detents`: all the way up instead of half open */
    expanded?: boolean;
    detents?: boolean;
    /**
     * With `detents`: half open is at most this much of the screen, less when it holds less (a
     * notebook's note, 0.75: 1Gbh2nbZ, oZtyoQIa); null: SHEET_HALF
     */
    rest?: number | null;
    /** A tall sheet (Settings) edge to edge with round top corners, not floating */
    edge?: boolean;
    /** Back closes it first (default); off where the opener keeps its own history entry */
    back?: boolean;
    /** Opens where it rests at once, no slide (what the page started with a link to: oK7mVfLD) */
    instant?: boolean;
    /** For screen readers */
    label: string;
    ref?: HTMLElement | null;
    class?: string;
    testid?: string;
    children: Snippet;
    /** Once it has slid in after opening */
    onopened?: () => void;
    /** Once it's out of sight after closing */
    onclosed?: () => void;
  } = $props();

  const EASE = SHEET_EASE.sheet;
  /** Slides: in, away, to another place */
  const OPEN_MS = MOTION.sheet;
  const CLOSE_MS = MOTION.sheetOut;
  /** As long as it takes to come */
  const moveMs = () => MOTION.sheet;
  /** Reduced motion: no sliding, the sheet and its backdrop only fade */
  const fadeMs = () => MOTION.fade;
  const reduced = reducedMotion;
  const HALF = SHEET_HALF;

  /** Ends short of the top: floats, inset from the sides and the bottom (A32) */
  const floating = $derived(!detents && !edge);

  const id = Symbol();

  closeOnBack(
    () => back && open,
    () => (open = false),
  );
  /** Rendered: open, or on its way out */
  let mounted = $state(false);
  $effect(() => {
    // (Failing offline, it's asked again next time.)
    if (mounted) indicatorPart.load().catch(() => {});
  });
  let sheet = $state<HTMLElement | null>(null);
  let backdrop = $state<HTMLElement | null>(null);
  /** The backdrop's colour, taken once (the browser's bar dims with it) */
  let scrim: string | undefined;
  /** The thud as it settles, until a finger takes it again */
  let thudTimer: ReturnType<typeof setTimeout> | undefined;
  /** How far it's pushed down from fully open, in px (applied directly, every frame of a drag) */
  let offset = 0;
  let height = 0;
  let dragging = false;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  let openTimer: ReturnType<typeof setTimeout> | undefined;
  /** Milliseconds for the next slide (shorter after a fast flick) */
  let nextMs = 0;
  /** When the slide in progress ends (performance.now()) */
  let slideEnd = 0;
  /** What had the focus before it opened: it gets it back on closing */
  let opener: HTMLElement | null = null;

  /** Full screen, or as high as its max-height lets it be */
  function atMost() {
    if (detents || !sheet) return true;
    return sheet.offsetHeight >= parseFloat(getComputedStyle(sheet).maxHeight) - 1;
  }
  /** As high as what it holds needs (its scrolling part all shown, and the footer) */
  function natural() {
    const scroll = sheet?.querySelector<HTMLElement>('[data-sheet-scroll]');
    if (!sheet || !scroll) return Infinity;
    const footer = sheet.querySelector<HTMLElement>('[data-sheet-footer]');
    // The scroller fills the sheet; what it holds ends at its last child (and its spacer).
    let bottom = scroll.getBoundingClientRect().top;
    for (const c of scroll.children) bottom = Math.max(bottom, c.getBoundingClientRect().bottom);
    const spacer = parseFloat(getComputedStyle(scroll, '::after').height) || 0;
    const content = bottom + scroll.scrollTop + spacer - sheet.getBoundingClientRect().top;
    return Math.ceil(content + (footer?.offsetHeight ?? 0));
  }
  /** Half open: up to `rest` (HALF) of the screen, less when what it holds is shorter. */
  const halfOffset = () =>
    detents
      ? Math.max(0, height - Math.min(Math.round(innerHeight * (rest ?? HALF)), natural()))
      : 0;
  const restOffset = () => (detents && !expanded ? halfOffset() : 0);

  /**
   * `half`: halfOffset(), when it's known already (it reads the layout: after a write, that
   * restyles the sheet again)
   */
  function apply(y: number, ms = 0, half = halfOffset()) {
    offset = y;
    const el = sheet;
    if (!el) return;
    slideEnd = performance.now() + ms;
    const fade = ms > 0 && reduced();
    const transition = ms && !fade ? `transform ${ms}ms ${EASE}` : 'none';
    // (No custom property eases with it: one that inherits restyled all of the sheet on the main
    // thread every frame of its slide, EgLKdD4K.)
    el.style.transition = fade
      ? `opacity ${fadeMs()}ms linear`
      : ms
        ? `transform ${ms}ms ${EASE}, border-radius ${ms}ms ${EASE}, border-color ${ms}ms ${EASE}`
        : 'none';
    if (fade) el.style.opacity = y >= height ? '0' : '1';
    el.style.transform = `translate3d(0, ${y}px, 0)`;
    if (detents) {
      // Rounded while it's a sheet, square once it fills the screen: over its last 48 px.
      const r = `${Math.round(Math.min(1, Math.max(0, y / 48)) * radius)}px`;
      el.style.borderTopLeftRadius = el.style.borderTopRightRadius = r;
      el.style.borderTopColor = y > 1 ? '' : 'transparent';
    }
    // (Half open from the start, in its markup: set in the tap that built it, this restyled all of
    // it again, gKHkGl2Q.)
    el.toggleAttribute('data-half', detents && y > 1);
    // How much of the screen it covers where it rests (for what's scrolled into sight above it)
    el.dataset.covers = String(Math.round(height - (detents && !expanded ? half : 0)));
    const footer = el.querySelector<HTMLElement>('[data-sheet-footer]');
    if (footer && detents) {
      // Up by as much as the sheet is down, until it's below half open: then it goes along.
      footer.style.transition = transition;
      footer.style.transform = `translate3d(0, ${-Math.min(Math.max(y, 0), half)}px, 0)`;
    }
    if (backdrop) {
      const from = half;
      // (Read before the writes below: after them it would restyle the sheet and the shade.)
      scrim ??= getComputedStyle(backdrop).backgroundColor;
      backdrop.style.transition = ms ? `opacity ${fade ? fadeMs() : ms}ms ${EASE}` : 'none';
      const shade = String(Math.min(1, Math.max(0, 1 - (y - from) / Math.max(1, height - from))));
      backdrop.style.opacity = shade;
      shadeBars(id, Number(shade), scrim, ms ? (fade ? fadeMs() : ms) : 0);
    }
  }

  /** Its top corners (rounded-t-sheet, from --radius-sheet), in px: taken when it opens */
  let radius = 0;
  function measure() {
    // A floating sheet's bottom is above the screen's: it must go that far further to be gone
    if (sheet)
      height =
        sheet.offsetHeight + (floating ? parseFloat(getComputedStyle(sheet).bottom) || 0 : 0);
  }

  async function show() {
    clearTimeout(closeTimer);
    /** halfOffset(), read with the rest as it's built */
    let half: number | null = null;
    if (!mounted) {
      const active = focusOwner();
      opener = active instanceof HTMLElement && active !== document.body ? active : null;
      expanded = false;
      mounted = true;
      await tick();
      if (!sheet) return;
      // Everything it reads first, then what it writes (gKHkGl2Q): a read after a write restyles
      // all that was written again (a probe put in the page for its corners restyled all of it).
      radius = parseFloat(getComputedStyle(sheet).borderTopLeftRadius) || 0;
      if (backdrop) scrim ??= getComputedStyle(backdrop).backgroundColor;
      measure();
      half = halfOffset();
      apply(height, 0, half);
      if (reduced() && !instant) sheet.style.opacity = '0';
      // Starts from below the screen, not from where it's going.
      void sheet.offsetHeight;
      // Unless something in it took the focus already (a new task's title).
      if (!sheet.contains(document.activeElement)) sheet.focus({ preventScroll: true });
    }
    if (open && !stack.includes(id)) stack.push(id);
    for (const el of [sheet, backdrop]) if (el) el.style.pointerEvents = '';
    half ??= halfOffset();
    apply(detents && !expanded ? half : 0, instant ? 0 : OPEN_MS, half);
    // Its shade is coming: one handed over to it can go (the phone nav menu's, YNMvJjmV).
    sheetRises();
    clearTimeout(openTimer);
    if (!up.includes(id)) up.push(id);
    openTimer = setTimeout(
      () => {
        if (!open) return;
        covered();
        onopened?.();
      },
      instant ? 0 : slowed(reduced() ? fadeMs() : OPEN_MS),
    );
  }

  /** Its slide or fade still on its way */
  const slides = () =>
    (sheet?.getAnimations() ?? []).filter(
      (a) =>
        a instanceof CSSTransition &&
        (a.transitionProperty === 'transform' || a.transitionProperty === 'opacity'),
    );

  function hide() {
    clearTimeout(openTimer);
    if (drop(up, id)) requestAnimationFrame(() => up.length || covered());
    drop(stack, id);
    if (!mounted) return;
    // (Read before the writes below, gKHkGl2Q: after them, it restyled all of the sheet again.)
    const half = halfOffset();
    const active = document.activeElement;
    if (active instanceof HTMLElement && sheet?.contains(active)) active.blur();
    refocus();
    // Taps go through to what's below while it slides away.
    for (const el of [sheet, backdrop]) if (el) el.style.pointerEvents = 'none';
    const ms = nextMs || CLOSE_MS;
    nextMs = 0;
    // (Standing on the app's keyboard, which goes as it closes: its bottom comes down that far,
    // and a full-height one grows by as much. Gone by its height alone, the rest showed at the
    // screen's bottom until it was taken away.)
    apply(height + (floating ? 0 : liftTo), ms, half);
    clearTimeout(closeTimer);
    const gone = () => {
      clearTimeout(closeTimer);
      mounted = false;
      onclosed?.();
    };
    closeTimer = setTimeout(
      () => {
        // Its slide starts with the first frame after this, which a busy phone draws late: still
        // sliding by now, it stays until it's out (it vanished on the way, or never slid,
        // xDzlhfj8). A page that draws no frames (in the background) doesn't wait for good.
        const sliding = slides();
        if (!sliding.length) return gone();
        const limit = (closeTimer = setTimeout(gone, 2000));
        void Promise.allSettled(sliding.map((a) => a.finished)).then(() => {
          // (Opened again meanwhile: `show` cleared the timer.)
          if (closeTimer === limit && !open) gone();
        });
      },
      slowed(reduced() ? fadeMs() : ms) + 20,
    );
  }

  /**
   * Back to the opener, unless something else took the focus meanwhile (another sheet) or it's a
   * field (that would bring the phone's keyboard up).
   */
  function refocus() {
    const el = opener;
    opener = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    if (!el?.isConnected || editable(el)) return;
    el.focus({ preventScroll: true });
  }

  $effect(() => {
    if (open) void untrack(show);
    else untrack(hide);
  });

  $effect(() => () => {
    clearTimeout(closeTimer);
    clearTimeout(openTimer);
    clearTimeout(thudTimer);
    // (Gone while open, a sheet's logout taking the app away: the bar's colour back.)
    shadeBars(id, 0, scrim ?? '');
    if (drop(up, id)) covered();
    const i = stack.indexOf(id);
    if (i >= 0) stack.splice(i, 1);
  });

  // Up or down when told to (a field got focus, or the details asked).
  $effect(() => {
    void expanded;
    untrack(() => {
      if (open && sheet && !dragging) apply(restOffset(), moveMs());
    });
  });

  // Content or keyboard changed its height: stay in place.
  $effect(() => {
    const el = sheet;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      measure();
      if (!open || dragging) return;
      // Sliding in, it carries on to the new place instead of jumping there.
      const left = slideEnd - performance.now();
      if (left > 16 && restOffset() === offset) return;
      apply(restOffset(), left > 16 ? Math.round(left) : 0);
    });
    ro.observe(el);
    // What it holds growing or shrinking moves a half-open sheet's edge.
    for (const c of el.querySelectorAll('[data-sheet-scroll] > *')) ro.observe(c);
    return () => ro.disconnect();
  });

  // The page doesn't bounce or pull to refresh behind it.
  $effect(() => {
    if (!mounted) return;
    const root = document.documentElement;
    const before = root.style.overscrollBehaviorY;
    root.style.overscrollBehaviorY = 'none';
    return () => {
      root.style.overscrollBehaviorY = before;
    };
  });

  // It ends where the keyboard starts: the browser resizes the page (see holdKeyboardResize).
  // Then what's being typed is scrolled back into view.
  $effect(() => {
    if (!mounted || hasOverlayHost()) return;
    const release = holdKeyboardResize();
    const vv = window.visualViewport;
    const onresize = () => requestAnimationFrame(reveal);
    vv?.addEventListener('resize', onresize);
    return () => {
      vv?.removeEventListener('resize', onresize);
      release();
    };
  });

  /**
   * The app: the keyboard slides over the page while a sheet is up (holdOverlay), and the sheet
   * rides it, its bottom (`--sheet-kb`, layout below) going up and down with the keyboard's own
   * timing and curve as the app tells it at the start (`imeMotion`). Shrunk instead, the WebView
   * went to the keyboard's end the moment it started: the sheet jumped there in one frame, over a
   * band of the window's background until the keyboard had slid over it (iwQpKEu7).
   */
  $effect(() => {
    if (!mounted) return;
    return holdOverlay() ?? undefined;
  });
  /** Where the sheet's bottom stands over the keyboard (px), and its motion there */
  let liftTo = 0;
  let lift: Animation | null = null;
  let revealTimer = 0;
  /**
   * Bumped when a field in it takes the focus: its own field focused after it opened over a
   * keyboard that's up (no motion of the keyboard's to rerun it) stands it on the keyboard
   */
  let focused = $state(0);
  $effect(() => {
    const el = sheet;
    if (!el) return;
    // (Untracked: a field focused by an effect fires this inside it, and `focused++` read there
    // made that effect depend on it and run again. A new note's title, selected once, lost its
    // selection to the caret at its end, i8WedYUG.)
    const on = () => untrack(() => focused++);
    el.addEventListener('focusin', on);
    return () => el.removeEventListener('focusin', on);
  });
  $effect(() => {
    const m = imeMotion.current;
    const el = sheet;
    void focused;
    if (!el || !mounted) {
      // (A new sheet element stands at the screen's bottom until told otherwise.)
      lift?.cancel();
      lift = null;
      liftTo = 0;
      return;
    }
    untrack(() => {
      // (Only for a field being typed in: a keyboard gone without a motion, the app put away
      // with it up, leaves its last top behind. And against the page's full height: a page
      // shrunk for a keyboard that's up grows back once the sheet holds it over the page.)
      // (Its own field, or the stand-in for one, primeKeyboard: a field behind it that let it
      // open lets go right after, and the keyboard goes. ⋯ tapped while a phone's task card's
      // title had it: the sheet stood on that keyboard at once and slid down with it as it went,
      // in from the screen's middle, hfoio4mw.)
      const active = document.activeElement;
      const typing = editable(active) && (el.contains(active) || focusOwner() !== active);
      const to =
        keyboardOverlaid.current && typing && m?.top != null
          ? Math.max(0, heightWithoutKeyboard() - m.top)
          : 0;
      if (to === liftTo) return;
      // (From where it's drawn now, a motion still going included.)
      const from = parseFloat(getComputedStyle(el).getPropertyValue('--sheet-kb')) || 0;
      liftTo = to;
      lift?.cancel();
      lift = null;
      el.style.setProperty('--sheet-kb', `${to}px`);
      // The keyboard's own duration and curve, not the slowed lab's: it moves with the keyboard.
      // Only one starting now: a sheet opened over a keyboard that's up stands on it at once.
      const ms = m && performance.now() - m.at < 250 && !reduced() ? m.ms : 0;
      if (ms > 0)
        lift = animateLayout(
          el,
          [{ '--sheet-kb': `${from}px` }, { '--sheet-kb': `${to}px` }],
          { duration: ms, easing: m!.easing },
          // (A transform would leave a tall sheet's top off the screen: it ends shorter on it.)
          "a sheet's bottom standing on the app's keyboard as it slides over the page",
        );
      // (On the keyboard's clock: it moves from when it says it does, not from this frame's
      // commit, a frame or more later; started then, the keyboard covered the sheet's bottom as
      // it came, eZLsZ4zG. Never after this frame's time, which `at`, read later in it, can be:
      // a start ahead of it shows nothing, the sheet at its end, for that frame.)
      if (lift) lift.startTime = Math.min(m!.at, Number(document.timeline.currentTime ?? m!.at));
      clearTimeout(revealTimer);
      revealTimer = window.setTimeout(reveal, ms);
    });
  });
  $effect(() => () => {
    clearTimeout(revealTimer);
    lift?.cancel();
  });

  const editable = (el: Element | null) =>
    !!el && (el.matches('input, textarea') || (el as HTMLElement).isContentEditable);

  /** Scrolls what's being typed into view above the keyboard. */
  function reveal() {
    const el = document.activeElement as HTMLElement | null;
    if (!sheet || !el || !sheet.contains(el) || !editable(el)) return;
    const scroller = el.closest<HTMLElement>('[data-sheet-scroll]');
    if (!scroller) return;
    let rect = el.getBoundingClientRect();
    if (el.isContentEditable) {
      const sel = getSelection();
      const r = sel?.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null;
      if (r?.height) rect = r;
    }
    const box = scroller.getBoundingClientRect();
    if (rect.bottom > box.bottom - 12) scroller.scrollTop += rect.bottom - box.bottom + 12;
    else if (rect.top < box.top) scroller.scrollTop -= box.top - rect.top + 8;
  }

  function onfocusin(e: FocusEvent) {
    if (!editable(e.target as Element)) return;
    if (detents) expanded = true;
  }

  // Touch handling
  type Gesture = {
    x: number;
    y: number;
    base: number;
    mode: 'pending' | 'drag' | 'ignore';
    target: Element;
    /** When it was pressed */
    t0: number;
    samples: DragSamples;
    /** What the finger went beyond the slop before the sheet followed: where it's let go counts it */
    lost: number;
  };
  let g: Gesture | null = null;

  /** Something between the touch and the sheet is scrolled down (so a pull down scrolls it). */
  function scrolledBack(el: Element | null) {
    for (; el && el !== sheet; el = el.parentElement)
      if (el.scrollTop > 0 && el.scrollHeight > el.clientHeight) return true;
    return false;
  }
  /** Something between the touch and the sheet can scroll further down */
  function scrollsOn(el: Element | null) {
    for (; el && el !== sheet; el = el.parentElement) {
      if (el.scrollHeight <= el.clientHeight + 1) continue;
      const overflow = getComputedStyle(el).overflowY;
      if (
        (overflow === 'auto' || overflow === 'scroll') &&
        el.scrollTop + el.clientHeight < el.scrollHeight - 1
      )
        return true;
    }
    return false;
  }

  /** Stops following the touched node itself (see `follow`) */
  let unfollow = () => {};
  /**
   * A touch's events go to the node it started on. The note's placeholder replaced by its editor
   * mounting under the finger, the rest of a drag's touches never reached the sheet and it stayed
   * where the drag had got to. So they're listened to there too, used only while that node is out
   * of the sheet (in it, they come up to the sheet's own listeners).
   */
  function follow(node: EventTarget | null) {
    unfollow();
    if (!(node instanceof Node) || node === sheet) return;
    const away = () => !sheet?.contains(node);
    const move = (e: Event) => away() && ontouchmove(e as TouchEvent);
    const end = (e: Event) => {
      if (away()) ontouchend(e as TouchEvent);
      unfollow();
    };
    node.addEventListener('touchmove', move, { passive: false });
    node.addEventListener('touchend', end);
    node.addEventListener('touchcancel', end);
    unfollow = () => {
      node.removeEventListener('touchmove', move);
      node.removeEventListener('touchend', end);
      node.removeEventListener('touchcancel', end);
      unfollow = () => {};
    };
  }

  function ontouchstart(e: TouchEvent) {
    clearTimeout(thudTimer);
    follow(e.touches.length === 1 ? e.target : null);
    const t = e.touches[0];
    // What's under the finger now: something in it may have just moved there (Settings finishes
    // its slide on a touch), while the event still names what was there before.
    const hit = t && document.elementFromPoint(t.clientX, t.clientY);
    const target = hit && sheet?.contains(hit) ? hit : (e.target as Element);
    if (e.touches.length !== 1 || !t || target.closest('[data-sheet-no-drag]')) {
      g = null;
      return;
    }
    g = {
      x: t.clientX,
      y: t.clientY,
      base: offset,
      mode: 'pending',
      target,
      t0: e.timeStamp,
      samples: [{ t: e.timeStamp, y: t.clientY }],
      lost: 0,
    };
  }

  function ontouchmove(e: TouchEvent) {
    const t = e.touches[0];
    if (!g || g.mode === 'ignore' || !t) return;
    const dx = t.clientX - g.x;
    const dy = t.clientY - g.y;
    if (g.mode === 'pending') {
      // Nothing else moves outside a scrolling part: the browser mustn't start anything there.
      const inScroll = !!g.target.closest('[data-sheet-scroll]');
      const scrollable = !detents || expanded;
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) {
        if ((!inScroll || !scrollable) && e.cancelable) e.preventDefault();
        return;
      }
      // (A checklist line held still that long drags itself, to another place in the list.)
      const held =
        !!g.target.closest('[data-hold-drag]') && e.timeStamp - g.t0 >= CHECKLIST_HOLD_MS;
      if (held || Math.abs(dx) > Math.abs(dy)) {
        g.mode = 'ignore';
        return;
      }
      if (scrollable && (dy > 0 ? scrolledBack(g.target) : scrollsOn(g.target))) {
        g.mode = 'ignore';
        return;
      }
      g.mode = 'drag';
      dragging = true;
      // From here, so it doesn't jump by the slop; caught mid-slide, from where it is. Where it's
      // let go counts what the finger went beyond the slop meanwhile: a busy page sends one move
      // for several, and a flick lost that first one, falling short of closing (fyo3RSDk).
      g.lost = dy - Math.sign(dy) * 6;
      g.y = t.clientY;
      g.base = sheet ? new DOMMatrix(getComputedStyle(sheet).transform).m42 : offset;
    }
    if (e.cancelable) e.preventDefault();
    let y = g.base + (t.clientY - g.y);
    // Above fully open: a sheet as tall as it gets stays put (no gap under it); a shorter one
    // gives a little, less and less, with its colour below it.
    if (y < 0) y = atMost() ? 0 : -Math.min(40, Math.sqrt(-y) * 3);
    apply(y);
    track(g.samples, e.timeStamp, t.clientY);
  }

  function ontouchend(e: TouchEvent) {
    const d = g;
    g = null;
    if (!d || d.mode !== 'drag') return;
    dragging = false;
    settle(letGoSpeed(d.samples, e.timeStamp), d.lost);
  }

  function settle(v: number, lost = 0) {
    const points = detents ? [0, halfOffset(), height] : [0, height];
    const { to, ms, closes } = settleSheet(offset + lost, v, points);
    if (closes) {
      nextMs = ms;
      open = false;
      return;
    }
    const full = to === 0;
    if (detents && !full) {
      const active = document.activeElement;
      if (active instanceof HTMLElement && sheet?.contains(active)) active.blur();
    }
    if (detents) expanded = full;
    // A soft thud as it lands where it stays.
    clearTimeout(thudTimer);
    thudTimer = setTimeout(thud, slowed(ms * 0.8));
    apply(to, ms);
  }

  // Not as attributes: Svelte makes those passive, and a drag must keep the page from scrolling.
  $effect(() => {
    const el = sheet;
    if (!el) return;
    const opts = { passive: false } as const;
    el.addEventListener('touchstart', ontouchstart, opts);
    el.addEventListener('touchmove', ontouchmove, opts);
    el.addEventListener('touchend', ontouchend);
    el.addEventListener('touchcancel', ontouchend);
    // Content asks for the whole screen (e.g. to scroll down to something).
    const expand = () => {
      if (detents) expanded = true;
    };
    el.addEventListener('sheetexpand', expand);
    return () => {
      el.removeEventListener('sheetexpand', expand);
      el.removeEventListener('touchstart', ontouchstart);
      el.removeEventListener('touchmove', ontouchmove);
      el.removeEventListener('touchend', ontouchend);
      el.removeEventListener('touchcancel', ontouchend);
      unfollow();
    };
  });

  /** Tab goes round within the sheet, not on into the page behind it (it's modal). */
  function trapTab(e: KeyboardEvent) {
    if (e.key !== 'Tab' || e.defaultPrevented || !sheet) return;
    const all = tabbable(sheet);
    const first = all[0];
    const last = all.at(-1);
    const active = document.activeElement;
    if (!first || !last) {
      e.preventDefault();
      return;
    }
    if (e.shiftKey && (active === first || active === sheet)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  /** A press began on the shade (its click closes the sheet) */
  let shadePressed = false;

  function onkeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented || !open || stack.at(-1) !== id) return;
    e.preventDefault();
    open = false;
  }
</script>

<svelte:window {onkeydown} />

{#if mounted}
  <Portal>
    <div
      bind:this={backdrop}
      class="fixed inset-0 z-(--z-overlay) touch-none bg-scrim opacity-0"
      aria-hidden="true"
      onpointerdown={() => (shadePressed = true)}
      onclick={() => {
        // Only a press that began on it: the finger of a long press that opened it (a task's
        // checkbox) lifts over it, and the click that follows is the shade's (Vs2rG8qZ).
        if (shadePressed) {
          // The field being typed in is left before it goes, as Done does: what's in it counts.
          const active = document.activeElement;
          if (active instanceof HTMLElement && sheet?.contains(active)) active.blur();
          open = false;
        }
        shadePressed = false;
      }}
    ></div>
    <div
      bind:this={sheet}
      {@attach (el) => {
        ref = el;
        return () => {
          if (ref === el) ref = null;
        };
      }}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabindex="-1"
      data-sheet
      data-sheet-floating={floating ? '' : undefined}
      data-state={open ? 'open' : 'closed'}
      data-half={detents ? '' : undefined}
      style="transform: translate3d(0, 100%, 0)"
      data-testid={testid}
      class={cn(
        'bg-popover text-popover-foreground fixed z-(--z-overlay) flex flex-col text-sm shadow-lg outline-none',
        // (Floating, its clip is inside it: the shadow and edges clipResize lays beside its frame
        // while that slides stay uncut, x4sgm7GV.)
        floating
          ? 'inset-x-(--sheet-float-inset) bottom-[calc(var(--sheet-float-bottom)+var(--sheet-kb))] rounded-(--sheet-float-radius) border'
          : 'inset-x-0 bottom-(--sheet-kb) overflow-hidden rounded-t-sheet border-t',
        // On a layer of its own the browser keeps drawn: moved by a drag, Chrome on Android left
        // out its fill for a frame now and then, so what's behind it flickered through.
        'will-change-transform',
        // Its colour below its edge, for when it's pulled up a little.
        floating
          ? 'shadow-[var(--shadow-float-up)]'
          : 'shadow-[0_48px_0_0_var(--popover),var(--shadow-float-up)]',
        detents
          ? 'top-[env(safe-area-inset-top)]'
          : floating
            ? 'max-h-[calc(100dvh-env(safe-area-inset-top)-2rem-var(--sheet-float-bottom)-var(--sheet-kb))]'
            : 'max-h-[calc(100dvh-env(safe-area-inset-top)-2rem-var(--sheet-kb))]',
        className,
      )}
      {onfocusin}
      onkeydown={trapTab}
    >
      {#if floating}
        <!-- What it holds, in a frame of its own: changing height (clipResize), the frame slides
             down to move its top edge while the sheet's bottom stays where it rests (dqeoTI83).
             On a layer of its own the whole time, as the sheet is: one made only for the slide
             went as it ended, and Chrome showed the sheet blank for a frame (card-frames
             phone-move, phone-due-panels; 5wTskLWm). Cut off at the sheet's bottom by the clip
             around it, the sheet's own shape inside its edge. -->
        <!-- Its fill, edges and shadow while the frame slides (clipResize's skinOnto, x4sgm7GV):
             one layer sliding with the frame, cut off above the bottom corners; one for those. -->
        <div class="sheet-skin-cut" data-sheet-skin aria-hidden="true">
          <div class="sheet-skin"></div>
        </div>
        <div class="sheet-skin sheet-skin-foot" data-sheet-skin-foot aria-hidden="true"></div>
        <div
          class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[calc(var(--sheet-float-radius)-1px)]"
          data-sheet-clip
        >
          <div
            class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[inherit] will-change-transform"
            data-sheet-frame
          >
            {@render inside()}
          </div>
        </div>
      {:else}
        {@render inside()}
      {/if}
    </div>
  </Portal>
{/if}

{#snippet inside()}
  <div class="flex h-5 shrink-0 items-center justify-center" aria-hidden="true" data-sheet-handle>
    <div class="bg-muted-foreground/30 h-1 w-10 rounded-full"></div>
  </div>
  {@render children()}
  {#if indicatorPart.current}
    <indicatorPart.current {sheet} />
  {/if}
{/snippet}

<style>
  /* Half open, a drag moves the sheet instead of scrolling. */
  :global([data-sheet][data-half] [data-sheet-scroll]) {
    overflow: hidden;
    touch-action: none;
  }
  :global([data-sheet] [data-sheet-grip]) {
    touch-action: none;
  }
  /* A floating sheet while clipResize slides its frame: its own skin handed to the layers at
     once (its open slide left its edges' colours easing) */
  :global([data-sheet][data-skinned]) {
    background-color: transparent !important;
    border-color: transparent !important;
    box-shadow: none !important;
    transition-property: transform !important;
  }
  /* Its border box (from inside its border), with room around for the shadow */
  .sheet-skin-cut,
  .sheet-skin-foot {
    display: none;
    position: absolute;
    inset: -1px;
    pointer-events: none;
  }
  :global([data-skinned]) > :is(.sheet-skin-cut, .sheet-skin-foot) {
    display: block;
  }
  .sheet-skin-cut {
    clip-path: inset(-4rem -4rem var(--sheet-float-radius) -4rem);
  }
  /* (Its colours and shadow are the sheet's, set as it's skinned) */
  .sheet-skin {
    border: 1px solid;
    border-radius: var(--sheet-float-radius);
  }
  .sheet-skin-cut > .sheet-skin {
    position: absolute;
    inset: 0;
  }
  .sheet-skin-foot {
    clip-path: inset(calc(100% - var(--sheet-float-radius)) -4rem -4rem -4rem);
  }
</style>
