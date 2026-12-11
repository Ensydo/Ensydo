<script lang="ts">
  import { touchOnly } from '#lib/pointer.js';
  import { viewInset } from '#lib/glass.js';
  import { scrollThumb } from '#lib/scroll-indicator.js';
  import { MOTION } from '#lib/motion.svelte.js';
  import { slowed } from '#lib/animation-speed.js';

  /**
   * Phones: a thin scroll indicator at the view's right edge while it scrolls (YfRgQ4nY), as the
   * phone's own apps show one; it fades out once the view rests. Ours, not the browser's: Android
   * draws none for the view's scroller, and a styled one takes room there (routes/layout.css,
   * Themed scrollbars). It runs between the glass header and the nav pill (iOS insets its
   * indicators by the bars the same way). The thumb moves on the compositor with the scroll (a
   * scroll timeline, `--view-scroll` on the view's scroller); its size and track are measured once
   * as a scroll starts. Not on a board (it scrolls sideways, its columns each on their own).
   */
  const IDLE_MS = 700;
  /** Room kept from the header's and the pill's edges */
  const EDGE = 6;

  let track = $state<HTMLElement>();
  /** Touch only, and where scroll timelines are (else the thumb would sit at the track's end) */
  const on = $derived(
    touchOnly() && typeof CSS !== 'undefined' && CSS.supports('animation-timeline', 'scroll()'),
  );

  $effect(() => {
    const el = track;
    const pane = el?.closest<HTMLElement>('[data-list-pane]');
    if (!el || !pane || !on) return;
    let timer = 0;
    /** What the thumb was last measured for: measured again once that changes while it shows */
    let measured: { scroller: Element; content: number } | null = null;
    // Shown, then fading out (`data-fading`, the fade's time) and gone: the thumb's animation runs
    // only meanwhile, so at rest there's none on the page (a scroll-timeline animation never ends,
    // and tests waiting for the page's animations would wait for it).
    const hide = () => {
      if (!el.hasAttribute('data-shown')) return;
      el.removeAttribute('data-shown');
      el.setAttribute('data-fading', '');
      timer = window.setTimeout(() => el.removeAttribute('data-fading'), slowed(MOTION.morph) + 50);
    };
    const measure = (s: HTMLElement) => {
      const p = pane.getBoundingClientRect();
      const r = s.getBoundingClientRect();
      const nav = document.querySelector<HTMLElement>('nav[data-fabs]');
      const shelf = nav?.querySelector<HTMLElement>('[data-testid=undo-dock]')?.offsetHeight ?? 0;
      const bottom = Math.min(r.bottom, nav ? nav.getBoundingClientRect().top - shelf : r.bottom);
      const t = scrollThumb({
        top: r.top + viewInset(s) + EDGE,
        bottom: bottom - EDGE,
        viewport: s.clientHeight,
        content: s.scrollHeight,
      });
      measured = { scroller: s, content: s.scrollHeight };
      if (!t) return false;
      el.style.top = `${t.top - p.top}px`;
      el.style.height = `${t.track}px`;
      el.style.setProperty('--thumb-h', `${t.thumb}px`);
      el.style.setProperty('--thumb-travel', `${t.track - t.thumb}px`);
      return true;
    };
    const onScroll = (e: Event) => {
      const s = e.target;
      if (!(s instanceof HTMLElement) || !s.hasAttribute('data-glass-scroller')) return;
      if (s.matches('[data-testid=board]')) return;
      const shown = el.hasAttribute('data-shown');
      // (Measured as a scroll starts, and again when rows came in or another view took over.)
      if (!shown || measured?.scroller !== s || measured.content !== s.scrollHeight) {
        if (!measure(s)) {
          clearTimeout(timer);
          el.removeAttribute('data-shown');
          el.removeAttribute('data-fading');
          return;
        }
      }
      if (!shown) {
        el.removeAttribute('data-fading');
        el.setAttribute('data-shown', '');
      }
      clearTimeout(timer);
      timer = window.setTimeout(hide, IDLE_MS);
    };
    pane.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      clearTimeout(timer);
      el.removeAttribute('data-shown');
      el.removeAttribute('data-fading');
      pane.removeEventListener('scroll', onScroll, { capture: true });
    };
  });
</script>

{#if on}
  <div bind:this={track} class="scroll-indicator" aria-hidden="true" data-testid="scroll-indicator">
    <div class="scroll-indicator-thumb" data-testid="scroll-indicator-thumb"></div>
  </div>
{/if}

<style>
  @supports (animation-timeline: scroll()) {
    /* The view's scroller names its scroll for the thumb; the pane makes the name reach it. */
    :global(html[data-pointer='touch'] [data-list-pane]) {
      timeline-scope: --view-scroll;
    }
    /* (The browser's own bar hidden: where one shows, it would show beside ours.) */
    :global(html[data-pointer='touch'] [data-list-pane] [data-glass-scroller]) {
      scroll-timeline: --view-scroll block;
      scrollbar-width: none;
    }
  }
  .scroll-indicator {
    position: absolute;
    right: var(--touch-scrollbar-inset);
    width: var(--touch-scrollbar-width);
    z-index: var(--z-raised);
    pointer-events: none;
    opacity: 0;
    /* (The slow one: at the fade's 120 ms it looked like vanishing, 2LrT5ziK.) */
    transition: opacity var(--motion-morph) var(--ease-out);
  }
  .scroll-indicator:global([data-shown]) {
    opacity: 1;
    transition-duration: 0ms;
  }
  .scroll-indicator-thumb {
    height: var(--thumb-h, 0px);
    border-radius: 9999px;
    background-color: var(--scrollbar-thumb-hover);
  }
  .scroll-indicator:global(:is([data-shown], [data-fading])) .scroll-indicator-thumb {
    animation: scroll-indicator-thumb linear both;
    animation-timeline: --view-scroll;
  }
  @keyframes scroll-indicator-thumb {
    from {
      translate: 0 0;
    }
    to {
      translate: 0 var(--thumb-travel, 0px);
    }
  }
</style>
