<script lang="ts">
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { rangeDays, shiftAnchor } from '#lib/calendar-layout.js';
  import { addDays } from '#lib/dates.js';
  import { weekStartsOn } from '#lib/format.svelte.js';
  import { intlLocale, m } from '#lib/i18n.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { cn } from '#lib/utils.js';

  /**
   * A small month to jump to a date (the month name's popover on desktop, its menu on phones):
   * the days shown now are marked, today in red.
   */
  let {
    anchor,
    today,
    from = null,
    to = null,
    phone = false,
    onpick,
  }: {
    anchor: string;
    today: string;
    /** The days shown now, `to` exclusive */
    from?: string | null;
    to?: string | null;
    phone?: boolean;
    onpick: (day: string) => void;
  } = $props();

  /** The month shown: the anchor's, until the arrows move it */
  let month = $derived(anchor.slice(0, 7) + '-01');
  /** Always six weeks (the next month's first days fill in): what's below it never moves */
  const days = $derived.by(() => {
    const out = rangeDays(month, 'month', weekStartsOn());
    while (out.length < 42) out.push(addDays(out.at(-1)!, 1));
    return out;
  });
  const onToday = $derived(month.slice(0, 7) === today.slice(0, 7));
  const names = $derived(
    days
      .slice(0, 7)
      .map((d) => new Date(`${d}T12:00`).toLocaleDateString(intlLocale(), { weekday: 'narrow' })),
  );
  const marked = (d: string) => !!from && !!to && d >= from && d < to;
</script>

<div class="flex flex-col gap-1" data-testid="calendar-mini">
  <div class="flex items-center justify-between pl-1.5">
    <span class="text-sm font-semibold first-letter:uppercase">
      {new Date(`${month.slice(0, 7)}-15T12:00`).toLocaleDateString(intlLocale(), {
        month: 'long',
        year: 'numeric',
      })}
    </span>
    <span class="flex">
      <Button
        variant="ghost"
        size="icon-sm"
        class="text-muted-foreground hover:bg-accent hover:text-foreground"
        aria-label={m.calendar_previous()}
        onclick={() => (month = shiftAnchor(month, 'month', -1))}
        ><ChevronLeft class="size-4" /></Button
      >
      <!-- Back to today's month: a dot, as between a pager's arrows -->
      <Button
        variant="ghost"
        size="icon-sm"
        class="text-muted-foreground hover:bg-accent hover:text-foreground"
        aria-label={m.calendar_mini_today()}
        aria-disabled={onToday || undefined}
        data-testid="calendar-mini-today"
        onclick={() => (month = today.slice(0, 7) + '-01')}
        ><span class={cn('size-1.5 rounded-full bg-current', onToday && 'opacity-40')}
        ></span></Button
      >
      <Button
        variant="ghost"
        size="icon-sm"
        class="text-muted-foreground hover:bg-accent hover:text-foreground"
        aria-label={m.calendar_next()}
        onclick={() => (month = shiftAnchor(month, 'month', 1))}
        ><ChevronRight class="size-4" /></Button
      >
    </span>
  </div>
  <div class="grid grid-cols-7 text-center">
    {#each names as n, i (i)}
      <span class="text-subtle-foreground pb-0.5 text-micro">{n}</span>
    {/each}
    {#each days as d, i (d)}
      {@const on = marked(d)}
      <button
        type="button"
        class={cn(
          'hover:bg-accent text-xs tabular-nums',
          phone ? 'h-9 text-sm' : 'h-7',
          on ? 'bg-accent' : 'rounded-full',
          on && (d === from || i % 7 === 0) && 'rounded-l-control',
          on && (addDays(d, 1) === to || i % 7 === 6) && 'rounded-r-control',
          d.slice(0, 7) !== month.slice(0, 7) && 'text-subtle-foreground',
          d === today && (phone ? 'font-semibold' : 'font-bold text-today'),
        )}
        aria-current={d === today ? 'date' : undefined}
        data-day={d}
        onclick={() => onpick(d)}
        ><!-- Phones: today in a filled circle (vIohy5ee) -->{#if phone && d === today}<span
            class="bg-today mx-auto flex size-7 items-center justify-center rounded-full text-white"
            >{Number(d.slice(8))}</span
          >{:else}{Number(d.slice(8))}{/if}</button
      >
    {/each}
  </div>
</div>
