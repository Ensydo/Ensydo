<script lang="ts">
  import { formatPrice, perMonth, yearSaves, type Price } from '#lib/billing.svelte.js';
  import { intlLocale, m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';

  /**
   * The plans side by side, a card each: its price large, what it comes to a
   * month, what a year saves. With `onpick` they're a choice (Settings › Plan); without, they only
   * show what follows the trial (the sync flow's step 1, See plans).
   */
  let {
    prices,
    picked = null,
    onpick,
  }: {
    prices: Price[];
    picked?: Price['id'] | null;
    onpick?: (id: Price['id']) => void;
  } = $props();

  const saves = $derived(yearSaves(prices));
</script>

{#snippet card(p: Price, on: boolean)}
  <span class="text-sm font-medium">{p.id === 'year' ? m.plan_year() : m.plan_month()}</span>
  <span class="flex items-baseline gap-1">
    <span class="text-2xl font-semibold tracking-tight tabular-nums"
      >{formatPrice(p, intlLocale())}</span
    >
    <span class="text-muted-foreground text-sm"
      >{p.id === 'year' ? m.plan_unit_year() : m.plan_unit_month()}</span
    >
  </span>
  <span class="text-muted-foreground text-xs">
    {p.id === 'year'
      ? m.plan_year_monthly({ price: formatPrice(perMonth(p), intlLocale()) })
      : m.plan_month_billed()}
  </span>
  {#if p.id === 'year' && saves}<span
      class={cn(
        'absolute -top-2.5 end-3 rounded-full px-2 py-0.5 text-xs font-semibold',
        on || !onpick ? 'bg-state text-state-foreground' : 'bg-muted text-foreground',
      )}
      data-testid="plan-year-saves">{m.plan_year_saves({ count: saves })}</span
    >{/if}
{/snippet}

{#if onpick}
  <div
    class="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-2.5"
    role="radiogroup"
    aria-label={m.plan_choose()}
  >
    {#each prices as p (p.id)}
      {@const on = p.id === picked}
      <button
        type="button"
        role="radio"
        aria-checked={on}
        class={cn(
          'focus-ring rounded-surface relative flex min-h-28 flex-col items-start gap-1 border p-3.5 text-start',
          on ? 'border-state ring-state bg-state/5 ring-1' : 'hover:bg-accent',
        )}
        onclick={() => onpick(p.id)}
        data-testid="plan-price-{p.id}"
      >
        {@render card(p, on)}
      </button>
    {/each}
  </div>
{:else}
  <ul class="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-2.5" data-testid="plan-cards">
    {#each prices as p (p.id)}
      <li class="rounded-surface relative flex min-h-28 flex-col items-start gap-1 border p-3.5">
        {@render card(p, false)}
      </li>
    {/each}
  </ul>
{/if}
