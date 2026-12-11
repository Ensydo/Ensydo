<script lang="ts">
  import { onMount } from 'svelte';
  import Check from '@lucide/svelte/icons/check';
  import Maximize2 from '@lucide/svelte/icons/maximize-2';
  import Pencil from '@lucide/svelte/icons/pencil';
  import { drawDiagram, type Drawn } from '#lib/diagram-render.js';

  /**
   * One ```mermaid block in a task's description, as the lab shows it (Wg6OcCgl). `variant`:
   * a = diagram with a small Edit button (code + live preview while editing), b = Diagram · Code
   * tabs on the block, c = no control: the code shows while the caret is in the block (tap the
   * diagram), the diagram again once it leaves. `wide`: what a diagram wider than the card does
   * (scroll = natural size, scrolls sideways; fit = shrunk to the card, tap to see it full size).
   */
  let {
    source = $bindable(),
    variant,
    wide,
    theme,
    onexpand,
  }: {
    source: string;
    variant: 'a' | 'b' | 'c';
    wide: 'scroll' | 'fit';
    theme: string;
    onexpand: (drawn: Extract<Drawn, { svg: string }>) => void;
  } = $props();

  let host = $state<HTMLElement | null>(null);
  let editing = $state(false);
  let drawn = $state<Drawn | null>(null);
  let seen = $state(false);
  /** The height the last drawing took: kept while the next one draws, so nothing jumps. */
  let reserved = $state(0);
  let timer: ReturnType<typeof setTimeout> | undefined;

  onMount(() => {
    // Drawn only once it's (nearly) in view.
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          seen = true;
          io.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    if (host) io.observe(host);
    return () => io.disconnect();
  });

  $effect(() => {
    const text = source;
    void theme;
    if (!seen || !host) return;
    clearTimeout(timer);
    // While typing, the preview follows a moment later.
    timer = setTimeout(
      async () => {
        if (!host) return;
        const next = await drawDiagram(text, host);
        if (text === source) drawn = next;
      },
      drawn ? 250 : 0,
    );
  });

  const lines = $derived(source.split('\n').length);
  /** A first guess before anything was drawn: about a row per line of code. */
  const guess = $derived(Math.min(420, 60 + lines * 26));
  let height = $state(0);
  $effect(() => {
    if (height && drawn && 'svg' in drawn) reserved = height;
  });
</script>

{#snippet picture(compact: boolean)}
  <div
    class="relative"
    style:min-height="{drawn && 'svg' in drawn ? 0 : reserved || guess}px"
    bind:clientHeight={height}
  >
    {#if drawn && 'svg' in drawn}
      {@const d = drawn}
      {#if wide === 'fit'}
        <button
          type="button"
          class="diagram-fit block w-full cursor-zoom-in"
          aria-label="Show the diagram full size"
          onclick={() => onexpand(d)}
        >
          <!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitised in diagram-render.ts -->
          {@html d.svg}
        </button>
      {:else}
        <div class="diagram-scroll -mx-3 overflow-x-auto px-3 py-1" data-clips>
          <div class="diagram-natural" style:width="{d.width}px">
            <!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitised in diagram-render.ts -->
            {@html d.svg}
          </div>
        </div>
        {#if !compact}
          <button
            type="button"
            class="bg-background text-muted-foreground hover:text-foreground absolute right-0 bottom-0 grid size-7 place-items-center rounded-md border"
            aria-label="Full size"
            onclick={() => onexpand(d)}><Maximize2 class="size-3.5" /></button
          >
        {/if}
      {/if}
    {:else if drawn}
      <p class="text-muted-foreground py-2 text-xs">
        Can’t draw this diagram ({drawn.error}). Its code shows instead.
      </p>
      <pre class="text-xs whitespace-pre-wrap">{source}</pre>
    {:else}
      <div class="bg-muted/60 absolute inset-0 animate-pulse rounded-md"></div>
    {/if}
  </div>
{/snippet}

{#snippet code()}
  <textarea
    class={[
      'block w-full resize-none bg-transparent font-mono text-[13px] leading-5 outline-none',
      variant === 'a' && 'pr-20',
    ]}
    rows={lines}
    spellcheck="false"
    bind:value={source}
    onblur={() => variant === 'c' && (editing = false)}
    aria-label="Diagram code"></textarea>
{/snippet}

<div
  bind:this={host}
  class="diagram-block bg-muted/70 relative my-2 rounded-lg border border-transparent p-3"
  class:editing
  data-testid="diagram-block"
>
  {#if variant === 'b'}
    <div class="-mt-1 mb-2 flex items-center gap-2">
      <span class="text-muted-foreground text-[11px] font-medium tracking-wide uppercase"
        >Diagram</span
      >
      <div class="bg-background/70 ml-auto flex rounded-md border p-0.5 text-xs" role="tablist">
        {#each [false, true] as e (e)}
          <button
            type="button"
            role="tab"
            aria-selected={editing === e}
            class={[
              'rounded px-2 py-0.5',
              editing === e ? 'bg-muted text-foreground shadow-xs' : 'text-muted-foreground',
            ]}
            onclick={() => (editing = e)}>{e ? 'Code' : 'Diagram'}</button
          >
        {/each}
      </div>
    </div>
    {#if editing}{@render code()}{:else}{@render picture(false)}{/if}
  {:else if variant === 'a'}
    {#if editing}
      {@render code()}
      <div class="border-border/70 mt-2 border-t pt-2">{@render picture(true)}</div>
      <button
        type="button"
        class="bg-background text-foreground absolute top-2 right-2 flex h-7 items-center gap-1 rounded-md border px-2 text-xs shadow-xs"
        onclick={() => (editing = false)}><Check class="size-3.5" />Done</button
      >
    {:else}
      {@render picture(false)}
      <button
        type="button"
        class="edit-chip bg-background text-muted-foreground hover:text-foreground absolute top-2 right-2 flex h-7 items-center gap-1 rounded-md border px-2 text-xs"
        onclick={() => (editing = true)}><Pencil class="size-3.5" />Edit</button
      >
    {/if}
  {:else}
    <!-- c: the caret decides. -->
    {#if editing}
      {@render code()}
      <div class="border-border/70 mt-2 border-t pt-2">{@render picture(true)}</div>
    {:else}
      <!-- The lab's stand-in for the caret entering the block. -->
      <div role="presentation" class="cursor-text" onclick={() => (editing = true)}>
        {@render picture(false)}
      </div>
    {/if}
  {/if}
</div>

<style>
  .diagram-block.editing {
    border-color: var(--border);
  }
  .diagram-block :global(svg) {
    display: block;
    height: auto;
    margin-inline: auto;
  }
  .diagram-fit :global(svg) {
    max-width: 100% !important;
  }
  .diagram-natural :global(svg) {
    max-width: none !important;
    width: 100%;
  }
  /* Touch: the Edit chip is always there; a mouse sees it on hover. */
  :global(html[data-pointer='mouse']) .diagram-block:not(:hover) .edit-chip {
    opacity: 0;
  }
</style>
