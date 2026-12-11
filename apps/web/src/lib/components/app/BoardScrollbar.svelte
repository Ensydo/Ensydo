<script lang="ts">
  /**
   * A desktop board's sideways scrollbar: a thin thumb laid over the columns' faded bottom edge,
   * so it takes no height and the columns run down to the window's bottom (crtxoBjt; the board's
   * own bar is hidden, layout.css [data-board-scroll]). Its thumb is dragged like a native one;
   * only the thumb takes the pointer, so the cards under the rest of its track can still be used.
   * Nothing shows while everything fits.
   */
  let { board }: { board: HTMLElement | null } = $props();

  let client = $state(0);
  let scroll = $state(0);
  let left = $state(0);
  let held = $state(false);

  $effect(() => {
    const el = board;
    if (!el) return;
    const measure = () => {
      client = el.clientWidth;
      scroll = el.scrollWidth;
      left = el.scrollLeft;
    };
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    // The board's width, and its columns' (added, removed, resized): its scroll width.
    const ro = new ResizeObserver(measure);
    const watch = () => {
      ro.disconnect();
      ro.observe(el);
      for (const child of el.children) ro.observe(child);
      measure();
    };
    watch();
    const mo = new MutationObserver(watch);
    mo.observe(el, { childList: true });
    return () => {
      el.removeEventListener('scroll', measure);
      ro.disconnect();
      mo.disconnect();
    };
  });

  const shown = $derived(scroll - client > 1);

  function grab(e: PointerEvent) {
    const el = board;
    const track = (e.currentTarget as HTMLElement).parentElement;
    if (!el || !track || e.button !== 0) return;
    e.preventDefault();
    const thumb = e.currentTarget as HTMLElement;
    thumb.setPointerCapture(e.pointerId);
    held = true;
    const startX = e.clientX;
    const startLeft = el.scrollLeft;
    // A pixel of the track is this many of the board's.
    const ratio = el.scrollWidth / track.clientWidth;
    const move = (ev: PointerEvent) => (el.scrollLeft = startLeft + (ev.clientX - startX) * ratio);
    const end = () => {
      held = false;
      thumb.removeEventListener('pointermove', move);
      thumb.removeEventListener('pointerup', end);
      thumb.removeEventListener('pointercancel', end);
    };
    thumb.addEventListener('pointermove', move);
    thumb.addEventListener('pointerup', end);
    thumb.addEventListener('pointercancel', end);
  }
</script>

{#if shown}
  <div
    class="pointer-events-none absolute inset-x-4 bottom-0 z-10 h-2.5"
    aria-hidden="true"
    data-testid="board-scrollbar"
  >
    <!-- (A mouse's way to scroll; the keyboard and the wheel scroll the board itself.) -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="group/thumb pointer-events-auto absolute inset-y-0 flex touch-none items-center"
      style:left="{(left / scroll) * 100}%"
      style:width="{(client / scroll) * 100}%"
      onpointerdown={grab}
      data-testid="board-scrollbar-thumb"
    >
      <div
        class={[
          'h-1 w-full rounded-full transition-colors',
          held
            ? 'bg-(--scrollbar-thumb-hover)'
            : 'bg-(--scrollbar-thumb) group-hover/thumb:bg-(--scrollbar-thumb-hover)',
        ]}
      ></div>
    </div>
  </div>
{/if}
