<script lang="ts">
  import { intlLocale } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';

  /**
   * Phones' month (vIohy5ee): the month name's menu offers one short line of months to go to
   * instead of a small month that would repeat the screen under it. It scrolls sideways, the
   * month shown in the middle when it opens; the year stands between December and January.
   */
  let {
    month,
    today,
    onpick,
  }: {
    /** The month shown, as a date in it */
    month: string;
    today: string;
    onpick: (firstDay: string) => void;
  } = $props();

  const shift = (ym: string, by: number) => {
    const d = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + by, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };
  // Two years either way of the month shown
  const months = $derived(Array.from({ length: 49 }, (_, i) => shift(month.slice(0, 7), i - 24)));
  const label = (ym: string) =>
    new Date(`${ym}-15T12:00`).toLocaleDateString(intlLocale(), { month: 'short' });
</script>

<div
  class="-mx-1 flex [scrollbar-width:none] items-center gap-0.5 overflow-x-auto px-1 [&::-webkit-scrollbar]:hidden"
  data-testid="calendar-month-strip"
  {@attach (el) => {
    const on = el.querySelector<HTMLElement>('[aria-current=true]');
    if (on) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
  }}
>
  {#each months as ym (ym)}
    {#if ym.endsWith('-01')}
      <span class="text-subtle-foreground shrink-0 px-1 text-xs font-semibold tabular-nums"
        >{ym.slice(0, 4)}</span
      >
    {/if}
    <button
      type="button"
      class={cn(
        'h-7 min-w-10 shrink-0 rounded-full px-2 text-sm font-medium first-letter:uppercase',
        ym === month.slice(0, 7)
          ? 'bg-accent text-foreground'
          : ym === today.slice(0, 7)
            ? 'text-today'
            : 'text-muted-foreground',
      )}
      aria-current={ym === month.slice(0, 7)}
      aria-label={new Date(`${ym}-15T12:00`).toLocaleDateString(intlLocale(), {
        month: 'long',
        year: 'numeric',
      })}
      data-month={ym}
      onclick={() => onpick(ym === today.slice(0, 7) ? today : `${ym}-01`)}>{label(ym)}</button
    >
  {/each}
</div>
