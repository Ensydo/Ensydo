<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';
  import { subSheet } from './context.js';

  let {
    children,
    class: className = '',
    arrow = true,
    ...rest
  }: Omit<HTMLButtonAttributes, 'class'> & {
    children?: Snippet;
    class?: unknown;
    /** The › at its end (off for a trigger shaped as a tile or a card) */
    arrow?: boolean;
  } = $props();
  const sub = subSheet();
  let el = $state<HTMLButtonElement | null>(null);
</script>

<button
  bind:this={el}
  type="button"
  role="menuitem"
  aria-haspopup="menu"
  aria-expanded={sub.open}
  {...rest}
  class={cn(
    "active:bg-accent [&_svg:not([data-list-icon],[class*='text-'])]:text-muted-foreground flex min-h-12 w-full shrink-0 items-center gap-3 rounded-control px-3 text-left text-row [&_svg]:shrink-0 [&_svg:not([class*=size-])]:size-5",
    className as string,
  )}
  onclick={() => {
    sub.title = el?.textContent?.trim() ?? '';
    sub.open = true;
  }}
>
  {@render children?.()}
  {#if arrow}<ChevronRight class="ms-auto" aria-hidden="true" />{/if}
</button>
