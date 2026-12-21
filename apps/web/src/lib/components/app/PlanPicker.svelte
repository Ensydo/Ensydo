<script lang="ts">
  import type { PlanInfo } from '@ensydo/kernel';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as api from '#lib/api.js';
  import { billing, formatPrice, openPayment, planDay, type Price } from '#lib/billing.svelte.js';
  import { boughtText, type Bought, type PlayStore } from '#lib/store/index.svelte.js';
  import { intlLocale, m } from '#lib/i18n.js';
  import PlanCards from './PlanCards.svelte';
  import { reportError } from '#lib/report.js';

  /**
   * The prices to choose from and the way to the payment page (Settings › Plan, and the move into
   * a new account). Only where plans may be sold (billing.sells), or in the Play build through
   * Google Play (`play`, H4wPz55r). After the page opens, `onopened` waits for the plan (the payment
   * page runs elsewhere); a Play purchase answers `onbought`.
   */
  let {
    onopened,
    startsOn = null,
    play = null,
    plan = null,
    onbought,
  }: {
    onopened?: () => void;
    /** Paid during the free trial: the paid time starts then (ISO), as the picker says */
    startsOn?: string | null;
    /** The Play build's store: Play's prices and purchase sheet instead of the web checkout */
    play?: PlayStore | null;
    /** The plan now (a running trial's end picks Play's offer) */
    plan?: PlanInfo | null;
    onbought?: (result: Bought) => void;
  } = $props();

  /** Play's prices, once Play gave them (the person's country and currency) */
  let playPrices = $state<Price[] | null>(null);
  /** Play couldn't say (no Google account in Play, Play services missing, offline) */
  let playDown = $state(false);
  $effect(() => {
    if (!play) return;
    play.prices().then(
      (p) => {
        playPrices = p;
        playDown = !p.length;
      },
      (err: unknown) => {
        reportError('play prices', err);
        playPrices = [];
        playDown = true;
      },
    );
  });
  /** What the last Play purchase came to, when there's something to say */
  let said = $state<string | null>(null);
  const prices = $derived(play ? (playPrices ?? []) : (billing.offer?.prices ?? []));
  let chosen = $state<Price['id'] | null>(null);
  // Yearly is picked by default.
  const price = $derived(
    prices.find((p) => p.id === chosen) ??
      prices.find((p) => p.id === 'year') ??
      prices.at(-1) ??
      null,
  );
  /** Play's sheet starts with free days (our trial's offer): until when (ISO) */
  let freeUntil = $state<string | null>(null);
  $effect(() => {
    const id = price?.id;
    if (!play || !id || !startsOn) return void (freeUntil = null);
    let current = true;
    play.freeUntil(id, plan).then(
      (until) => current && (freeUntil = until),
      () => current && (freeUntil = null),
    );
    return () => {
      current = false;
    };
  });
  let busy = $state(false);
  let failed = $state(false);

  async function pay() {
    if (!price) return;
    busy = true;
    failed = false;
    if (play) {
      said = null;
      let r: Bought;
      try {
        r = await play.buy(price.id, plan);
      } catch (err) {
        reportError('play purchase', err);
        r = { kind: 'failed', error: 'error' };
      }
      try {
        said = boughtText(r);
        onbought?.(r);
      } finally {
        busy = false;
      }
      return;
    }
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
    {#if play}
      <Button
        size="lg"
        class="px-4 pointer-coarse:text-base"
        onclick={pay}
        disabled={busy}
        data-testid="plan-play-buy">{m.plan_play_buy()}</Button
      >
      {#if freeUntil}<p class="text-muted-foreground text-xs" data-testid="plan-starts">
          {(price.id === 'year' ? m.plan_play_trial_year : m.plan_play_trial_month)({
            date: planDay(freeUntil, intlLocale()),
            price: formatPrice(price, intlLocale()),
          })}
        </p>{/if}
      <p class="text-muted-foreground text-xs">{m.plan_play_note()}</p>
      {#if said}<p class="text-muted-foreground text-sm" role="status" data-testid="plan-outcome">
          {said}
        </p>{/if}
    {:else}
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
    {/if}
  </div>
{:else if play && playDown}
  <p class="text-muted-foreground text-sm" role="status" data-testid="plan-play-down">
    {m.plan_play_unavailable()}
  </p>
{/if}
