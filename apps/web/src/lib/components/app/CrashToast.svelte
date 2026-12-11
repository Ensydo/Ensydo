<script lang="ts">
  import { askedReports, onBanner } from '#lib/asked-report.svelte.js';
  import { crash } from '#lib/crash.svelte.js';
  import { part } from '#lib/lazy.svelte.js';
  import { failed, feedback } from '#lib/feedback.svelte.js';

  /**
   * Where the card for unexpected errors goes (CrashCard): in the root layout, outside every
   * guarded part. The card's code loads when something first goes wrong (or with the other parts
   * once the app is idle), not with the start; it stays once loaded.
   */
  const card = part(() => import('./CrashCard.svelte'));
  const wanted = $derived(
    !!crash.toast || onBanner(askedReports.pending) || feedback.notices.some(failed),
  );
  $effect(() => {
    if (wanted) void card.load().catch(() => {});
  });
</script>

{#if card.current}
  <card.current />
{/if}
