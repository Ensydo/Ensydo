<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import { cn } from '#lib/utils.js';
  import type { Icon as IconType } from '#lib/list-sheet.svelte.js';
  import type { Snippet } from 'svelte';

  /**
   * The ⋯ sheet's row (next bar), as the bar cards' rows (MobileNavMenu's
   * navItem): icon, name, and the current value on the right in the muted colour; `trail` says
   * what a tap does (push a page, unfold below, or nothing more).
   */
  let {
    icon: Icon,
    label,
    value = '',
    trail = 'none',
    open = false,
    danger = false,
    testid,
    onclick,
    end,
  }: {
    icon?: IconType;
    label: string;
    value?: string;
    trail?: 'push' | 'unfold' | 'none';
    open?: boolean;
    danger?: boolean;
    testid?: string;
    onclick?: () => void;
    end?: Snippet;
  } = $props();
</script>

<button
  type="button"
  class={cn(
    'flex h-11 w-full shrink-0 items-center gap-2.5 rounded-control px-2.5 text-left text-row font-medium transition-colors duration-(--motion-fade) active:bg-accent',
    open && 'bg-accent',
    danger && 'text-destructive',
  )}
  aria-expanded={trail === 'unfold' ? open : undefined}
  data-testid={testid}
  {onclick}
>
  {#if Icon}<Icon class={cn('size-5 shrink-0', !danger && 'text-foreground')} />{/if}
  <span class="min-w-0 flex-1 truncate">{label}</span>
  {#if value}
    <span
      class="text-muted-foreground max-w-[55%] shrink-0 truncate text-row font-normal"
      data-value>{value}</span
    >
  {/if}
  {@render end?.()}
  {#if trail === 'push'}
    <ChevronRight class="text-muted-foreground size-4 shrink-0" />
  {:else if trail === 'unfold'}
    <ChevronDown
      class={cn(
        'text-muted-foreground size-4 shrink-0 transition-transform duration-(--motion-fade)',
        open && 'rotate-180',
      )}
    />
  {/if}
</button>
