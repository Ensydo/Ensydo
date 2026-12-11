<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { LANES, type FlowNode, type Item } from './flow.js';

  /**
   * The new user experience as one graph (X6hx668Y): what the guide, Get started, the Tour, the
   * week-1 offers and the tips do, in the order a user meets them. Static: plain HTML and inline
   * SVG arrows, nothing from the app but its tokens and two ui parts.
   */

  // Same key as OFFERS_NOW_KEY in lib/guide.svelte.ts (kept as text so the lab stays on its own).
  const OFFERS_NOW = 'ensydo:guide-offers-now';
  let offersNow = $state(false);
  onMount(() => {
    document.getElementById('boot-shell')?.remove();
    try {
      offersNow = sessionStorage.getItem(OFFERS_NOW) === '1';
    } catch {
      // Off.
    }
  });

  function setOffersNow(on: boolean) {
    offersNow = on;
    try {
      if (on) sessionStorage.setItem(OFFERS_NOW, '1');
      else sessionStorage.removeItem(OFFERS_NOW);
    } catch {
      // Not stored.
    }
  }
</script>

<svelte:head><title>New user guide</title></svelte:head>

{#snippet arrow(label?: string, vertical = false)}
  <div
    class={[
      'text-subtle-foreground flex shrink-0 items-center justify-center',
      vertical ? 'flex-col py-0.5' : 'flex-col py-0.5 md:px-0.5',
    ]}
    aria-hidden="true"
  >
    {#if label}
      <span class="text-micro text-muted-foreground max-w-40 px-2 text-center leading-tight"
        >{label}</span
      >
    {/if}
    <svg
      viewBox="0 0 24 24"
      class={['size-6 shrink-0', !vertical && 'md:-rotate-90']}
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M12 3v17M6 14l6 6 6-6" />
    </svg>
  </div>
{/snippet}

{#snippet card(node: FlowNode)}
  <div
    class={[
      'bg-card ring-outline rounded-surface flex min-w-0 flex-col gap-1 p-3 ring-1',
      node.side && 'border-border border border-dashed',
    ]}
  >
    <div class="flex items-start gap-2">
      {#if node.n}
        <span
          class="bg-muted text-muted-foreground text-micro mt-px flex size-5 shrink-0 items-center justify-center rounded-full font-medium"
          >{node.n}</span
        >
      {/if}
      <h3 class="text-sm leading-snug font-medium">{node.title}</h3>
    </div>
    <p class="text-meta text-muted-foreground leading-snug">{node.line}</p>
    {#if node.bubble}
      <p class="text-meta text-primary-text border-primary/40 border-s-2 ps-2 leading-snug">
        {node.bubble}
      </p>
    {/if}
    {#if node.chips}
      <div class="flex flex-wrap gap-1">
        {#each node.chips as chip (chip)}
          <span class="bg-muted text-micro text-muted-foreground rounded-full px-2 py-0.5"
            >{chip}</span
          >
        {/each}
      </div>
    {/if}
    {#if node.action}
      <p class="text-micro text-subtle-foreground leading-snug">
        <span class="section-label">{node.actionLabel ?? 'Button'}</span>
        {node.action}
      </p>
    {/if}
    {#if node.note}
      <p class="text-micro text-subtle-foreground leading-snug">{node.note}</p>
    {/if}
  </div>
{/snippet}

{#snippet item(it: Item)}
  {#if it.fork}
    <div class="flex min-w-0 flex-col gap-1">
      {#if it.forkLabel}
        <p class="section-label text-center">{it.forkLabel}</p>
      {/if}
      <div class="grid grid-cols-2 gap-2">
        {#each it.fork as n (n.title)}
          {@render card(n)}
        {/each}
      </div>
    </div>
  {:else if it.node}
    {@render card(it.node)}
  {/if}
{/snippet}

<div class="bg-background text-foreground h-dvh overflow-y-auto" data-testid="onboarding-lab">
  <main class="mx-auto flex max-w-6xl flex-col gap-4 px-3 py-5 sm:px-6 sm:py-8">
    <header class="flex flex-col gap-2">
      <h1 class="text-xl font-semibold">The new user experience</h1>
      <p class="text-muted-foreground max-w-3xl text-sm leading-relaxed">
        What a new person meets, in the order they meet it: a minute of guidance on the first task,
        the Get started checklist, quiet offers during the first week, and tips for good. Read it
        top to bottom; on a wide screen each lane runs left to right.
      </p>
    </header>

    <section class="bg-card ring-outline rounded-page flex flex-col gap-3 p-4 ring-1">
      <h2 class="section-label">Try it</h2>
      <div class="flex flex-wrap items-center gap-x-5 gap-y-3">
        <Button href={resolve('/[...path]', { path: '' })}>Open the app</Button>
        <div class="flex items-center gap-2">
          <Switch id="onboarding-offers-now" checked={offersNow} onCheckedChange={setOffersNow} />
          <Label for="onboarding-offers-now" class="text-sm"
            >Offers without waiting (this tab)</Label
          >
        </div>
      </div>
      <p class="text-meta text-muted-foreground leading-snug">
        To see minute 1 again: Settings › Help › The guide › Start again, or start a fresh profile.
      </p>
    </section>

    <p class="text-meta text-muted-foreground leading-snug">
      The bubble: accent colour, the screen dimmed around what it points at until the first touch
      (the user's pick, 2026-12-02).
    </p>

    {#each LANES as lane, li (lane.id)}
      {#if li > 0}
        <div class="flex justify-center">{@render arrow(lane.from, true)}</div>
      {/if}
      <section class="bg-muted/50 ring-outline rounded-page flex flex-col gap-3 p-3 ring-1 sm:p-4">
        <header class="flex flex-col gap-0.5">
          <p class="section-label">{lane.kicker}</p>
          <h2 class="text-base font-medium">{lane.title}</h2>
          {#if lane.intro}
            <p class="text-meta text-muted-foreground max-w-3xl leading-snug">{lane.intro}</p>
          {/if}
        </header>

        {#each lane.rows as row, ri (ri)}
          {#if ri > 0}
            <div class="flex justify-center">{@render arrow(row.from, true)}</div>
          {/if}
          {#if row.parallel}
            <div
              class={['grid gap-3', row.items.length === 4 ? 'md:grid-cols-4' : 'md:grid-cols-3']}
            >
              {#each row.items as it, i (i)}
                {@render item(it)}
              {/each}
            </div>
          {:else}
            <div class="flex flex-col md:flex-row md:items-stretch">
              {#each row.items as it, i (i)}
                {#if i > 0}
                  {@render arrow(it.label)}
                {/if}
                <div class="flex min-w-0 flex-col justify-center md:flex-1">
                  {@render item(it)}
                </div>
              {/each}
            </div>
          {/if}
        {/each}

        {#if lane.side}
          <div class="flex flex-col gap-1">
            <p class="section-label">{lane.side.label}</p>
            {@render card(lane.side.node)}
          </div>
        {/if}
        {#if lane.footnote}
          <p class="text-meta text-muted-foreground leading-snug">{lane.footnote}</p>
        {/if}
      </section>
    {/each}
  </main>
</div>
