<script lang="ts">
  import { TouchRow } from '#lib/components/ui/touch-row/index.js';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import { Portal } from 'bits-ui';
  import SheetScrollIndicator from '../SheetScrollIndicator.svelte';
  import { onDestroy, type Snippet } from 'svelte';
  import { closeOnBack } from '#lib/back.svelte.js';
  import { setInPlace, type InPlace } from './context.js';
  import { pressedAt } from './pointer.js';

  /**
   * A phone's menu where it was opened (Xt2CW60h): under (or over, with more room there) the
   * button tapped, lined up with its nearer side; a submenu (`anchor` 'parent') takes its parent's
   * place with a back row. A tap beside it closes it (and isn't passed on), as do Back and Escape.
   */
  let {
    open = $bindable(false),
    title,
    testid,
    anchor,
    width,
    parent,
    children,
    onclosed,
  }: {
    open: boolean;
    title: string;
    testid?: string;
    anchor: HTMLElement | 'parent';
    /** A set width (a menu of controls, as View's), not as wide as its rows */
    width?: string;
    /** The in-place menu it was opened from, with `anchor` 'parent' */
    parent?: InPlace;
    children: Snippet;
    onclosed?: () => void;
  } = $props();

  const sub = $derived(anchor === 'parent');
  let covered = $state(false);
  let place = $state<Record<string, string>>({});
  let panel = $state<HTMLElement | null>(null);

  setInPlace({ place: () => place, cover: (on) => (covered = on) });

  const MARGIN = 12;
  const GAP = 6;

  function measure() {
    if (anchor === 'parent') return (place = { ...parent!.place() });
    let r = anchor.getBoundingClientRect();
    // Gone or hidden since (a bar that turned into another): where it was pressed is all there is
    if (!anchor.isConnected || !r.height)
      r = new DOMRect(window.innerWidth / 2, window.innerHeight / 2, 0, 0);
    // Off the screen by now (New in Browse's card, which has closed): the menu went there with it,
    // out of sight, when it measured again (a slow phone's next frame, the browser's bar coming)
    else if (r.top >= window.innerHeight || r.bottom <= 0) {
      const y = pressedAt(anchor)?.y ?? window.innerHeight / 2;
      r = new DOMRect(r.x, Math.min(y, window.innerHeight) - r.height / 2, r.width, r.height);
    }
    const vw = window.innerWidth;
    const vh = window.visualViewport?.height ?? window.innerHeight;
    // Down to the phone's bar, not over it (unless it's opened from the bar)
    const bar = [...document.querySelectorAll('nav')]
      .map((n) => n.getBoundingClientRect())
      .find((b) => b.height && b.bottom >= vh - 100 && b.top > vh / 2 && b.top > r.bottom);
    // (A bar slid away below the screen isn't a floor)
    const floor = bar ? Math.min(bar.top, vh) : vh;
    const below = floor - r.bottom - GAP - MARGIN;
    const above = r.top - GAP - MARGIN;
    // All it holds (not the height it's held to now): the part that scrolls, and what's around it
    const inner = panel?.querySelector<HTMLElement>('.in-place-scroll');
    const want =
      panel && inner ? panel.offsetHeight - inner.clientHeight + inner.scrollHeight : 320;
    const down = below >= Math.min(want, 280) || below >= above;
    const next: Record<string, string> = down
      ? { top: `${r.bottom + GAP}px`, 'max-height': `${below}px` }
      : // (`bottom` is from the window's bottom, not the visible part's: a keyboard may cover some)
        { bottom: `${window.innerHeight - r.top + GAP}px`, 'max-height': `${above}px` };
    // Moved in from its button's side where it's too wide for the room there (View, on a phone)
    const most = Math.max(MARGIN, vw - MARGIN - (panel?.offsetWidth ?? 0));
    const side = (at: number) => `${Math.min(Math.max(MARGIN, at), most)}px`;
    if (r.left + r.width / 2 < vw / 2) next.left = side(r.left);
    else next.right = side(vw - r.right);
    next['transform-origin'] = `${next.left ? 'left' : 'right'} ${down ? 'top' : 'bottom'}`;
    place = next;
  }

  $effect(() => {
    if (!open) return;
    measure();
    // Again once it's drawn: its real height decides up or down. The focus goes in (keys, Tab).
    const frame = requestAnimationFrame(() => {
      measure();
      if (!panel?.contains(document.activeElement)) panel?.focus({ preventScroll: true });
    });
    parent?.cover(true);
    const again = () => measure();
    window.addEventListener('resize', again);
    window.visualViewport?.addEventListener('resize', again);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', again);
      window.visualViewport?.removeEventListener('resize', again);
      parent?.cover(false);
      // Back to the button it came from, if the focus was in the menu
      if (anchor !== 'parent' && anchor.isConnected && panel?.contains(document.activeElement))
        anchor.focus({ preventScroll: true });
    };
  });

  // (No way out to wait for: closed is out of sight)
  let shown = false;
  $effect(() => {
    if (open) shown = true;
    else if (shown) {
      shown = false;
      onclosed?.();
    }
  });
  // (Gone while open: a parent's shade closed it, or what holds it went)
  onDestroy(() => shown && onclosed?.());

  closeOnBack(
    () => open,
    () => (open = false),
  );

  function key(e: KeyboardEvent) {
    // (Not what a field or select in it took already; and the sheet under it stays)
    const picking = document.querySelector('[data-slot="select-content"]');
    if (e.key === 'Escape' && open && !covered && !e.defaultPrevented && !picking) {
      e.preventDefault();
      open = false;
    }
  }

  /**
   * The rest of the tap that closed it (its release and click) reaches nothing: the shade is gone
   * by then, and the row under it would open.
   */
  function swallowTap() {
    const eat = (e: Event) => {
      e.stopPropagation();
      e.preventDefault();
    };
    const types = ['pointerup', 'mouseup', 'touchend', 'click'] as const;
    for (const t of types) window.addEventListener(t, eat, { capture: true });
    const done = () => {
      for (const t of types) window.removeEventListener(t, eat, { capture: true });
    };
    window.addEventListener('click', () => setTimeout(done), { capture: true, once: true });
    setTimeout(done, 700);
  }

  const style = $derived(
    Object.entries(place)
      .map(([k, v]) => `${k}:${v}`)
      .join(';'),
  );
</script>

<!-- (Before a sheet under it hears it: only the menu closes) -->
<svelte:window onkeydowncapture={key} />

{#if open}
  <Portal>
    {#if !sub}
      <!-- Takes the tap beside the menu: it only closes it -->
      <div
        class="fixed inset-0 z-(--z-overlay)"
        role="presentation"
        onpointerdown={(e) => {
          e.preventDefault();
          swallowTap();
          open = false;
        }}
      ></div>
    {/if}
    <div
      bind:this={panel}
      role="dialog"
      aria-label={title}
      tabindex="-1"
      data-testid={testid}
      data-in-place
      data-state="open"
      class={[
        'ring-outline bg-popover outline-hidden text-popover-foreground in-place-pop fixed z-(--z-overlay) flex w-max max-w-[calc(100vw-1.5rem)] min-w-56 flex-col overflow-hidden rounded-2xl p-1.5 shadow-lg ring-1',
        covered && 'invisible',
      ]}
      style="{style}{width ? `;width:${width}` : ''}"
    >
      {#if sub}
        <TouchRow size="up" onclick={() => (open = false)} data-testid="in-place-back">
          <ChevronLeft class="size-5" aria-hidden="true" />
          <span class="truncate">{title}</span>
        </TouchRow>
        <div class="bg-border mx-2 mb-1 h-px shrink-0"></div>
      {/if}
      <!-- What scrolls, inside the padding: its scrollbar clear of the round corners -->
      <div
        data-sheet-scroll
        class="in-place-scroll flex min-h-0 flex-col overflow-x-hidden overflow-y-auto overscroll-contain rounded-xl"
      >
        {@render children()}
      </div>
      <!-- Phones: the sheets' round thumb, not the browser's square bar -->
      <SheetScrollIndicator sheet={panel} />
    </div>
  </Portal>
{/if}

<style>
  /* Thumb-sized and alike: the menu's rows, its choices side by side and its fields all 44 px */
  [data-in-place] :global([role='menuitem']) {
    min-height: 2.75rem;
  }
  [data-in-place] :global(.segmented > *) {
    height: 2.375rem;
    font-size: 0.9375rem;
    gap: 0.375rem;
    padding-inline: 0.25rem;
  }
  [data-in-place] :global(.segmented) {
    padding: 3px;
  }
  .in-place-scroll {
    scrollbar-width: thin;
    scrollbar-color: color-mix(in oklab, currentColor 22%, transparent) transparent;
  }
  [data-in-place] :global([data-testid='view-order']) {
    height: 2.75rem;
    font-size: 0.875rem;
  }
  [data-in-place] :global([data-slot='select-trigger']) {
    height: 2.75rem !important;
    font-size: 0.9375rem;
  }
  .in-place-pop {
    animation: in-place-pop 160ms cubic-bezier(0.2, 0.9, 0.3, 1);
  }
  @keyframes in-place-pop {
    from {
      opacity: 0;
      transform: scale(0.94);
    }
  }
</style>
