<script lang="ts">
  import { TouchRow } from '#lib/components/ui/touch-row/index.js';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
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

<TouchRow
  bind:ref={el}
  size="menu"
  role="menuitem"
  aria-haspopup="menu"
  aria-expanded={sub.open}
  {...rest}
  class={className as string}
  onclick={() => {
    sub.title = el?.textContent?.trim() ?? '';
    sub.open = true;
  }}
>
  {@render children?.()}
  {#if arrow}<ChevronRight class="ms-auto" aria-hidden="true" />{/if}
</TouchRow>
