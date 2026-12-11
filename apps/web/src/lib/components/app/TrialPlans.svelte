<script lang="ts">
  import { billing } from '#lib/billing.svelte.js';
  import { m } from '#lib/i18n.js';
  import QuietLink from './auth/QuietLink.svelte';
  import PlanCards from './PlanCards.svelte';

  /**
   * See plans, under the trial's "from 3.33 € / month" (the sync flow's step 1, the trial's offer):
   * what each plan costs after the free days, in place. Nothing is chosen here: the plan comes near
   * the trial's end, in Settings › Plan. Never in the Play build (hTzfvT2F).
   */
  let open = $state(false);
  const prices = $derived(billing.offer?.prices ?? []);
</script>

{#if billing.sells && prices.length > 1}
  <QuietLink onclick={() => (open = !open)} testid="trial-see-plans" class="self-center"
    >{open ? m.trial_hide_plans() : m.trial_see_plans()}</QuietLink
  >
  {#if open}<div class="pt-3"><PlanCards {prices} /></div>{/if}
{/if}
