<script lang="ts">
  import HeartHandshake from '@lucide/svelte/icons/heart-handshake';
  import { Button } from '#lib/components/ui/button/index.js';
  import { app } from '#lib/app.svelte.js';
  import { billing } from '#lib/billing.svelte.js';
  import { m } from '#lib/i18n.js';
  import { ui } from '#lib/ui.svelte.js';

  /** Opens Settings (the phone's Browse card: once it has closed) */
  let { open = (run: () => void) => run() }: { open?: (run: () => void) => void } = $props();

  /** The icon's gradient (kit.css brand-label: the label's two colours, top left to bottom right) */
  const ink = $props.id();

  /**
   * Support Ensydo at the sidebar's very bottom (like Immich's): opens Settings › Support Ensydo,
   * on the same servers (support.ts: without billing, never in the Play build), and is hidden by
   * that page's switch (synced `supportPrompts`), which leaves the page in place.
   */
  const shown = $derived(
    !!billing.donate && billing.sells && !app.local && app.synced.supportPrompts.current,
  );
</script>

{#if shown}
  <Button
    variant="brand"
    size="row"
    data-testid="sidebar-support"
    aria-haspopup="dialog"
    onclick={() =>
      open(() => {
        ui.settingsSection = 'support';
        ui.settings = true;
      })}
  >
    <svg class="absolute size-0" aria-hidden="true">
      <linearGradient id={ink} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" style="stop-color: var(--brand-label-from)" />
        <stop offset="1" style="stop-color: var(--brand-label-to)" />
      </linearGradient>
    </svg>
    <HeartHandshake class="size-4" color="url(#{ink})" />
    <span class="truncate">{m.support_row()}</span>
  </Button>
{/if}
