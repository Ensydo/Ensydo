<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import { billing } from '#lib/billing.svelte.js';
  import { m } from '#lib/i18n.js';
  import { reportError } from '#lib/report.js';
  import { funnel, offeredTrial, startTrialHere, syncFlow } from '#lib/sync-flow.svelte.js';
  import { syncPerks, trialOffer } from '#lib/sync-perks.js';
  import { ui } from '#lib/ui.svelte.js';
  import AuthButton from './auth/AuthButton.svelte';
  import AuthFrame from './auth/AuthFrame.svelte';
  import ErrorLine from './auth/ErrorLine.svelte';
  import QuietLink from './auth/QuietLink.svelte';
  import SyncPerks from './SyncPerks.svelte';
  import TrialPlans from './TrialPlans.svelte';
  import TrialChecks from './TrialChecks.svelte';

  /**
   * The free trial, offered to an account that has no plan and whose trial can still start
   * (T0GEFYhj, "Flow B"): signed up without the sync flow, made
   * before billing was on. Starting it is this screen's button and nothing else; "Your free trial
   * has started" says it did. Not now keeps this device only, and the banner offers it again later.
   */
  const from = syncFlow.offer ?? 'offer';
  if (app.me) offeredTrial(app.me.id, from);
  const offer = $derived(trialOffer());

  let busy = $state(false);
  let failed = $state<string | null>(null);
  async function go() {
    busy = true;
    failed = null;
    try {
      const res = await startTrialHere(from);
      await app.refreshMe();
      syncFlow.offer = null;
      if (res.started) {
        syncFlow.done = { until: res.plan.until };
        void app.syncNow();
      } else if (billing.sells && !res.plan?.syncs) {
        // No trial for this account after all (the day's cap…): the plan, where sold.
        ui.settingsSection = 'plan';
        ui.settings = true;
      }
    } catch (err) {
      reportError('start trial', err);
      failed = m.trial_offer_failed();
    } finally {
      busy = false;
    }
  }
  function notNow() {
    funnel('not-now', { entry: from });
    syncFlow.offer = null;
  }
</script>

<AuthFrame title={m.trial_offer_title()} sub={m.trial_offer_sub()} testid="trial-offer">
  <SyncPerks perks={syncPerks()} />
  <ErrorLine message={failed} />
  {#snippet actions()}
    <TrialChecks />
    <AuthButton onclick={go} disabled={busy} data-testid="trial-offer-go">{offer.go}</AuthButton>
    {#if offer.note}<p
        class="text-muted-foreground text-center text-xs text-balance"
        data-testid="trial-offer-note"
      >
        {offer.note}
      </p>{/if}
    <TrialPlans />
  {/snippet}
  {#snippet footer()}
    <QuietLink onclick={notNow} disabled={busy} testid="trial-offer-not-now"
      >{m.trial_offer_not_now()}</QuietLink
    >
  {/snippet}
</AuthFrame>
