<script lang="ts">
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import { Button } from '#lib/components/ui/button/index.js';
  import { m } from '#lib/i18n.js';
  import { funnel, openSyncFlow, syncOffered } from '#lib/sync-flow.svelte.js';
  import { billing } from '#lib/billing.svelte.js';
  import { ui } from '#lib/ui.svelte.js';

  /**
   * Calendars and Agents in local mode: why they need sync, and the way to Start syncing, which
   * says what sync gives (in one place).
   */
  let { kind }: { kind: 'calendars' | 'agents' } = $props();

  $effect(() => {
    funnel('shown', { entry: kind });
    // Whether sync is sold here (its line below): asked once this page is opened.
    void billing.load();
  });
</script>

<div
  class="flex flex-col items-start gap-4 max-sm:px-4"
  data-testid="sync-needed-panel"
  data-kind={kind}
>
  <p class="text-muted-foreground text-sm">
    {kind === 'calendars' ? m.sync_needed_calendars_why() : m.sync_needed_agents_why()}
  </p>
  <!-- Why it costs money; only where plans are sold. -->
  {#if syncOffered() && billing.sells}<p
      class="text-muted-foreground text-sm"
      data-testid="sync-needed-why"
    >
      {m.sync_needed_why()}
    </p>{/if}
  <Button
    variant="outline"
    data-testid="sync-needed-go"
    onclick={() => {
      // Step 1 over the app, counted as from here (not from Settings' own Start syncing).
      ui.settings = false;
      openSyncFlow(kind);
    }}><RefreshCw />{m.sync_start()}</Button
  >
</div>
