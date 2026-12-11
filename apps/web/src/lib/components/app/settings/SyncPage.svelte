<script lang="ts">
  import { billing } from '#lib/billing.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { m } from '#lib/i18n.js';
  import { ui } from '#lib/ui.svelte.js';
  import { openSyncFlow } from '#lib/sync-flow.svelte.js';
  import { syncPerks, trialOffer } from '#lib/sync-perks.js';
  import SyncPerks from '../SyncPerks.svelte';

  /**
   * Local mode's Start syncing. Its row opens the sync flow's step 1 at once (sections.ts `run`);
   * this page only shows when Settings open on it as the section seen last: the same words and
   * button as step 1, which they lead to.
   */
  $effect(() => {
    void billing.load();
  });

  const offer = $derived(billing.offer ? trialOffer() : { go: m.sync_start(), note: null });
</script>

<div class="mx-auto flex w-full max-w-md flex-col gap-6 pt-2 max-sm:px-4" data-testid="sync-offer">
  <SyncPerks perks={syncPerks()} />
  <div class="flex flex-col items-stretch gap-1.5">
    <Button
      class="text-row"
      onclick={() => {
        ui.settings = false;
        openSyncFlow('settings');
      }}
      data-testid="start-syncing">{offer.go}</Button
    >
    {#if offer.note}<p class="text-muted-foreground text-center text-xs text-balance">
        {offer.note}
      </p>{/if}
  </div>
</div>
