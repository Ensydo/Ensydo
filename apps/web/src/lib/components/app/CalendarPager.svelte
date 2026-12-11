<script lang="ts">
  import { onDestroy, tick, type Snippet } from 'svelte';
  import { weekStartsOn } from '#lib/format.svelte.js';
  import { weekStart } from '#lib/calendar-layout.js';
  import { MOTION, reducedMotion } from '#lib/motion/tokens.js';
  import { CURVES, REST } from '#lib/motion/runtime/plan.js';
  import { play, settle } from '#lib/motion/runtime/play.js';
  import { cn } from '#lib/utils.js';
  import type { CalendarPage } from '#lib/calendar-page/view.svelte.js';

  /**
   * The calendar's pages side by side (vIohy5ee), as Google and Apple Calendar have them: a
   * finger (or a trackpad's sideways swipe) pulls the next or previous month, week or days in
   * beside this one and lets go past a quarter of the width or with a flick to go there, else it
   * springs back; Today, the small month, the month strip and ← → slide to their date from its
   * side. The pages beside this one are only drawn while a finger is down or a slide plays
   * (`cal.extra` reads their days in), so at rest there's one page.
   */
  let {
    cal,
    page,
    class: className,
  }: {
    cal: CalendarPage;
    /** A page: its anchor, and whether it's the one shown (the others are copies to slide in) */
    page: Snippet<[string, boolean]>;
    class?: string;
  } = $props();

  let box = $state<HTMLElement | null>(null);
  let track = $state<HTMLElement | null>(null);
  let prev = $state<string | null>(null);
  let next = $state<string | null>(null);
  let busy = false;
  /** A date asked for while a slide runs (Today, the small month): gone to when it ends, or the
   *  slide's own end would overwrite it */
  let queued: string | null = null;

  function show(p: string | null, n: string | null) {
    prev = p;
    next = n;
    cal.extra = [p, n].filter((a): a is string => !!a);
  }
  function clear() {
    if (busy || drag) return;
    show(null, null);
  }

  /** Which side `to` is on: a later month, week or day (0: the one shown) */
  function sideOf(to: string): -1 | 0 | 1 {
    const r = cal.range;
    const key = (d: string) =>
      r === 'month' ? d.slice(0, 7) : r === 'week' ? weekStart(d, weekStartsOn()) : d;
    const a = key(cal.phone && r === 'month' ? cal.picked : cal.anchor);
    const b = key(to);
    if (r === '3day' || r === '4day' || r === 'day') {
      // A day already among the three shown: no slide
      if (cal.days.includes(to)) return 0;
    }
    return b === a ? 0 : b > a ? 1 : -1;
  }

  /** Slides to page `dir` (drawn there) and makes it the one shown */
  async function slide(dir: -1 | 1, to: string, from = 0) {
    if (!track || !box) return;
    busy = true;
    cal.going = to;
    const w = box.clientWidth;
    track.style.removeProperty('transform');
    const done = reducedMotion()
      ? true
      : await play(
          track,
          {
            key: 'calendar-page',
            kind: 'pose',
            from: { ...REST, tx: from },
            to: { ...REST, tx: -dir * w },
            duration: MOTION.move,
            delay: 0,
            curve: CURVES.out,
          },
          { name: 'calendar page' },
        ).finished;
    cal.anchor = queued ?? to;
    cal.picked = queued ?? to;
    queued = null;
    cal.going = null;
    await tick();
    settle(track);
    busy = false;
    show(null, null);
    void done;
  }

  /** Slides to a date from its side (Today, the small month, the strip); false: no slide */
  function slideTo(to: string) {
    if (busy && !drag) {
      queued = to;
      cal.going = to;
      return true;
    }
    if (busy || drag || !box || cal.range === 'schedule') return false;
    const dir = sideOf(to);
    if (!dir) return false;
    if (dir > 0) show(null, to);
    else show(to, null);
    void tick().then(() => slide(dir, to));
    return true;
  }
  $effect(() => {
    cal.slider = slideTo;
    return () => (cal.slider = null);
  });

  // ---- The finger ----

  let drag: {
    id: number;
    x: number;
    y: number;
    t: number;
    lock: 'x' | null;
    dx: number;
  } | null = null;

  function down(e: PointerEvent) {
    // A second finger: a pinch (the hours' zoom), not a swipe
    if (!e.isPrimary && drag) {
      drag = null;
      track?.style.removeProperty('transform');
      return clear();
    }
    if (busy || !e.isPrimary || (e.pointerType === 'mouse' && !cal.phone) || e.button > 0) return;
    if ((e.target as HTMLElement).closest('[data-no-page]')) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, lock: null, dx: 0 };
    // Drawn now, so they're there by the time the finger has moved sideways
    show(cal.neighbour(-1), cal.neighbour(1));
  }
  function move(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id || !track) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.lock) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        drag.lock = 'x';
        box?.setPointerCapture(e.pointerId);
      } else if (Math.abs(dy) > 10) {
        drag = null;
        clear();
        return;
      } else return;
    }
    drag.dx = dx;
    track.style.transform = `translateX(${dx}px)`;
  }
  let dragged = false;
  function up(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    if (d.lock !== 'x' || !box || !track) return clear();
    // The click that ends a swipe opens nothing
    dragged = true;
    setTimeout(() => (dragged = false));
    const w = box.clientWidth;
    const v = d.dx / Math.max(1, e.timeStamp - d.t);
    const go = Math.abs(d.dx) > w / 4 || (Math.abs(v) > 0.45 && Math.abs(d.dx) > 30);
    if (go) {
      const dir = d.dx < 0 ? 1 : -1;
      return void slide(dir, cal.neighbour(dir), d.dx);
    }
    // Back: it springs to where it was
    busy = true;
    track.style.removeProperty('transform');
    const back = reducedMotion()
      ? null
      : play(track, {
          key: 'calendar-page',
          kind: 'move',
          from: { ...REST, tx: d.dx },
          to: REST,
          duration: MOTION.move,
          delay: 0,
          curve: CURVES.out,
        });
    void (back?.finished ?? Promise.resolve(true)).then(() => {
      busy = false;
      if (queued) {
        cal.anchor = cal.picked = queued;
        queued = cal.going = null;
      }
      clear();
    });
  }

  // ---- A trackpad's sideways swipe ----

  let sum = 0;
  let quietUntil = 0;
  let sumTimer: ReturnType<typeof setTimeout> | undefined;
  function wheel(e: WheelEvent) {
    if (e.ctrlKey || cal.range === 'schedule') return;
    // The desktop's month doesn't scroll: the wheel pages it too, up and down (vIohy5ee)
    const updown = cal.range === 'month' && !cal.phone && Math.abs(e.deltaY) > Math.abs(e.deltaX);
    if (!updown && Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();
    if (busy || e.timeStamp < quietUntil) return;
    sum += updown ? e.deltaY : e.deltaX;
    clearTimeout(sumTimer);
    sumTimer = setTimeout(() => (sum = 0), 200);
    if (Math.abs(sum) < 80) return;
    const dir = sum > 0 ? 1 : -1;
    sum = 0;
    // One page a swipe: its inertia's tail doesn't page on
    quietUntil = e.timeStamp + 600;
    const to = cal.neighbour(dir);
    if (dir > 0) show(null, to);
    else show(to, null);
    void tick().then(() => slide(dir, to));
  }
  onDestroy(() => clearTimeout(sumTimer));
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (a swipe; keys page with ← →, the buttons) -->
<div
  bind:this={box}
  class={cn('relative flex min-h-0 min-w-0 flex-1 touch-pan-y flex-col overflow-hidden', className)}
  data-testid="calendar-pager"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onclickcapture={(e) => {
    if (dragged) {
      e.stopPropagation();
      e.preventDefault();
    }
  }}
  {@attach (el) => {
    // Not as an attribute: Svelte makes wheel listeners passive, and the page mustn't scroll
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }}
>
  <div bind:this={track} class="relative flex min-h-0 min-w-0 flex-1 flex-col">
    {@render page(cal.phone && cal.range === 'month' ? cal.picked : cal.anchor, true)}
    {#if prev}
      <div
        class="absolute inset-y-0 right-full flex w-full flex-col"
        aria-hidden="true"
        inert
        data-testid="calendar-page-beside"
      >
        {@render page(prev, false)}
      </div>
    {/if}
    {#if next}
      <div
        class="absolute inset-y-0 left-full flex w-full flex-col"
        aria-hidden="true"
        inert
        data-testid="calendar-page-beside"
      >
        {@render page(next, false)}
      </div>
    {/if}
  </div>
</div>
