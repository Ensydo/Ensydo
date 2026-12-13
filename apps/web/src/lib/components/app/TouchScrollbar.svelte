<script lang="ts">
  import { touchOnly } from '#lib/pointer.js';
  import { scrollThumb } from '#lib/scroll-indicator.js';
  import { MOTION } from '#lib/motion.svelte.js';
  import { slowed } from '#lib/animation-speed.js';

  /**
   * Phones: every scroller's scrollbar (7rhbe5tw: every scrollable view on a phone shows its
   * scrollbar, with rounded ends). The list view and the sheets have their own
   * (ScrollIndicator, SheetScrollIndicator); this one is for all the others: Browse's lists,
   * menus, the calendar, a board's columns, a long field inside a sheet. Android's own bar has
   * square ends and comes and goes on its own terms, so it's hidden on touch screens
   * (routes/layout.css, Phones' scrollbars) and this thumb shows instead, while what's under it
   * scrolls, fading out once it rests, as the list's does.
   *
   * One thumb for the whole app, laid over the scroller's right edge: measured as a scroll
   * starts (and when the scroller moved or grew), moved on the compositor by a scroll timeline
   * (`--touch-scroll`, on the scroller only while its thumb shows: a scroll-timeline animation
   * never ends, and tests waiting for the page's animations would wait for it). Not for a
   * scroller marked `data-scroll-bare` (a wheel picker: no bar by design).
   */
  const IDLE_MS = 700;
  /** Room kept from the scroller's ends (or its round corners, if they're rounder) */
  const EDGE = 4;

  let track = $state<HTMLElement>();
  const on = $derived(
    touchOnly() && typeof CSS !== 'undefined' && CSS.supports('animation-timeline', 'scroll()'),
  );

  /**
   * A scroller another indicator follows, one that shows no bar, or one under a sheet or dialog
   * (`inert`: scrolled by the app, not a finger; its thumb would lie over what's on top)
   */
  function skipped(s: HTMLElement) {
    return (
      s.hasAttribute('data-sheet-scrolls') ||
      (s.hasAttribute('data-glass-scroller') && !!s.closest('[data-list-pane]')) ||
      !!s.closest('[data-scroll-bare], [inert]')
    );
  }

  /** Whether `s` is what shows at its right edge (not covered there by an overlay) */
  function onTop(s: HTMLElement, x: number, y: number) {
    const hit = document.elementFromPoint(x, y);
    return !hit || s.contains(hit) || s === document.scrollingElement;
  }

  /** Where `s` shows on the screen: its box, cut by what clips it and by the screen */
  function shownBox(s: HTMLElement) {
    const r = s.getBoundingClientRect();
    let top = Math.max(r.top, 0);
    let bottom = Math.min(r.bottom, visualViewport?.height ?? innerHeight);
    for (let p = s.parentElement; p && p !== document.body; p = p.parentElement) {
      const o = getComputedStyle(p).overflowY;
      if (o === 'visible') continue;
      const b = p.getBoundingClientRect();
      top = Math.max(top, b.top);
      bottom = Math.min(bottom, b.bottom);
    }
    return { right: r.right, top, bottom, rect: r };
  }

  $effect(() => {
    const el = track;
    if (!el || !on) return;
    let scroller: HTMLElement | null = null;
    let timer = 0;
    let frame = 0;
    /** Each scroller's last scrollTop: a scroll sideways moves no thumb */
    const tops = new WeakMap<Element, number>();
    /** What the thumb was last measured for (its size: measured again once that changes) */
    let measured = '';
    const sizeOf = (s: HTMLElement) => `${s.scrollHeight} ${s.clientHeight}`;

    const release = () => {
      scroller?.removeAttribute('data-touch-scrolls');
      scroller = null;
      measured = '';
    };
    const hide = () => {
      if (!el.hasAttribute('data-shown')) return;
      el.removeAttribute('data-shown');
      el.setAttribute('data-fading', '');
      timer = window.setTimeout(
        () => {
          el.removeAttribute('data-fading');
          release();
        },
        slowed(MOTION.morph) + 50,
      );
    };
    const gone = () => {
      clearTimeout(timer);
      el.removeAttribute('data-shown');
      el.removeAttribute('data-fading');
      release();
    };
    const measure = (s: HTMLElement) => {
      const box = shownBox(s);
      measured = sizeOf(s);
      const cs = getComputedStyle(s);
      const top = Math.round(
        Math.max(box.top + EDGE, box.rect.top + (parseFloat(cs.borderTopRightRadius) || 0)),
      );
      // (What lies over the scroller's end, a task's bottom row: `--scrollbar-end`, px)
      const end = parseFloat(cs.getPropertyValue('--scrollbar-end')) || 0;
      const bottom = Math.round(
        Math.min(
          box.bottom - EDGE - end,
          box.rect.bottom - Math.max(end, parseFloat(cs.borderBottomRightRadius) || 0),
        ),
      );
      const t = scrollThumb({
        top,
        bottom,
        viewport: Math.min(s.clientHeight, box.bottom - box.top),
        content: s.scrollHeight,
      });
      if (!t || !onTop(s, box.right - 3, (top + bottom) / 2)) return false;
      el.style.top = `${t.top}px`;
      el.style.left = `${Math.round(box.right)}px`;
      el.style.height = `${t.track}px`;
      el.style.setProperty('--thumb-h', `${t.thumb}px`);
      el.style.setProperty('--thumb-travel', `${t.track - t.thumb}px`);
      return true;
    };
    const rest = () => {
      clearTimeout(timer);
      timer = window.setTimeout(hide, IDLE_MS);
    };
    /** Measured in the frame after the scroll started (or its size changed), then shown */
    const show = () => {
      frame = 0;
      const s = scroller;
      if (!s || !s.isConnected || !measure(s)) return gone();
      el.removeAttribute('data-fading');
      el.setAttribute('data-shown', '');
      rest();
    };

    const onScroll = (e: Event) => {
      const t = e.target;
      const s =
        t === document ? (document.scrollingElement as HTMLElement | null) : (t as HTMLElement);
      if (!(s instanceof HTMLElement)) return;
      // What holds the thumb's scroller moved (a board scrolled sideways under its column): the
      // thumb would stay behind, so it goes.
      if (scroller && s !== scroller && s.contains(scroller)) gone();
      if (skipped(s)) return;
      const y = s.scrollTop;
      const was = tops.get(s);
      tops.set(s, y);
      // (First seen: a scroll sideways leaves scrollTop as it was, 0 unless it moved before.)
      if (was === y || (was === undefined && (y === 0 || s.scrollHeight <= s.clientHeight + 1)))
        return;
      if (s !== scroller) {
        gone();
        scroller = s;
        s.setAttribute('data-touch-scrolls', '');
      }
      // (While it shows, a scroll only keeps it; its size is read again, usually no layout.)
      if (el.hasAttribute('data-shown') && measured === sizeOf(s)) rest();
      else if (!frame) frame = requestAnimationFrame(show);
    };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('scroll', onScroll, { capture: true });
      gone();
    };
  });
</script>

{#if on}
  <div bind:this={track} class="touch-scrollbar" aria-hidden="true" data-testid="touch-scrollbar">
    <div class="touch-scrollbar-thumb" data-testid="touch-scrollbar-thumb"></div>
  </div>
{/if}

<style>
  @supports (animation-timeline: scroll()) {
    :global(html[data-pointer='touch']) {
      timeline-scope: --touch-scroll;
    }
    :global(html[data-pointer='touch'][data-touch-scrolls]),
    :global(html[data-pointer='touch'] [data-touch-scrolls]) {
      scroll-timeline: --touch-scroll block;
    }
  }
  .touch-scrollbar {
    position: fixed;
    width: var(--touch-scrollbar-width);
    /* (Its right edge the scroller's, less the inset) */
    translate: calc(-100% - var(--touch-scrollbar-inset)) 0;
    /* (Over sheets and cards: a scroller inside one is covered by nothing; one under one isn't
       shown, onTop) */
    z-index: var(--z-tip);
    pointer-events: none;
    opacity: 0;
    transition: opacity var(--motion-morph) var(--ease-out);
  }
  .touch-scrollbar:global([data-shown]) {
    opacity: 1;
    transition-duration: 0ms;
  }
  .touch-scrollbar-thumb {
    height: var(--thumb-h, 0px);
    border-radius: 9999px;
    background-color: var(--scrollbar-thumb-hover);
  }
  .touch-scrollbar:global(:is([data-shown], [data-fading])) .touch-scrollbar-thumb {
    animation: touch-scrollbar-thumb linear both;
    animation-timeline: --touch-scroll;
  }
  @keyframes touch-scrollbar-thumb {
    from {
      translate: 0 0;
    }
    to {
      translate: 0 var(--thumb-travel, 0px);
    }
  }
</style>
