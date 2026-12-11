<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import { MediaQuery } from 'svelte/reactivity';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import { billing } from '#lib/billing.svelte.js';
  import { m } from '#lib/i18n.js';
  import { funnel, openSyncFlow, syncFlow, syncOffered } from '#lib/sync-flow.svelte.js';
  import { trialOffer } from '#lib/sync-perks.js';
  import { cn } from '#lib/utils.js';
  import BottomSheet from './BottomSheet.svelte';
  import EncryptionLink from './EncryptionLink.svelte';

  /**
   * Sharing a list asked for in local mode (gFiOFrVt, mockup D): says it needs sync, then Start
   * syncing (the trial's button with the price under it) · Not now. A sheet on phones, a dialog
   * on desktops (as Send report).
   */
  const phone = new MediaQuery('(max-width: 639px)', false);
  /** What's asked for: kept while the sheet closes, so its text doesn't vanish mid-slide */
  let shown = $state.raw<NonNullable<typeof syncFlow.needed> | null>(null);
  $effect(() => {
    // Its price line: local mode asks the server only once a way into sync is opened.
    if (syncFlow.needed) void billing.load();
  });
  $effect(() => {
    if (syncFlow.needed) {
      shown = syncFlow.needed;
      funnel('shown', { entry: 'share' });
    }
  });

  const offer = $derived(trialOffer());
  const title = $derived(m.share_title({ name: shown?.name ?? '' }));

  const close = () => (syncFlow.needed = null);
  function go() {
    syncFlow.needed = null;
    openSyncFlow('share');
  }
</script>

{#snippet body()}
  <div
    class="flex min-h-0 flex-col gap-4 overflow-y-auto"
    data-testid="sync-needed"
    data-kind={shown?.kind}
  >
    <p class="text-muted-foreground text-sm">
      {m.sync_needed_share_desc()}
    </p>
    <!-- Why it costs money: a service on our servers, not a locked feature.
         Only where plans are sold: no subscription talk in the Play build or without billing. -->
    {#if syncOffered() && billing.sells}<p
        class="text-muted-foreground text-sm"
        data-testid="sync-needed-why"
      >
        {m.sync_needed_why()}
      </p>{/if}
    <ul class="text-row flex flex-col gap-2.5">
      {#each [m.sync_needed_share_free(), m.sync_needed_share_together()] as perk (perk)}
        <li class="flex items-start gap-2.5">
          <Check class="text-state mt-0.5 size-4 shrink-0" />{perk}
        </li>
      {/each}
      <li class="flex items-start gap-2.5">
        <Check class="text-state mt-0.5 size-4 shrink-0" /><span
          >{m.sync_needed_share_e2e()} <EncryptionLink /></span
        >
      </li>
    </ul>
    <div class="flex flex-col items-stretch gap-1">
      <Button class={cn(phone.current && 'text-row')} data-testid="sync-needed-go" onclick={go}
        >{m.sync_needed_share_go()}</Button
      >
      {#if offer.note}
        <p class="text-muted-foreground text-meta text-center text-balance">{offer.note}</p>
      {/if}
    </div>
    <div class="flex flex-wrap items-center justify-end gap-2">
      <Button variant="ghost" data-testid="sync-needed-not-now" onclick={close}
        >{m.sync_needed_not_now()}</Button
      >
    </div>
  </div>
{/snippet}

{#if phone.current}
  <BottomSheet
    bind:open={() => syncFlow.needed !== null, (o) => !o && close()}
    label={title}
    testid="sync-needed-sheet"
  >
    <div
      class="flex min-h-0 flex-col gap-3 px-5 pt-1 pb-[calc(env(safe-area-inset-bottom)+1.25rem)]"
    >
      <h2 class="text-base font-semibold">{title}</h2>
      {@render body()}
    </div>
  </BottomSheet>
{:else}
  <Dialog.Root open={syncFlow.needed !== null} onOpenChange={(o) => !o && close()}>
    <Dialog.Content class="max-h-[92dvh] sm:max-w-md" data-testid="sync-needed-sheet">
      <Dialog.Header>
        <Dialog.Title>{title}</Dialog.Title>
      </Dialog.Header>
      {@render body()}
    </Dialog.Content>
  </Dialog.Root>
{/if}
