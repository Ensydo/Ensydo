<script lang="ts">
  import { onMount } from 'svelte';
  import type { PlanInfo } from '@ensydo/kernel';
  import { Button } from '#lib/components/ui/button/index.js';
  import { sandboxEvent, sandboxPlan } from '#lib/api.js';
  import { formatPrice, planDay, type Price } from '#lib/billing.svelte.js';
  import { intlLocale, m } from '#lib/i18n.js';

  /**
   * The placeholder payment provider (BILLING=sandbox, billing.ts on the server): its checkout
   * (`#ref=…&price=year`) and its portal (`#ref=…&portal=1`). The buttons send what a real
   * provider's webhook would; nothing is charged. A page of its own: it doesn't start the app.
   */
  const params = new URLSearchParams(location.hash.slice(1));
  const ref = params.get('ref') ?? '';
  const portal = params.has('portal');
  let prices = $state<Price[]>([]);
  let plan = $state<PlanInfo | null>(null);
  let bad = $state(false);
  let busy = $state(false);
  let done = $state(false);
  const price = $derived(prices.find((p) => p.id === params.get('price')) ?? null);

  async function load() {
    const res = ref ? await sandboxPlan(ref).catch(() => null) : null;
    if (!res) bad = true;
    else ({ plan, prices } = res);
  }
  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    void load();
  });

  async function send(kind: 'paid' | 'failed' | 'cancelled', id?: Price['id']) {
    busy = true;
    try {
      if (!(await sandboxEvent(ref, kind, id))) {
        bad = true;
        return;
      }
      if (!portal && kind === 'paid') {
        location.href = '/billing/return';
        return;
      }
      done = true;
      await load();
    } finally {
      busy = false;
    }
  }
  const label = (p: Price) =>
    p.id === 'year'
      ? m.plan_per_year({ price: formatPrice(p, intlLocale()) })
      : m.plan_per_month({ price: formatPrice(p, intlLocale()) });
</script>

<svelte:head><title>{m.sandbox_title()}</title></svelte:head>

<main
  class="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 px-5 py-10"
  data-testid="sandbox-page"
>
  <div class="flex flex-col gap-4 rounded-surface border-2 border-dashed border-warning/70 p-5">
    <span
      class="self-start rounded-pill bg-warning/10 text-warning px-2 py-0.5 text-micro font-medium"
      >{m.sandbox_title()}</span
    >
    {#if bad}
      <p class="text-sm" role="alert">{m.sandbox_bad_link()}</p>
    {:else if portal}
      <h1 class="text-lg font-semibold">{m.sandbox_portal_title()}</h1>
      <p class="text-muted-foreground text-sm" data-testid="sandbox-plan">
        {#if !plan}{m.plan_none()}{:else if !plan.syncs}{m.plan_paused()}{:else if plan.status === 'past_due'}{m.plan_past_due()}{:else}{plan.plan ===
          'year'
            ? m.plan_year()
            : m.plan_month()}{plan.until
            ? ` · ${(plan.ends ? m.plan_ends : m.plan_renews)({ date: planDay(plan.until, intlLocale()) })}`
            : ''}{/if}
      </p>
      <p class="text-muted-foreground text-sm">{m.sandbox_desc()}</p>
      <div class="flex flex-col gap-2">
        {#each prices as p (p.id)}
          <Button variant="outline" disabled={busy} onclick={() => send('paid', p.id)}
            >{m.sandbox_pay()}: {label(p)}</Button
          >
        {/each}
        <Button
          variant="outline"
          disabled={busy}
          onclick={() => send('failed')}
          data-testid="sandbox-fail">{m.sandbox_fail()}</Button
        >
        <Button
          variant="outline"
          disabled={busy}
          onclick={() => send('cancelled')}
          data-testid="sandbox-cancel">{m.sandbox_cancel_plan()}</Button
        >
      </div>
      {#if done}<p class="text-sm" role="status">{m.sandbox_done()}</p>{/if}
    {:else if price}
      <h1 class="text-lg font-semibold">
        {m.plan_name()}, {price.id === 'year' ? m.plan_year() : m.plan_month()}
      </h1>
      <p class="text-2xl font-semibold">{formatPrice(price, intlLocale())}</p>
      <p class="text-muted-foreground text-sm">{m.sandbox_desc()}</p>
      <Button disabled={busy} onclick={() => send('paid', price.id)} data-testid="sandbox-pay"
        >{m.sandbox_pay()}</Button
      >
      <Button variant="ghost" disabled={busy} onclick={() => history.back()}
        >{m.sandbox_back()}</Button
      >
    {/if}
  </div>
</main>
