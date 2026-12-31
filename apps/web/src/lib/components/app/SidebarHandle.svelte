<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { useSidebar } from '#lib/components/ui/sidebar/context.svelte.js';
  import { m } from '#lib/i18n.js';
  import { MOTION } from '#lib/motion.svelte.js';
  import { prefs } from '#lib/prefs.svelte.js';
  import { holdFades } from '#lib/scroll-fade.js';
  import { settle } from '#lib/layout-settle.js';
  import {
    SIDEBAR_MAX,
    SIDEBAR_MIN,
    draggedWidth,
    shownWidth,
    sidebarWidth,
  } from '#lib/sidebar-width.js';

  /**
   * Desktop with a mouse: the sidebar's right edge, dragged to make it wider or narrower
   * (Z4RkW8M7). Double-click goes back to the default, the arrow keys move it (Shift: further),
   * and dragged well past the narrowest it folds away. The width is this device's (`prefs`).
   *
   * `width` times `scale` (shownWidth) is the wrapper's --sidebar-width (MainApp). While dragging it doesn't change: the
   * sidebar's two boxes and the handle get plain widths, written once a frame, and the variable
   * only once it's let go. Changed on the wrapper, the inherited variable restyled the whole board
   * every frame (/dev/sidebar measured 258 of 264 frames over budget at 4× CPU). The widths are
   * !important, each box's own: the glass sizes the
   * sidebar's box from the variable, !important (glass.css), so a plain width only moved the
   * handle's line and the sidebar snapped to it on release (cYwuSTpb). The islands are laid out
   * again in the same frame (`settle`: centred, the island and the handle move with it,
   * none of them gliding).
   */
  let {
    width = $bindable(),
    scale,
    dragging = $bindable(false),
  }: {
    /** At the normal text size, as it's kept */
    width: number;
    /** How much wider it's shown (lib/sidebar-width.ts, sidebarScale) */
    scale: number;
    /** The edge is held: what follows the pane's width can wait for the end (MainApp) */
    dragging?: boolean;
  } = $props();

  const sidebar = useSidebar();
  let el = $state<HTMLElement>();

  /** The sidebar's two boxes, each with what it has beyond the sidebar's width */
  const boxes = () =>
    [
      document.querySelector<HTMLElement>('[data-slot=sidebar-gap]'),
      document.querySelector<HTMLElement>('[data-slot=sidebar-container]'),
    ]
      .filter((b) => !!b)
      .map((b) => ({ b, extra: b.offsetWidth - shownWidth(width, scale) }));
  let sized: ReturnType<typeof boxes> = [];
  /**
   * What doesn't glide while dragging: the boxes, the island's inside and, centred, the handle
   * moving with the island. Inline: the container's glide is the app's !important in a
   * layer (Sidebar), which an unlayered !important rule loses to.
   */
  const still = () =>
    document.querySelectorAll<HTMLElement>(
      '[data-slot=sidebar-gap], [data-slot=sidebar-container], [data-slot=sidebar-inner], [data-sidebar-handle]',
    );

  /** One width a frame while dragging, nothing reactive. */
  function show(w: number) {
    for (const { b, extra } of sized)
      b.style.setProperty('width', `${shownWidth(w, scale) + extra}px`, 'important');
    if (el) el.style.left = `${shownWidth(w, scale) - 4}px`;
    settle();
  }
  function unshow() {
    for (const { b } of sized) b.style.removeProperty('width');
    for (const b of still()) b.style.removeProperty('transition');
    sized = [];
    el?.style.removeProperty('left');
  }

  /** Folded by a drag: the width it had before, given back once out of sight (or as it comes back) */
  let restore: number | null = null;
  function giveBack() {
    if (restore !== null) width = restore;
    restore = null;
  }
  $effect.pre(() => {
    if (sidebar.open) untrack(giveBack);
  });

  function save(w: number | null) {
    prefs.sidebarWidth.current = w;
    width = sidebarWidth(w);
  }

  function down(e: PointerEvent) {
    if (e.button !== 0 || !el) return;
    e.preventDefault();
    const handle = el;
    handle.setPointerCapture(e.pointerId);
    const [start, from] = [e.clientX, width];
    let want = from;
    let frame = 0;
    sized = boxes();
    for (const b of still()) b.style.setProperty('transition', 'none', 'important');
    const root = document.documentElement;
    root.dataset.sidebarResizing = '';
    dragging = true;
    holdFades(true);
    const move = (ev: PointerEvent) => {
      const to = draggedWidth(from, (ev.clientX - start) / scale);
      if (to === 'fold') return fold();
      want = to;
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        show(want);
      });
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
      dragging = false;
    };
    /** Let go: the variable takes the width the boxes have, then they lose theirs (no jump). */
    const up = async () => {
      stop();
      show(want);
      if (want !== from) save(want);
      await tick();
      unshow();
      delete root.dataset.sidebarResizing;
      holdFades(false);
    };
    /**
     * Folded by dragging past the narrowest: it folds from where it is (the narrowest), and gets
     * back the width it had before the drag once it's out of sight, for when it comes back.
     */
    const fold = async () => {
      stop();
      width = SIDEBAR_MIN;
      await tick();
      unshow();
      delete root.dataset.sidebarResizing;
      holdFades(false);
      restore = from;
      sidebar.setOpen(false);
      setTimeout(() => {
        if (!sidebar.open) giveBack();
      }, MOTION.panel + 50);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  }

  function key(e: KeyboardEvent) {
    const by = e.shiftKey ? 40 : 10;
    const to =
      e.key === 'ArrowLeft'
        ? width - by
        : e.key === 'ArrowRight'
          ? width + by
          : e.key === 'Home'
            ? SIDEBAR_MIN
            : e.key === 'End'
              ? SIDEBAR_MAX
              : null;
    if (to === null) return;
    e.preventDefault();
    save(sidebarWidth(to));
  }
</script>

<!-- A focusable separator is a widget (WAI-ARIA's window splitter), which Svelte's checks don't
     know. Only with a mouse (html[data-pointer], layout.css). -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  bind:this={el}
  data-sidebar-handle
  data-dragging={dragging || undefined}
  data-folded={sidebar.isMobile || sidebar.state !== 'expanded' || undefined}
  data-testid="sidebar-resize"
  role="separator"
  aria-orientation="vertical"
  aria-label={m.sidebar_width()}
  aria-valuenow={width}
  aria-valuemin={SIDEBAR_MIN}
  aria-valuemax={SIDEBAR_MAX}
  tabindex="0"
  onpointerdown={down}
  onkeydown={key}
  ondblclick={() => save(null)}
></div>
