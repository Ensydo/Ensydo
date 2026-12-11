<script lang="ts">
  import { wheelDrag } from '#lib/wheel-drag.js';
  import { m } from '#lib/i18n.js';
  import { hour12 } from '#lib/format.svelte.js';
  import { cn } from '#lib/utils.js';
  import { reducedMotion } from '#lib/motion.svelte.js';

  /**
   * Hours and minutes on scrolling wheels, like a phone's alarm clock: snapped, the middle row is
   * the time. Minutes in 5-minute steps, or every minute with `exact`; 12-hour format adds an
   * AM/PM wheel. A tap on a row or the arrow keys move a wheel too.
   *
   * Hours and minutes loop, as an alarm clock's do: 23 sits above 00 and
   * 55 above 00. Their rows are drawn COPIES times over; once a wheel comes to rest it's moved,
   * without a visible change, back to the same row in the middle copy, so there's always room to
   * flick either way. AM/PM (two rows) doesn't loop.
   */
  let {
    value,
    onchange,
    exact = false,
    large = false,
  }: {
    /** "HH:MM" */
    value: string;
    onchange: (time: string) => void;
    exact?: boolean;
    large?: boolean;
  } = $props();

  const ROW = $derived(large ? 44 : 36);
  /** Rows above and below the middle one */
  const AROUND = 2;
  /** How many times a looping wheel's rows are drawn; it rests in the middle copy */
  const COPIES = 5;
  const MIDDLE = Math.floor(COPIES / 2);

  const pad = (n: number) => String(n).padStart(2, '0');
  const twelve = $derived(hour12());
  const hours = $derived(
    twelve ? [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] : Array.from({ length: 24 }, (_, i) => i),
  );
  const minutes = $derived(Array.from({ length: exact ? 60 : 12 }, (_, i) => (exact ? i : i * 5)));

  const h = $derived(Number(value.slice(0, 2)));
  const min = $derived(Number(value.slice(3, 5)));
  /** Where each wheel stands for `value` */
  const at = $derived({
    hour: twelve ? h % 12 : h,
    minute: exact ? min : Math.round(min / 5) % 12,
    ampm: h < 12 ? 0 : 1,
  });

  type Wheel = 'hour' | 'minute' | 'ampm';
  const loops = (w: Wheel) => w !== 'ampm';
  const count = (w: Wheel) => (w === 'hour' ? hours.length : w === 'minute' ? minutes.length : 2);
  /** The row (of all drawn, copies included) that shows item `i` when the wheel rests there */
  const restRow = (w: Wheel, i: number) => (loops(w) ? MIDDLE * count(w) + i : i);
  /** Where a wheel is scrolled when row `k` is in the middle (a looping wheel has no spacers) */
  const rowTop = (w: Wheel, k: number) => (loops(w) ? k - AROUND : k) * ROW;
  /** The row in the middle now */
  function rowAt(w: Wheel, el: HTMLElement) {
    const k = Math.round(el.scrollTop / ROW);
    return loops(w) ? k + AROUND : Math.min(count(w) - 1, Math.max(0, k));
  }
  const els: Record<Wheel, HTMLElement | null> = $state({ hour: null, minute: null, ampm: null });
  /** A wheel the user is moving: it's not moved to `value` meanwhile */
  // Plain Set: nothing renders from it.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const moving = new Set<Wheel>();
  const timers: Partial<Record<Wheel, ReturnType<typeof setTimeout>>> = {};

  const smooth = () => (reducedMotion() ? 'instant' : ('smooth' as const));

  // Follow the value (picked elsewhere, typed, or on opening) where nobody is scrolling.
  $effect(() => {
    const row = ROW;
    for (const w of ['hour', 'minute', 'ampm'] as Wheel[]) {
      const el = els[w];
      const i = at[w];
      if (!el || moving.has(w)) continue;
      const top = (loops(w) ? MIDDLE * count(w) + i - AROUND : i) * row;
      if (Math.abs(el.scrollTop - top) > 1) el.scrollTop = top;
    }
  });

  function indexOf(w: Wheel) {
    const el = els[w];
    if (!el) return at[w];
    const n = count(w);
    return ((rowAt(w, el) % n) + n) % n;
  }

  /** The time the wheels show now */
  function read(): string {
    let hour = hours[indexOf('hour')] ?? 0;
    if (twelve) hour = (hour % 12) + (indexOf('ampm') === 1 ? 12 : 0);
    return `${pad(hour)}:${pad(minutes[indexOf('minute')] ?? 0)}`;
  }

  function onscroll(w: Wheel) {
    // Where the value already has it (moved there from here): nothing to do.
    const el = els[w];
    if (el && !moving.has(w) && Math.abs(el.scrollTop - rowTop(w, restRow(w, at[w]))) <= 1) return;
    moving.add(w);
    clearTimeout(timers[w]);
    timers[w] = setTimeout(() => {
      moving.delete(w);
      // At rest: back to the same item in the middle copy (it looks the same), room both ways.
      const el = els[w];
      if (el && loops(w)) {
        const top = rowTop(w, restRow(w, indexOf(w)));
        if (Math.abs(el.scrollTop - top) > 1) el.scrollTop = top;
      }
      const t = read();
      if (t !== value) onchange(t);
    }, 120);
  }

  /** Scrolls row `k` (of all drawn) into the middle */
  function go(w: Wheel, k: number) {
    els[w]?.scrollTo({ top: rowTop(w, k), behavior: smooth() });
  }
</script>

{#snippet wheel(w: Wheel, label: string, items: string[])}
  <div
    bind:this={els[w]}
    class="relative z-10 w-16 snap-y snap-mandatory overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    style:height="{ROW * (AROUND * 2 + 1)}px"
    style:mask-image="linear-gradient(transparent, #000 35%, #000 65%, transparent)"
    role="listbox"
    tabindex="0"
    data-scroll-bare
    aria-label={label}
    aria-activedescendant="{w}-{restRow(w, at[w])}"
    data-wheel={w}
    data-sheet-no-drag
    {@attach wheelDrag(ROW)}
    onscroll={() => onscroll(w)}
    onkeydown={(e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const el = els[w];
      if (el) go(w, rowAt(w, el) + (e.key === 'ArrowDown' ? 1 : -1));
    }}
  >
    {#if !loops(w)}<div style:height="{ROW * AROUND}px"></div>{/if}
    {#each loops(w) ? Array.from({ length: COPIES }, () => items).flat() : items as item, k (k)}
      {@const i = k % items.length}
      <!-- Only the middle copy is read out; the others are the same rows again. -->
      <div
        id="{w}-{k}"
        role="option"
        aria-selected={k === restRow(w, at[w])}
        aria-hidden={loops(w) && Math.floor(k / items.length) !== MIDDLE ? 'true' : undefined}
        tabindex="-1"
        class={cn(
          'flex cursor-pointer snap-center items-center justify-center tabular-nums',
          large ? 'text-2xl' : 'text-xl',
          i === at[w] ? 'text-foreground font-semibold' : 'text-muted-foreground',
        )}
        style:height="{ROW}px"
        onclick={() => go(w, k)}
        onkeydown={() => {}}
      >
        {item}
      </div>
    {/each}
    {#if !loops(w)}<div style:height="{ROW * AROUND}px"></div>{/if}
  </div>
{/snippet}

<div class="relative flex justify-center gap-1" data-testid="time-wheel">
  <!-- The band the middle row sits in -->
  <div
    class="bg-muted pointer-events-none absolute inset-x-0 rounded-control"
    style:top="{ROW * AROUND}px"
    style:height="{ROW}px"
  ></div>
  {@render wheel(
    'hour',
    m.time_hour(),
    hours.map((x) => (twelve ? String(x) : pad(x))),
  )}
  <div class={cn('relative z-10 self-center font-semibold', large ? 'text-2xl' : 'text-xl')}>:</div>
  {@render wheel('minute', m.time_minute(), minutes.map(pad))}
  {#if twelve}
    {@render wheel('ampm', m.time_ampm(), ['AM', 'PM'])}
  {/if}
</div>
