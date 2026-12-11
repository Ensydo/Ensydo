<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import { Button } from '#lib/components/ui/button/index.js';
  import { m } from '#lib/i18n.js';

  /**
   * Where the payment provider's page would be on a test server (BILLING=skip, 1agJd0eg): the
   * server already gave the plan at checkout, nothing was paid. Continue goes on as the provider's
   * redirect would, to /billing/return. A page of its own: it doesn't start the app.
   */
  const price = new URLSearchParams(location.hash.slice(1)).get('price');

  onMount(() => document.getElementById('boot-shell')?.remove());
</script>

<svelte:head><title>{m.skipped_title()}</title></svelte:head>

<main
  class="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 px-5 py-10"
  data-testid="billing-skipped"
>
  <div class="flex flex-col gap-4 rounded-surface border-2 border-dashed border-warning/70 p-5">
    <span
      class="self-start rounded-pill bg-warning/10 text-warning px-2 py-0.5 text-micro font-medium"
      >{m.skipped_badge()}</span
    >
    <h1 class="text-lg font-semibold">{m.skipped_title()}</h1>
    {#if price === 'year' || price === 'month'}
      <p class="font-medium">
        {m.plan_name()}, {price === 'year' ? m.plan_year() : m.plan_month()}
      </p>
    {/if}
    <p class="text-muted-foreground text-sm">{m.skipped_desc()}</p>
    <Button href={resolve('/billing/return')} data-testid="billing-skipped-continue"
      >{m.skipped_continue()}</Button
    >
  </div>
</main>
