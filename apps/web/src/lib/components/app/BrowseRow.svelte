<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import { tick } from '#lib/haptics.js';
  import { tips } from '#lib/tips.svelte.js';
  import type { NavItems } from '#lib/mobile-nav/items.svelte.js';
  import type { NavMenu } from '#lib/mobile-nav/menu.svelte.js';
  import type { PillSurface } from '#lib/mobile-nav/pill.svelte.js';
  import { isRowTool } from '#lib/mobile-nav/browse-row.svelte.js';
  import ListIcon from './ListIcon.svelte';
  import { Button } from '#lib/components/ui/button/index.js';
  import { holdTimer } from '#lib/hold-timer.js';

  /**
   * Browse's bottom row on phones (browse-row.svelte.ts): five cells, each right over one of the
   * pill's buttons. The tools the pill doesn't have, then favourites, grey until picked. A tap
   * opens a cell's place (a grey one: its picker); held, the cell's picker, to change it or to
   * move a tool (picking what another cell holds swaps the two).
   */
  let { items, menu, surface }: { items: NavItems; menu: NavMenu; surface: PillSurface } = $props();

  const HOLD_MS = 420;
  const DRAG_PX = 10;

  let rowEl = $state<HTMLElement>();
  /** Where the pill's buttons are, from the row's left edge (px): the cells sit over them */
  let spots = $state<{ left: number; width: number }[]>([]);
  function measure() {
    const pill = surface.rowEl;
    if (!rowEl || !pill) return;
    const left = rowEl.getBoundingClientRect().left;
    const buttons = [...pill.querySelectorAll<HTMLElement>(':scope > [data-nav-button]')];
    spots =
      buttons.length === items.cellItems.length
        ? buttons.map((b) => {
            const r = b.getBoundingClientRect();
            return { left: r.left - left, width: r.width };
          })
        : [];
  }
  // Measured as Browse shows (the bar's own buttons may have moved since) and as the screen turns.
  $effect(() => {
    if (menu.shown !== 'places') return;
    measure();
    const ro = new ResizeObserver(measure);
    if (rowEl) ro.observe(rowEl);
    if (surface.rowEl) ro.observe(surface.rowEl);
    return () => ro.disconnect();
  });

  /** Picks cell `i`'s place in the card (the card stays: its picker shows) */
  function choose(i: number) {
    items.cellPicking = i;
    void menu.openMenu('cell');
  }

  let held: { id: number; x: number; y: number; timer: () => void } | null = null;
  /**
   * The hold opened the picker: the click that follows the finger's lift does nothing, wherever
   * it lands (a tap is hit-tested where the finger lifts: on the picker's item that opened there).
   */
  let swallow = false;
  function swallowLift(pointer: number) {
    swallow = true;
    const eat = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      done();
    };
    const lifted = (e: PointerEvent) => e.pointerId === pointer && setTimeout(done, 400);
    const done = () => {
      swallow = false;
      window.removeEventListener('click', eat, true);
      window.removeEventListener('pointerup', lifted, true);
      window.removeEventListener('pointercancel', lifted, true);
    };
    window.addEventListener('click', eat, true);
    window.addEventListener('pointerup', lifted, true);
    window.addEventListener('pointercancel', lifted, true);
  }
  function down(e: PointerEvent, i: number) {
    if (e.button !== 0) return;
    swallow = false;
    // (Its lift comes here even off the cell, a mouse's too: the hold stops with it)
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // A synthetic press: nothing to capture.
    }
    const h = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      timer: holdTimer(() => {
        if (held !== h) return;
        held = null;
        swallowLift(h.id);
        tick();
        choose(i);
      }, HOLD_MS),
    };
    held = h;
  }
  function move(e: PointerEvent) {
    if (held?.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - held.x, e.clientY - held.y) >= DRAG_PX) up();
  }
  function up() {
    held?.timer();
    held = null;
  }
  function tap(i: number) {
    if (swallow) return;
    const item = items.cellItems[i];
    if (!item) return;
    tips.slow('bar-slide');
    if (item.empty) {
      tick();
      choose(i);
    } else menu.pick(item.id);
  }
</script>

<div
  bind:this={rowEl}
  class={cn('browse-row relative', !spots.length && 'grid grid-cols-5 gap-1')}
  role="group"
  aria-label={m.tools()}
  data-testid="tools"
  data-browse-row
  data-tool-chips
>
  {#each items.cellItems as item, i (item.id)}
    {@const spot = spots[i]}
    {@const value = items.rowValues[i] ?? null}
    <Button
      variant="bar"
      size="bar"
      class={cn('cell', spot && 'absolute inset-y-0')}
      data-lit={menu.hover === item.id || menu.picked === item.id || undefined}
      data-empty={item.empty || undefined}
      style={spot ? `left: ${spot.left}px; width: ${spot.width}px` : undefined}
      aria-current={item.on ? 'page' : undefined}
      aria-label={item.empty ? m.browse_cell_add_label() : undefined}
      aria-haspopup={item.empty ? 'menu' : undefined}
      data-nav-item={item.id}
      data-cell={i}
      data-testid={item.empty
        ? 'browse-cell-empty'
        : isRowTool(value)
          ? `tool-${value}`
          : 'browse-cell'}
      data-value={value ?? undefined}
      onpointerdown={(e) => down(e, i)}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
      oncontextmenu={(e) => {
        // (A screen reader's long press, or the menu key: the picker)
        e.preventDefault();
        up();
        choose(i);
      }}
      onclick={() => tap(i)}
    >
      <span
        data-tool-chip
        class={cn(
          'cell-chip flex items-center justify-center rounded-full px-3.5',
          item.empty ? 'cell-empty' : (item.on || menu.hover === item.id) && 'cell-on',
        )}
      >
        {#if item.list}
          <ListIcon
            list={item.list}
            class={cn('size-6', item.list.inbox && !item.list.color && 'text-inbox')}
          />
        {:else if item.icon}
          <item.icon class={cn(item.empty ? 'size-4' : 'size-6', 'shrink-0', item.iconClass)} />
        {/if}
      </span>
      <span class="cell-label max-w-full truncate text-center font-medium">{item.label}</span>
    </Button>
  {/each}
</div>

<style>
  .browse-row {
    height: 3.25rem;
  }
  .browse-row :global(.cell) {
    height: 100%;
    gap: 3px;
    touch-action: none;
    -webkit-touch-callout: none;
  }
  .cell-chip {
    height: round(1.75rem, 1px);
  }
  /* (The bar's names: 11 px, a line as high as they are, as the pill's .pill-label) */
  .cell-label {
    /* (At most 1.3× with the phone's font size: kit.css, "Large fonts") */
    font-size: calc(11px * var(--label-k));
    line-height: calc(12px * var(--label-k));
  }
  .cell-on {
    background: var(--muted);
  }
  :global(.dark) .cell-on {
    background: rgb(255 255 255 / 0.1);
  }
  /* A grey cell: a quiet chip, its + small, waiting to be picked */
  .cell-empty {
    background: var(--muted);
    width: round(1.75rem, 1px);
    padding: 0;
  }
</style>
