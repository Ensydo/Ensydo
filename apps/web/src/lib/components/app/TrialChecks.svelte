<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import { billing } from '#lib/billing.svelte.js';
  import { m } from '#lib/i18n.js';

  /**
   * What the free trial asks of you, right above its button: nothing. All
   * features, no card, nothing to cancel (it just ends without a plan). Only where there's a trial.
   */
</script>

{#if (billing.offer?.trialDays ?? 0) > 0}
  <p
    class="text-foreground/85 flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs"
    data-testid="trial-checks"
  >
    {#each [m.trial_check_features(), m.trial_check_card(), m.trial_check_cancel()] as check (check)}
      <span class="inline-flex items-center gap-1"
        ><Check class="text-state size-3.5" />{check}</span
      >
    {/each}
  </p>
{/if}
