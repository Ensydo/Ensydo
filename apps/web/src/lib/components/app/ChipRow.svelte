<script lang="ts">
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { m } from '#lib/i18n.js';
  import { chip } from '#lib/chip.js';
  import { cn } from '#lib/utils.js';

  /**
   * A row of chips that scrolls sideways, one of them on: the icon and emoji pickers' categories
   * (BFysQHqP). It fades out on a side with more chips (there were 45 more nobody saw); a mouse
   * gets arrows there and its wheel scrolls it.
   */
  let {
    items,
    value,
    phone = false,
    label,
    testid,
    onpick,
  }: {
    items: readonly { id: string; label: string }[];
    /** The chip that's on; none while a search shows */
    value: string | null;
    phone?: boolean;
    label: string;
    testid?: string;
    onpick: (id: string) => void;
  } = $props();

  let row = $state<HTMLElement | null>(null);
  /** Chips hidden before and after what the row shows */
  let more = $state({ start: false, end: false });
  function measure() {
    if (!row) return;
    const end = row.scrollWidth - row.clientWidth;
    more = { start: row.scrollLeft > 1, end: row.scrollLeft < end - 1 };
  }
  $effect(() => {
    void items;
    if (!row) return;
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(row);
    return () => seen.disconnect();
  });
  // The chip that's on stays in view, when the emoji list's scrolling moves it
  $effect(() => {
    if (!row || !value) return;
    row
      .querySelector(`[data-chip="${CSS.escape(value)}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  const FADE = '2.5rem';
  const fade = $derived(
    more.start || more.end
      ? `linear-gradient(to right, ${more.start ? `transparent, #000 ${FADE}` : '#000'}, ${more.end ? `#000 calc(100% - ${FADE}), transparent` : '#000'})`
      : undefined,
  );
  /** An up/down wheel scrolls the row sideways */
  function wheel(e: WheelEvent) {
    if (!row || Math.abs(e.deltaX) >= Math.abs(e.deltaY) || !(more.start || more.end)) return;
    e.preventDefault();
    row.scrollLeft += e.deltaY;
  }
  function page(dir: 1 | -1) {
    row?.scrollBy({ left: dir * row.clientWidth * 0.7, behavior: 'smooth' });
  }
</script>

{#snippet arrow(dir: 1 | -1)}
  <!-- Mouse only: a finger swipes -->
  <button
    type="button"
    tabindex="-1"
    class={cn(
      'bg-popover text-muted-foreground hover:text-foreground hover:bg-accent absolute top-1/2 z-10 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border shadow-sm pointer-coarse:hidden',
      dir < 0 ? 'start-0' : 'end-0',
    )}
    aria-label={dir < 0 ? m.scroll_back() : m.scroll_on()}
    data-testid={testid && `${testid}-${dir < 0 ? 'back' : 'on'}`}
    onclick={() => page(dir)}
  >
    {#if dir < 0}<ChevronLeft class="size-4" />{:else}<ChevronRight class="size-4" />{/if}
  </button>
{/snippet}

<div class="relative shrink-0">
  <!-- Its padding keeps the chips' rings in view -->
  <div
    bind:this={row}
    class="-mx-1 flex gap-1 overflow-x-auto px-1 py-1 [scrollbar-width:none]"
    style:mask-image={fade}
    role="group"
    aria-label={label}
    data-testid={testid}
    data-more={more.end ? 'end' : more.start ? 'start' : undefined}
    onscroll={measure}
    onwheel={wheel}
  >
    {#each items as c (c.id)}
      {@const on = value === c.id}
      <button
        type="button"
        aria-pressed={on}
        data-chip={c.id}
        class={cn(
          chip(phone),
          'focus-ring cursor-pointer whitespace-nowrap',
          on ? 'bg-accent text-foreground' : 'text-muted-foreground bg-fill-quiet',
        )}
        onclick={() => onpick(c.id)}
      >
        {c.label}
      </button>
    {/each}
  </div>
  {#if more.start}{@render arrow(-1)}{/if}
  {#if more.end}{@render arrow(1)}{/if}
</div>
