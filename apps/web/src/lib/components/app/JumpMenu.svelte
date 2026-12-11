<script lang="ts">
  import ArrowUpToLine from '@lucide/svelte/icons/arrow-up-to-line';
  import ArrowDownToLine from '@lucide/svelte/icons/arrow-down-to-line';
  import ArrowLeftToLine from '@lucide/svelte/icons/arrow-left-to-line';
  import ArrowRightToLine from '@lucide/svelte/icons/arrow-right-to-line';
  import ChevronsUpDown from '@lucide/svelte/icons/chevrons-up-down';
  import ChevronsLeftRight from '@lucide/svelte/icons/chevrons-left-right';
  import { closeOnBack } from '#lib/back.svelte.js';
  import { press as pressBuzz, tick as buzz } from '#lib/haptics.js';
  import { m } from '#lib/i18n.js';
  import { motionIn, motionOut, preset } from '#lib/motion/runtime/transitions.js';
  import { jumpMenu } from '#lib/jump-menu.svelte.js';
  import { reducedMotion } from '#lib/motion.svelte.js';
  import { cn } from '#lib/utils.js';

  /**
   * The jump menu (Te60Nzzu, lib/jump-menu): on phones one small button in place of "to the top"
   * and "to the bottom" (ToTop), there while the list is scrolled or enough of it lies below. It
   * opens a card above it: the list's sections stacked, up and down side by side at its foot.
   * A tap opens it and a tap on a row jumps; or hold the button and slide onto a row, and let go
   * there. Loaded on phones only (off the start). On a board: the columns, and to the first and
   * the last column, there while the board is wider than the screen. An arrow with nowhere to go
   * (at the top, at the end) is greyed.
   */
  let {
    bottom,
    toTop,
    toBottom,
  }: {
    /** The view has "to the bottom": not a board (ListColumn: no button in the calendar) */
    bottom: boolean;
    toTop: (from: Element) => void;
    toBottom: (from: Element) => void;
  } = $props();

  let open = $state(false);
  /** The section at the top of the list when it opened (its row's id): marked */
  let here = $state<string | null>(null);
  /** The row under a sliding finger */
  let lit = $state<string | null>(null);
  let button = $state<HTMLButtonElement>();
  let card = $state<HTMLElement>();
  /** Nowhere to go that way: the view is at its top (a board: its first column), at its end */
  let atStart = $state(false);
  let atEnd = $state(false);
  /** A board wider than the screen: the button shows (a list's rule, lib/islands.ts, sees no columns) */
  let boardMore = $state(false);
  const board = $derived(!bottom);
  /** The root's flags the button shows by on a list (lib/islands.ts): scrolled, or more below */
  let listFlags = $state(false);
  $effect(() => {
    const root = document.documentElement;
    const read = () =>
      (listFlags =
        root.hasAttribute('data-islands-scrolled') || root.hasAttribute('data-islands-more'));
    read();
    const watch = new MutationObserver(read);
    watch.observe(root, { attributeFilter: ['data-islands-scrolled', 'data-islands-more'] });
    return () => watch.disconnect();
  });
  // The button shown (its CSS below says when), for the undo card to keep clear of it
  // (UndoCard.svelte)
  $effect(() => {
    const root = document.documentElement;
    root.toggleAttribute('data-jump-shown', open || (board ? boardMore : listFlags));
    return () => root.removeAttribute('data-jump-shown');
  });
  /** A press on the button: it opened the card, or found it open; it slid off its start */
  let press: { id: number; x: number; y: number; wasOpen: boolean; moved: boolean } | null = null;

  const sections = $derived(jumpMenu.items?.jumpItems ?? []);

  /** What the arrows move: the list's scroller, or the board's row of columns */
  const scroller = () =>
    button
      ?.closest('[data-list-pane]')
      ?.querySelector<HTMLElement>(board ? '[data-testid=board]' : '[data-glass-scroller]') ?? null;
  function measure() {
    const s = scroller();
    if (!s) {
      atStart = atEnd = false;
      boardMore = false;
      return;
    }
    const [at, size, view] = board
      ? [Math.abs(s.scrollLeft), s.scrollWidth, s.clientWidth]
      : [s.scrollTop, s.scrollHeight, s.clientHeight];
    atStart = at <= 1;
    atEnd = at >= size - view - 1;
    boardMore = board && size > view + 1;
  }
  // Kept up to date while the card is open, and on a board for the button's showing
  $effect(() => {
    if (!open && !board) return;
    const pane = button?.closest('[data-list-pane]');
    if (!pane) return;
    let frame = requestAnimationFrame(measure);
    // (Once a frame, after what changed)
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    /** The scroller measured: its own scroll counts (captured: the pane doesn't scroll), not a column's */
    let watched: HTMLElement | null = null;
    const scrolled = (e: Event) => {
      if (e.target === watched) measure();
    };
    // The scroller and its children growing (a board's columns, the list's rows arriving), watched
    // again as the pane's content comes and goes (the scroller itself can be new)
    const sized = new ResizeObserver(later);
    let seen = new WeakSet<Element>();
    const watch = () => {
      const s = scroller();
      if (s !== watched) {
        sized.disconnect();
        seen = new WeakSet();
        sized.observe(pane);
        watched = s;
      }
      if (s)
        for (const el of [s, ...s.children])
          if (!seen.has(el)) {
            seen.add(el);
            sized.observe(el);
          }
      later();
    };
    const grown = new MutationObserver(watch);
    grown.observe(pane, { childList: true, subtree: true });
    watch();
    pane.addEventListener('scroll', scrolled, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      pane.removeEventListener('scroll', scrolled, true);
      sized.disconnect();
      grown.disconnect();
    };
  });

  closeOnBack(
    () => open,
    () => close(),
    undefined,
    true,
  );

  // A tap anywhere else (a scroll's start too) or Escape closes it.
  $effect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      const t = e.target as Node;
      if (card?.contains(t) || button?.contains(t)) return;
      close();
      // That tap only closes it: its click opens no task under it (a scroll from it still goes).
      const swallow = (c: MouseEvent) => {
        c.preventDefault();
        c.stopPropagation();
      };
      const done = () => {
        document.removeEventListener('click', swallow, true);
        document.removeEventListener('pointercancel', done, true);
      };
      document.addEventListener('click', swallow, { capture: true, once: true });
      // (A scroll from it brings no click: nothing to swallow after it)
      document.addEventListener('pointercancel', done, { capture: true, once: true });
      setTimeout(done, 500);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', key);
    };
  });

  function show() {
    const at = jumpMenu.items?.sectionAtTop();
    here = at ? `section:${at}` : null;
    measure();
    open = true;
  }
  function close() {
    open = false;
    lit = null;
    press = null;
  }
  function pick(id: string) {
    close();
    if (!button) return;
    if (id === 'top') toTop(button);
    else if (id === 'bottom') toBottom(button);
    else if (id === 'first' || id === 'last') {
      const s = scroller();
      const behavior = reducedMotion() ? 'instant' : 'smooth';
      // (Right to left, the row's end is at -scrollWidth)
      const end = s
        ? (s.scrollWidth - s.clientWidth) * (getComputedStyle(s).direction === 'rtl' ? -1 : 1)
        : 0;
      s?.scrollTo({ left: id === 'first' ? 0 : end, behavior });
    } else sections.find((s) => s.id === id)?.run();
  }

  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    // (It ticks when pressed, as the bar's buttons do; IERFw8LO)
    pressBuzz();
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, wasOpen: open, moved: false };
    try {
      button?.setPointerCapture(e.pointerId);
    } catch {
      // (No such pointer: a made-up event)
    }
    if (!open) show();
  }
  function move(e: PointerEvent) {
    if (!press || e.pointerId !== press.id) return;
    if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 8) return;
    press.moved = true;
    const row = document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest<HTMLElement>('[data-jump-item]');
    // (A greyed arrow doesn't light up)
    const id =
      row && card?.contains(row) && !row.hasAttribute('disabled')
        ? (row.dataset.jumpItem ?? null)
        : null;
    if (id !== lit) {
      lit = id;
      if (id) buzz();
    }
  }
  function up(e: PointerEvent) {
    if (!press || e.pointerId !== press.id) return;
    releasedAt = e.timeStamp;
    const p = press;
    press = null;
    if (p.moved) {
      // Slid: let go on a row picks it, anywhere else closes.
      const id = lit;
      lit = null;
      if (id) pick(id);
      else close();
    } else if (p.wasOpen) close();
  }
  function cancel(e: PointerEvent) {
    if (press?.id !== e.pointerId) return;
    const slid = press.moved;
    press = null;
    lit = null;
    // (A slide taken away, as one let go off the rows)
    if (slid) close();
  }
  // (The keyboard's click, or a screen reader's with no press before it: pointers open it on their
  // press)
  let releasedAt = -Infinity;
  const click = (e: MouseEvent) => {
    if (e.detail !== 0 && e.timeStamp - releasedAt < 500) return;
    if (open) close();
    else show();
  };

  /** Up and down: arrows to a line (to the top, to the bottom; a board's first and last column) */
  const ARROW_ICONS = {
    top: ArrowUpToLine,
    bottom: ArrowDownToLine,
    first: ArrowLeftToLine,
    last: ArrowRightToLine,
  };
  /** The card comes as a menu does, from its button below it (the runtime: reduced motion fades) */
  const pop = { preset: preset('pop', { side: 'top' }) };
</script>

<button
  bind:this={button}
  type="button"
  class:open
  class:on-board={board}
  class:board={board && boardMore}
  data-islands-jump
  data-testid="jump-menu-button"
  aria-label={m.jump_menu()}
  aria-expanded={open}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={cancel}
  onclick={click}
>
  {#if board}<ChevronsLeftRight aria-hidden="true" />{:else}<ChevronsUpDown
      aria-hidden="true"
    />{/if}
</button>

{#snippet arrow(id: 'top' | 'bottom' | 'first' | 'last', label: string, off: boolean)}
  {@const Icon = ARROW_ICONS[id]}
  <button
    type="button"
    class={cn(
      'grid h-10 flex-1 place-items-center rounded-full transition-colors duration-(--motion-fade) disabled:text-muted-foreground disabled:opacity-40',
      lit === id ? 'bg-primary text-primary-foreground' : 'bg-fill-quiet',
    )}
    disabled={off}
    data-jump-item={id}
    data-testid="jump-{id}"
    aria-label={label}
    onclick={() => pick(id)}
  >
    <Icon class="size-4" aria-hidden="true" />
  </button>
{/snippet}

{#if open}
  <div
    bind:this={card}
    class="jump-card"
    data-jump-card
    role="group"
    aria-label={m.jump_menu()}
    data-testid="jump-menu"
    in:motionIn={pop}
    out:motionOut={pop}
  >
    {#if sections.length}
      <div class="jump-sections flex flex-col">
        {#each sections as s (s.id)}
          <button
            type="button"
            class={cn(
              'text-meta flex min-h-10 items-center gap-2 rounded-2xl px-3 text-start transition-colors duration-(--motion-fade)',
              lit === s.id
                ? 'bg-primary text-primary-foreground'
                : s.id === here && 'bg-fill-quiet font-semibold',
            )}
            data-jump-item={s.id}
            data-testid="jump-section"
            aria-current={s.id === here ? 'location' : undefined}
            onclick={() => pick(s.id)}
          >
            <span class="min-w-0 flex-1 truncate">{s.label}</span>
            <span class="shrink-0 text-xs tabular-nums opacity-60">{s.count ?? 0}</span>
          </button>
        {/each}
      </div>
    {/if}
    <!-- (Up and down a half of the card's width each) -->
    <div class="jump-arrows flex gap-2 p-1">
      {#if board}
        {@render arrow('first', m.jump_first_column(), atStart)}
        {@render arrow('last', m.jump_last_column(), atEnd)}
      {:else}
        {@render arrow('top', m.scroll_to_top(), atStart)}
        {@render arrow('bottom', m.scroll_to_bottom(), atEnd)}
      {/if}
    </div>
  </div>
{/if}

<style>
  /* Phones only, 40 px, left of + (MobileNav, eL4NR16K: + 60 px, 22 px from the screen's right
     edge, 13 px above the 66 px pill, which is --pill-bottom, 22 px, from the bottom), 12 px from
     it, their bottoms level; the desktop keeps its two buttons, and phones lose theirs
     (islands.css). */
  [data-islands-jump] {
    display: none;
  }
  :global(html[data-islands][data-glass-phone]) [data-islands-jump] {
    display: grid;
    place-items: center;
    position: absolute;
    right: calc(22px + 60px + 12px);
    bottom: calc(max(22px, calc(env(safe-area-inset-bottom, 0px) + 0.75rem)) + 66px + 13px);
    z-index: 30;
    width: 2.5rem;
    height: 2.5rem;
    border-radius: 999px;
    color: var(--muted-foreground);
    background: var(--island-bg);
    box-shadow: var(--island-rim), var(--island-shadow);
    touch-action: none;
    -webkit-touch-callout: none;
    user-select: none;
    opacity: 0;
    scale: 0.8;
    visibility: hidden;
    pointer-events: none;
    transition-property: opacity, scale, visibility, filter;
    transition-duration: var(--island-dur), var(--island-dur), var(--island-dur), 160ms;
    transition-timing-function: var(--island-ease), var(--island-ease), var(--island-ease), linear;
  }
  /* (Dark: a shade lighter than the islands' material, 5.5 % of the ink in it) */
  :global(html.dark[data-islands][data-glass-phone]) [data-islands-jump] {
    background: color-mix(in oklab, var(--foreground) 5.5%, var(--island-bg));
  }
  [data-islands-jump] > :global(svg) {
    width: 1.125rem;
    height: 1.125rem;
  }
  /* (A finger's room round it: 3 rem) */
  [data-islands-jump]::after {
    content: '';
    position: absolute;
    inset: -0.25rem;
  }
  /* There when there's somewhere to go: scrolled down, or enough below (lib/islands.ts); on a board,
     while it's wider than the screen (.board) */
  :global(html[data-islands][data-glass-phone]:is([data-islands-scrolled], [data-islands-more]))
    [data-islands-jump]:not(.on-board),
  :global(html[data-islands][data-glass-phone]) [data-islands-jump]:is(.open, .board) {
    opacity: 1;
    scale: 1;
    visibility: visible;
    pointer-events: auto;
  }
  /* + dragged, or a task open in place (MobileNav's jumpAway): out of its way */
  :global(html[data-islands][data-glass-phone][data-jump-away]) [data-islands-jump]:not(.open) {
    opacity: 0;
    scale: 0.8;
    visibility: hidden;
    pointer-events: none;
  }
  [data-islands-jump].open {
    color: var(--primary);
  }
  /* The list moving under a finger (lib/scroll-chrome.ts): it steps back with the pills. A filter,
     so its own coming and going (opacity) keeps its timing. */
  :global(html[data-islands][data-glass-phone][data-chrome-moving]) [data-islands-jump]:not(.open) {
    filter: opacity(0.4);
    transition-duration: var(--island-dur), var(--island-dur), var(--island-dur), 90ms;
  }

  /* The card: above the button, their right edges level, growing out of it */
  .jump-card {
    position: absolute;
    right: calc(22px + 60px + 12px);
    bottom: calc(max(22px, calc(env(safe-area-inset-bottom, 0px) + 0.75rem)) + 79px + 40px + 8px);
    z-index: 31;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 7rem;
    max-width: min(16rem, calc(100% - 22px - 60px - 12px - 12px));
    max-height: calc(100% - env(safe-area-inset-bottom, 0px) - 14rem);
    padding: 0.25rem;
    border-radius: 1.25rem;
    background: var(--island-bg);
    box-shadow: var(--island-rim), var(--island-shadow);
    transform-origin: bottom right;
    touch-action: pan-y;
    user-select: none;
  }
  .jump-sections {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
</style>
