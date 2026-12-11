<script lang="ts">
  import { onDestroy } from 'svelte';
  import { SettingsBanner, SettingsGroup, SettingsRow } from './settings/index.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as api from '#lib/api.js';
  import { app } from '#lib/app.svelte.js';
  import { billing, formatPrice, openPayment, planDay, type Price } from '#lib/billing.svelte.js';
  import { intlLocale, m } from '#lib/i18n.js';
  import { reportError } from '#lib/report.js';
  import PlanPicker from './PlanPicker.svelte';
  import { syncStatus } from '#lib/trial-status.js';
  import { startTrialHere, syncFlow } from '#lib/sync-flow.svelte.js';
  import { ui } from '#lib/ui.svelte.js';
  import { trialOffer } from '#lib/sync-perks.js';
  import TrialDays from './TrialDays.svelte';
  import EncryptionLink from './EncryptionLink.svelte';
  import Check from '@lucide/svelte/icons/check';
  import {
    playHere,
    manage as manageStore,
    manageWhere,
    boughtText,
    type Bought,
  } from '#lib/store/index.svelte.js';

  /**
   * Settings › Account › Plan (servers with billing): what the plan is, and where plans may be
   * sold the way to pay or to manage it on the provider's page; in the Play build through Google
   * Play (`play-billing` flag, H4wPz55r).
   */
  const plan = $derived(app.me?.plan ?? null);
  /** The Play build's store (Google Play); null elsewhere or with the flag off */
  const play = $derived(playHere(() => app.me?.billingAccount));
  /** Where the running plan is managed (Play's page, the provider's, or only said) */
  const where = $derived(manageWhere(plan));
  /** The sync flow's trial (T0GEFYhj): its days and what follows, or the trial waiting */
  const trial = $derived(syncStatus(app.me, billing.offer?.trialDays ?? 0));
  /** When the server copy of a running trial would go, were it to end without a plan */
  const keptUntil = $derived(
    trial?.kind === 'trial' && billing.offer?.trialKeepDays
      ? new Date(Date.parse(trial.until) + billing.offer.trialKeepDays * 86_400_000).toISOString()
      : null,
  );
  const status = $derived.by(() => {
    if (!plan) return m.plan_none();
    // The sync flow's free trial (T0GEFYhj): "Free trial · until 1 Dec"
    // The Play build's (hTzfvT2F, mockup): "Free until 1 Dec"
    if (plan.trial && plan.syncs && plan.until && !billing.sells)
      return m.plan_free_until({ date: planDay(plan.until, intlLocale()) });
    if (plan.trial && plan.syncs && plan.until)
      return m.plan_trial_until({ date: planDay(plan.until, intlLocale()) });
    if (plan.plan === 'free')
      return plan.until && plan.syncs
        ? m.plan_free_until({ date: planDay(plan.until, intlLocale()) })
        : plan.syncs
          ? m.plan_free()
          : m.plan_paused();
    if (!plan.syncs) return m.plan_paused();
    if (plan.status === 'past_due') return m.plan_past_due();
    const kind = plan.plan === 'year' ? m.plan_year() : m.plan_month();
    if (!plan.until) return kind;
    const date = planDay(plan.until, intlLocale());
    return `${kind} · ${plan.ends ? m.plan_ends({ date }) : m.plan_renews({ date })}`;
  });
  /** The Play build's trial (hTzfvT2F): status only, the way to pay comes by email */
  const playTrial = $derived(!billing.sells && !!plan?.trial && plan.syncs);
  const desc = $derived(
    playTrial
      ? play
        ? m.plan_play_in_sync()
        : m.plan_trial_play()
      : where === 'google_play' && plan?.syncs
        ? plan.ends
          ? m.plan_ends_play()
          : m.plan_paid_play()
        : where === 'elsewhere' && play && plan?.syncs
          ? m.plan_paid_web()
          : !plan
            ? m.plan_none_desc()
            : plan.admin && plan.syncs
              ? m.plan_free_admin()
              : plan.given && plan.syncs
                ? m.plan_free_given()
                : !plan.syncs
                  ? m.plan_paused_desc()
                  : undefined,
  );
  /** Paying is offered when nothing else syncs this account (a free plan that runs needs none) */
  const offerPay = $derived(
    (billing.sells || !!play) &&
      trial?.kind !== 'offer' &&
      (!plan || !plan.syncs || (!!plan.trial && !!plan.until)),
  );

  let starting = $state(false);
  let startFailed = $state(false);
  async function startTrial() {
    starting = true;
    startFailed = false;
    try {
      const res = await startTrialHere('settings');
      await app.refreshMe();
      if (res.started) {
        // "Your free trial has started" shows over the app, not under the settings.
        ui.settings = false;
        syncFlow.done = { until: res.plan.until };
        void app.syncNow();
      }
    } catch (err) {
      reportError('start trial', err);
      startFailed = true;
    } finally {
      starting = false;
    }
  }
  /** Paid during the trial, the paid time starts at its end (the picker says so) */
  const startsOn = $derived(plan?.trial && plan.syncs ? plan.until : null);
  /** Monthly, bought in Play: a switch to yearly (Play credits what's left of the month) */
  const canSwitch = $derived(
    !!play && where === 'google_play' && plan?.plan === 'month' && !plan.ends && plan.syncs,
  );
  let playPrices = $state<Price[]>([]);
  $effect(() => {
    if (canSwitch && play)
      play.prices().then(
        (p) => (playPrices = p),
        () => {},
      );
  });
  const yearPrice = $derived(playPrices.find((p) => p.id === 'year') ?? null);

  $effect(() => void billing.load());
  // The plan as the server has it now: it may have changed on the payment page.
  $effect(() => void app.refreshMe());

  /** After the payment page opened: ask for the plan until it syncs (at most 10 minutes) */
  let waiting = $state(false);
  let timer: ReturnType<typeof setInterval> | undefined;
  function wait() {
    clearInterval(timer);
    waiting = true;
    const until = Date.now() + 10 * 60_000;
    timer = setInterval(async () => {
      if (document.hidden) return;
      const me = await app.refreshMe().catch(() => null);
      if (me?.plan?.syncs || Date.now() > until) {
        clearInterval(timer);
        waiting = false;
        if (me?.plan?.syncs) void app.syncNow();
      }
    }, 3000);
  }
  onDestroy(() => clearInterval(timer));

  /** Just bought in Play: said over the plan; `switchSaid`: what a switch to yearly came to */
  let justBought = $state(false);
  let switchSaid = $state<string | null>(null);
  async function bought(r: Bought) {
    justBought = false;
    if (r.kind === 'bought' || r.kind === 'paid-elsewhere') await app.refreshMe().catch(() => null);
    if (r.kind === 'bought') {
      justBought = true;
      void app.syncNow();
    }
  }
  let switching = $state(false);
  async function switchToYear() {
    if (!play || !plan) return;
    switching = true;
    switchSaid = null;
    try {
      const r = await play.buy('year', plan);
      switchSaid = boughtText(r);
      await bought(r);
    } catch (err) {
      reportError('play switch', err);
      switchSaid = m.plan_play_failed();
    } finally {
      switching = false;
    }
  }

  let manageFailed = $state(false);
  async function manage() {
    manageFailed = false;
    try {
      if (plan && where === 'google_play') return await manageStore(plan);
      await openPayment(api.billingPortal);
      wait();
    } catch (err) {
      reportError('billing portal', err);
      manageFailed = true;
    }
  }
</script>

<SettingsGroup testid="plan-status">
  <SettingsRow label={m.plan_name()} {desc}>
    <span
      class={[
        'text-muted-foreground text-end text-sm',
        status.length < 20 && 'shrink-0 text-nowrap',
      ]}
      data-testid="plan-state">{status}</span
    >
  </SettingsRow>
</SettingsGroup>

{#if justBought && plan?.syncs}
  <SettingsBanner
    icon={Check}
    tone="info"
    title={m.plan_play_bought()}
    class="text-foreground"
    testid="plan-bought">{m.plan_play_bought_desc()}</SettingsBanner
  >
{/if}

{#if trial?.kind === 'trial'}
  <SettingsGroup testid="plan-trial">
    <SettingsRow class="items-stretch">
      <div class="w-full">
        <TrialDays
          left={trial.left}
          since={trial.since}
          until={trial.until}
          progress={trial.progress}
        />
      </div>
    </SettingsRow>
    <SettingsRow label={m.plan_card()}>
      <span class="text-muted-foreground text-sm">{m.plan_card_none()}</span>
    </SettingsRow>
    <SettingsRow label={m.plan_e2e()}>
      <p class="text-muted-foreground text-sm">{m.plan_e2e_desc()} <EncryptionLink /></p>
    </SettingsRow>
  </SettingsGroup>
  <SettingsGroup title={m.plan_trial_after_title()}>
    <SettingsRow>
      <p class="text-muted-foreground text-sm" data-testid="plan-trial-after">
        {keptUntil
          ? m.plan_trial_after({ date: planDay(keptUntil, intlLocale()) })
          : m.plan_trial_after_short()}
      </p>
    </SettingsRow>
  </SettingsGroup>
{:else if trial?.kind === 'offer'}
  <SettingsGroup testid="plan-trial-offer">
    <SettingsRow class="items-stretch">
      <div class="flex w-full flex-col items-stretch gap-1.5">
        <Button onclick={startTrial} disabled={starting} data-testid="plan-trial-go"
          >{trialOffer().go}</Button
        >
        {#if trialOffer().note}<p class="text-muted-foreground text-center text-xs">
            {trialOffer().note}
          </p>{/if}
        {#if startFailed}<p class="text-destructive text-sm" role="alert">
            {m.trial_offer_failed()}
          </p>{/if}
      </div>
    </SettingsRow>
  </SettingsGroup>
{/if}

{#if offerPay}
  <SettingsGroup title={m.plan_choose()}>
    <SettingsRow class="items-stretch">
      <div class="w-full">
        <PlanPicker onopened={wait} {startsOn} {play} {plan} onbought={bought} />
        {#if waiting}<p class="text-muted-foreground mt-2 text-xs" data-testid="plan-waiting">
            {m.plan_waiting()}
          </p>{/if}
      </div>
    </SettingsRow>
  </SettingsGroup>
{:else if where === 'google_play'}
  <SettingsGroup testid="plan-play-manage">
    {#if canSwitch && yearPrice}
      <SettingsRow
        label={m.plan_switch_year()}
        desc={m.plan_switch_year_note({ price: formatPrice(yearPrice, intlLocale()) })}
      >
        <Button
          size="sm"
          class="shrink-0 pointer-coarse:px-3.5 pointer-coarse:text-sm"
          onclick={switchToYear}
          disabled={switching}
          data-testid="plan-switch-year">{m.plan_switch_go()}</Button
        >
      </SettingsRow>
    {/if}
    <SettingsRow
      label={plan?.ends ? m.plan_resubscribe_play() : m.plan_manage_play()}
      desc={plan?.ends ? m.plan_resubscribe_play_note() : m.plan_manage_play_note()}
    >
      <Button
        variant="outline"
        size="sm"
        class="shrink-0 pointer-coarse:px-3.5 pointer-coarse:text-sm"
        onclick={manage}
        data-testid="plan-manage">{m.plan_manage_go()} ↗</Button
      >
    </SettingsRow>
  </SettingsGroup>
  {#if switchSaid}<p class="text-muted-foreground px-4 text-sm" role="status">
      {switchSaid}
    </p>{/if}
{:else if where === 'web'}
  <SettingsGroup>
    <SettingsRow label={m.plan_manage()} desc={m.plan_manage_note()}>
      <Button
        variant="outline"
        size="sm"
        class="shrink-0"
        onclick={manage}
        aria-label={m.plan_manage()}
        data-testid="plan-manage">{m.plan_manage_go()} ↗</Button
      >
    </SettingsRow>
  </SettingsGroup>
  {#if manageFailed}<p class="text-destructive px-4 text-sm" role="alert">
      {m.plan_open_failed()}
    </p>{/if}
{/if}
