<script lang="ts">
  import { touchOnly } from '#lib/pointer.js';
  import { scrollThumb } from '#lib/scroll-indicator.js';

  /**
   * Phones: a thin scrollbar at a sheet's right edge whenever part of what it holds is out of
   * sight (osXbhT2k), so a sheet that goes on below its edge says so. Unlike the list's
   * (ScrollIndicator.svelte), it stays while the sheet rests: a sheet is opened to be read, and
   * what's below its edge is easy to miss. It runs along the part that scrolls
   * (`data-sheet-scroll`; of several, the one in sight: Settings' list and section), clear of
   * the sheet's round corners and its footer. Half open too (7rhbe5tw, Cf39MnzJ: in Browse it
   * wasn't clear that there's more to scroll to): there it says the sheet holds more below the screen's
   * edge, its thumb as long as the share in sight. Not only sheets: what else is opened over the
   * page to be read (an in-place menu, Browse's card) passes its root as `sheet`, and `scroll`
   * for its scrollers when they aren't marked `data-sheet-scroll`.
   *
   * At rest the thumb sits where the scroll is (`--thumb-at`); while it scrolls, a scroll
   * timeline on the scroller moves it on the compositor, in step with the content. (Only then:
   * a scroll-timeline animation never ends, and tests waiting for the page's animations would
   * wait for it.)
   */
  const IDLE_MS = 700;
  /** Room kept from the scroller's ends */
  const EDGE = 6;

  let { sheet, scroll = '[data-sheet-scroll]' }: { sheet: HTMLElement | null; scroll?: string } =
    $props();

  let track = $state<HTMLElement>();
  const on = $derived(
    touchOnly() && typeof CSS !== 'undefined' && CSS.supports('animation-timeline', 'scroll()'),
  );

  /** The part that scrolls and is in sight, if it has more than it shows */
  function scrollerOf(root: HTMLElement): HTMLElement | null {
    const box = root.getBoundingClientRect();
    let best: HTMLElement | null = null;
    let most = 0;
    for (const s of root.querySelectorAll<HTMLElement>(scroll)) {
      // (Not one hidden: a card kept built under `content-visibility: hidden`, MobileNavMenu.)
      if (s.scrollHeight <= s.clientHeight + 1 || s.closest('[inert]') || !s.checkVisibility())
        continue;
      const r = s.getBoundingClientRect();
      const w = Math.min(r.right, box.right) - Math.max(r.left, box.left);
      const h = Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top);
      const seen = Math.max(0, w) * Math.max(0, h);
      if (seen > most) [best, most] = [s, seen];
    }
    return best;
  }

  $effect(() => {
    const el = track;
    const root = sheet;
    const frame = el?.parentElement;
    if (!el || !root || !frame || !on) return;
    // (Its scroll timeline's name reaches the thumb from the scroller: style below.)
    root.setAttribute('data-sheet-scope', '');
    let scroller: HTMLElement | null = null;
    let frameId = 0;
    let timer = 0;
    /** Something changed while it wasn't drawn: measured again once it is */
    let stale = false;

    const off = () => {
      el.removeAttribute('data-shown');
      el.removeAttribute('data-scrolling');
    };
    /** Where the thumb rests for the scroller's position now */
    const rest = (s: HTMLElement) => {
      const travel = parseFloat(el.style.getPropertyValue('--thumb-travel')) || 0;
      const range = s.scrollHeight - s.clientHeight;
      const at = range > 0 ? (travel * Math.min(range, Math.max(0, s.scrollTop))) / range : 0;
      el.style.setProperty('--thumb-at', `${at}px`);
    };
    const update = () => {
      frameId = 0;
      // Measured where it rests: while the sheet slides, or its frame does (clipResize), the
      // rects are mid-way (and a growing sheet doesn't resize again once its slide ends).
      // Opened again on another of Browse's cards: the thumb kept from the last goes at once, not
      // after the card's motion (in this frame the styles are worked out anyway).
      if (stale && scroller && !scroller.checkVisibility()) off();
      // (What's in it too: Browse's card grows and shrinks by its layers, and measured as it
      // closed the thumb went and came back at every open, restyling the card. Not its own fade,
      // nor what never ends.)
      const moving = [...root.getAnimations({ subtree: true }), ...frame.getAnimations()].filter(
        (a) =>
          a.playState === 'running' &&
          !(a.timeline instanceof ScrollTimeline) &&
          a.effect?.getComputedTiming().endTime !== Infinity &&
          !(a.effect instanceof KeyframeEffect && a.effect.target && el.contains(a.effect.target)),
      );
      if (moving.length) {
        void Promise.allSettled(moving.map((a) => a.finished)).then(later);
        return;
      }
      // Not drawn (Browse's card closed, kept under `content-visibility: hidden`): left as it is,
      // so it's there as it was when the card opens again, not faded out unseen on the main thread
      // (kV4SOR7S: menu-cost.spec).
      if (!el.checkVisibility()) {
        stale = true;
        return;
      }
      stale = false;
      const s = scrollerOf(root);
      // (Marked until another takes over, not let go when none scrolls: each change of the mark
      // restyled the whole card, and a closing card has none for a moment. kV4SOR7S)
      if (scroller && !scroller.isConnected) scroller = null;
      if (s && s !== scroller) {
        scroller?.removeAttribute('data-sheet-scrolls');
        s.setAttribute('data-sheet-scrolls', '');
        scroller = s;
      }
      if (!s) return off();
      const box = frame.getBoundingClientRect();
      const r = s.getBoundingClientRect();
      const cs = getComputedStyle(frame);
      // (Clear of the round corners: the thumb lies 2 px in from the edge.)
      let top = Math.max(r.top + EDGE, box.top + (parseFloat(cs.borderTopRightRadius) || 0));
      let bottom = Math.min(
        r.bottom - EDGE,
        box.bottom - (parseFloat(cs.borderBottomRightRadius) || 0),
        (visualViewport?.height ?? innerHeight) - EDGE,
      );
      // A footer laid over the scroller's end (a detents sheet's) ends the track above it.
      const foot = root.querySelector<HTMLElement>('[data-sheet-footer]')?.getBoundingClientRect();
      if (foot && foot.height > 0 && foot.top > top && foot.top < bottom + EDGE)
        bottom = Math.min(bottom, foot.top - EDGE);
      top = Math.round(top);
      bottom = Math.round(bottom);
      // (Half open, the scroller goes on below the screen: the thumb's share is what's in sight.)
      const screen = visualViewport?.height ?? innerHeight;
      const viewport = Math.min(
        s.clientHeight,
        Math.max(0, Math.min(r.bottom, screen) - Math.max(r.top, 0)),
      );
      const t = scrollThumb({ top, bottom, viewport, content: s.scrollHeight });
      if (!t) return off();
      el.style.top = `${t.top - box.top - frame.clientTop}px`;
      el.style.height = `${t.track}px`;
      el.style.setProperty('--thumb-h', `${t.thumb}px`);
      el.style.setProperty('--thumb-travel', `${t.track - t.thumb}px`);
      rest(s);
      el.setAttribute('data-shown', '');
    };
    const later = () => {
      if (!frameId) frameId = requestAnimationFrame(update);
    };

    const onScroll = (e: Event) => {
      const s = e.target;
      if (!(s instanceof HTMLElement) || !s.matches(scroll)) return;
      // Another page came into sight, or the track isn't measured for what it holds now.
      if (s !== scroller || !el.hasAttribute('data-shown')) return later();
      el.setAttribute('data-scrolling', '');
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        // (Its place at rest first, then the timeline let go: no jump in between.)
        if (scroller) rest(scroller);
        el.removeAttribute('data-scrolling');
        later();
      }, IDLE_MS);
    };

    const ro = new ResizeObserver(later);
    const watch = () => {
      ro.observe(root);
      for (const s of root.querySelectorAll(scroll)) {
        ro.observe(s);
        for (const c of s.children) ro.observe(c);
      }
    };
    watch();
    // Rows coming and going, pages swapped, half open or not (data-half), inert moved, a part
    // marked as the one that scrolls. (Watched again only when something came or went.)
    const mo = new MutationObserver((records) => {
      if (records.some((r) => r.type === 'childList' || r.attributeName === 'data-sheet-scroll'))
        watch();
      later();
    });
    mo.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-half', 'inert', 'data-sheet-scroll'],
    });
    // Drawn again (the card's `content-visibility` is in its class), after a change while it wasn't.
    const shown = new MutationObserver(() => {
      if (stale) later();
    });
    shown.observe(root, { attributes: true, attributeFilter: ['class'] });
    // A page slid in, the sheet arrived or went up.
    root.addEventListener('transitionend', later);
    root.addEventListener('scroll', onScroll, { capture: true, passive: true });
    later();
    return () => {
      cancelAnimationFrame(frameId);
      clearTimeout(timer);
      ro.disconnect();
      mo.disconnect();
      shown.disconnect();
      root.removeEventListener('transitionend', later);
      root.removeEventListener('scroll', onScroll, { capture: true });
      scroller?.removeAttribute('data-sheet-scrolls');
      root.removeAttribute('data-sheet-scope');
      off();
    };
  });
</script>

{#if on}
  <div
    bind:this={track}
    class="sheet-scroll-indicator"
    aria-hidden="true"
    data-testid="sheet-scroll-indicator"
  >
    <div class="sheet-scroll-indicator-thumb" data-testid="sheet-scroll-indicator-thumb"></div>
  </div>
{/if}

<style>
  @supports (animation-timeline: scroll()) {
    /* The scroller the thumb follows names its scroll; the sheet makes the name reach the thumb.
       (The browser's own bar is hidden on touch screens: routes/layout.css.) */
    :global(html[data-pointer='touch'] [data-sheet-scope]) {
      timeline-scope: --sheet-scroll;
    }
    :global(html[data-pointer='touch'] [data-sheet-scope] [data-sheet-scrolls]) {
      scroll-timeline: --sheet-scroll block;
    }
  }
  .sheet-scroll-indicator {
    position: absolute;
    right: var(--touch-scrollbar-inset);
    width: var(--touch-scrollbar-width);
    z-index: var(--z-raised);
    pointer-events: none;
    opacity: 0;
    transition: opacity var(--motion-morph) var(--ease-out);
    /* A layer for good (docs/motion.md, "Layers are opt-in"): one made for the fade alone folds
       back as it ends, a blank frame on phones (kV4SOR7S: card-frames.spec, phone-menus). */
    will-change: opacity;
  }
  .sheet-scroll-indicator:global([data-shown]) {
    opacity: 1;
  }
  .sheet-scroll-indicator-thumb {
    height: var(--thumb-h, 0px);
    translate: 0 var(--thumb-at, 0px);
    border-radius: 9999px;
    background-color: var(--scrollbar-thumb);
    transition: background-color var(--motion-morph) var(--ease-out);
    /* Its own layer for good too: the scroll timeline below gives it one while it scrolls, and a
       sheet that scrolls itself as it opens (Browse to the place you're in) had it fold back
       after the opening's motion, a blank frame on phones (card-frames.spec on the emulator,
       phone-menus). */
    will-change: translate;
  }
  /* Scrolling: a little stronger, and moved by the scroll itself. */
  .sheet-scroll-indicator:global([data-shown][data-scrolling]) .sheet-scroll-indicator-thumb {
    background-color: var(--scrollbar-thumb-hover);
    transition-duration: 0ms;
    animation: sheet-scroll-indicator-thumb linear both;
    animation-timeline: --sheet-scroll;
  }
  @keyframes sheet-scroll-indicator-thumb {
    from {
      translate: 0 0;
    }
    to {
      translate: 0 var(--thumb-travel, 0px);
    }
  }
</style>
