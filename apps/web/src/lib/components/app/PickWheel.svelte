<script lang="ts" generics="K extends string">
  import { wheelDrag } from '#lib/wheel-drag.js';
  import type { Snippet } from 'svelte';
  import { cn } from '#lib/utils.js';
  import { reducedMotion } from '#lib/motion.svelte.js';

  /**
   * Columns of choices on scrolling wheels, in TimeWheel's look: snapped, the middle row of each
   * column is its value. A tap on a row, the arrow keys or the mouse wheel move a column too.
   * Unlike TimeWheel's hours and minutes the columns don't loop: each has a first and a last row.
   */
  let {
    columns,
    onchange,
    large = false,
    after,
  }: {
    columns: {
      key: K;
      /** Read out for the column */
      label: string;
      items: { value: number; label: string }[];
      value: number;
      /** A wider column for words ("2 weeks before") */
      wide?: boolean;
    }[];
    onchange: (key: K, value: number) => void;
    large?: boolean;
    /** Beside the last column ("before") */
    after?: Snippet;
  } = $props();

  const uid = $props.id();
  const ROW = $derived(large ? 44 : 36);
  /** Rows above and below the middle one */
  const AROUND = 2;

  const els: Record<string, HTMLElement | null> = $state({});
  /** A column the user is moving: it's not moved to its value meanwhile */
  // Plain Set: nothing renders from it.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const moving = new Set<string>();
  const timers: Record<string, ReturnType<typeof setTimeout>> = {};

  type Column = (typeof columns)[number];
  /** The row of the column's value, or the nearest one when its items don't have it */
  function indexIn(c: Column) {
    const i = c.items.findIndex((x) => x.value === c.value);
    if (i >= 0) return i;
    const after = c.items.findIndex((x) => x.value > c.value);
    return after < 0 ? c.items.length - 1 : after;
  }
  const rowAt = (c: Column, el: HTMLElement) =>
    Math.min(c.items.length - 1, Math.max(0, Math.round(el.scrollTop / ROW)));

  // Follow the values (on opening, or a column's items changed) where nobody is scrolling.
  $effect(() => {
    const row = ROW;
    for (const c of columns) {
      const el = els[c.key];
      const top = indexIn(c) * row;
      if (!el || moving.has(c.key)) continue;
      if (Math.abs(el.scrollTop - top) > 1) el.scrollTop = top;
    }
  });

  /** A column came to rest: its value is the middle row (read afresh: its items may have changed) */
  function rest(key: K) {
    clearTimeout(timers[key]);
    delete timers[key];
    moving.delete(key);
    const c = columns.find((x) => x.key === key);
    const el = els[key];
    if (!c || !el) return;
    const value = c.items[rowAt(c, el)]?.value;
    if (value !== undefined && value !== c.value) onchange(key, value);
  }

  /** Takes every column that's still turning at the row it shows now (before using the values) */
  export function settle() {
    for (const key of Object.keys(timers) as K[]) rest(key);
  }

  $effect(() => () => {
    for (const t of Object.values(timers)) clearTimeout(t);
  });

  function onscroll(c: Column) {
    const el = els[c.key];
    if (!el) return;
    // Where the value already has it (moved there from here): nothing to do.
    if (!moving.has(c.key) && Math.abs(el.scrollTop - indexIn(c) * ROW) <= 1) return;
    moving.add(c.key);
    clearTimeout(timers[c.key]);
    timers[c.key] = setTimeout(() => rest(c.key), 120);
  }

  /** Scrolls row `k` into the middle */
  function go(key: K, k: number) {
    els[key]?.scrollTo({ top: k * ROW, behavior: reducedMotion() ? 'instant' : 'smooth' });
  }
</script>

<div class="relative flex justify-center gap-1" data-testid="pick-wheel">
  <!-- The band the middle row sits in -->
  <div
    class="bg-muted pointer-events-none absolute inset-x-0 rounded-control"
    style:top="{ROW * AROUND}px"
    style:height="{ROW}px"
  ></div>
  {#each columns as c (c.key)}
    {@const at = indexIn(c)}
    <div
      bind:this={els[c.key]}
      class={cn(
        'relative z-10 snap-y snap-mandatory overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        c.wide ? 'min-w-0 flex-1' : 'w-16 shrink-0',
      )}
      style:height="{ROW * (AROUND * 2 + 1)}px"
      style:mask-image="linear-gradient(transparent, #000 35%, #000 65%, transparent)"
      role="listbox"
      tabindex="0"
      data-scroll-bare
      aria-label={c.label}
      aria-activedescendant="{uid}-{c.key}-{at}"
      data-wheel={c.key}
      data-sheet-no-drag
      {@attach wheelDrag(ROW)}
      onscroll={() => onscroll(c)}
      onkeydown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const el = els[c.key];
        if (el) go(c.key, rowAt(c, el) + (e.key === 'ArrowDown' ? 1 : -1));
      }}
    >
      <div style:height="{ROW * AROUND}px"></div>
      {#each c.items as item, k (item.value)}
        <div
          id="{uid}-{c.key}-{k}"
          role="option"
          aria-selected={k === at}
          tabindex="-1"
          class={cn(
            'flex cursor-pointer snap-center items-center justify-center px-1 whitespace-nowrap tabular-nums',
            c.wide ? (large ? 'text-base' : 'text-sm') : large ? 'text-xl' : 'text-lg',
            k === at ? 'text-foreground font-semibold' : 'text-muted-foreground',
          )}
          style:height="{ROW}px"
          onclick={() => go(c.key, k)}
          onkeydown={() => {}}
        >
          {item.label}
        </div>
      {/each}
      <div style:height="{ROW * AROUND}px"></div>
    </div>
  {/each}
  {#if after}
    <div class={cn('relative z-10 self-center px-1', large ? 'text-base' : 'text-sm')}>
      {@render after()}
    </div>
  {/if}
</div>
