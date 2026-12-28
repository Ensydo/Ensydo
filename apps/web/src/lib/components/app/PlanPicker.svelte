<script lang="ts">
  import { Button } from '#lib/components/ui/button/index.js';
  import * as api from '#lib/api.js';
  import { billing, openPayment, planDay, type Price } from '#lib/billing.svelte.js';
  import { intlLocale, m } from '#lib/i18n.js';
  import PlanCards from './PlanCards.svelte';
  import { reportError } from '#lib/report.js';

  /**
   * The prices to choose from and the way to the payment page (Settings › Plan, and the move into
   * a new account). Only where plans may be sold (billing.sells). After the page opens,
   * `onopened` waits for the plan (the payment page runs elsewhere).
   */
  let {
    onopened,
    startsOn = null,
  }: {
    onopened?: () => void;
    /** Paid during the free trial: the paid time starts then (ISO), as the picker says */
    startsOn?: string | null;
  } = $props();

  const prices = $derived(billing.offer?.prices ?? []);
  let chosen = $state<Price['id'] | null>(null);
  // Yearly is picked by default.
  const price = $derived(
    prices.find((p) => p.id === chosen) ??
      prices.find((p) => p.id === 'year') ??
      prices.at(-1) ??
      null,
  );
  let busy = $state(false);
  let failed = $state(false);

  async function pay() {
    if (!price) return;
    busy = true;
    failed = false;
    try {
      await openPayment(() => api.billingCheckout(price.id));
      onopened?.();
    } catch (err) {
      reportError('checkout', err);
      failed = true;
    } finally {
      busy = false;
    }
  }
</script>

{#if price}
  <div class="flex flex-col gap-3" data-testid="plan-picker">
    <PlanCards {prices} picked={price.id} onpick={(id) => (chosen = id)} />
    <Button onclick={pay} disabled={busy} data-testid="plan-continue">
      {m.plan_continue()} ↗
    </Button>
    {#if startsOn}<p class="text-muted-foreground text-xs" data-testid="plan-starts">
        {price.id === 'year'
          ? m.plan_starts_year({ date: planDay(startsOn, intlLocale()) })
          : m.plan_starts_month({ date: planDay(startsOn, intlLocale()) })}
      </p>{/if}
    <p class="text-muted-foreground text-xs">{m.plan_continue_note()}</p>
    {#if failed}<p class="text-destructive text-sm" role="alert">{m.plan_open_failed()}</p>{/if}
  </div>
{/if}
