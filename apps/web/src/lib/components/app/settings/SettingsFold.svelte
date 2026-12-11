<script lang="ts">
  import type { Snippet } from 'svelte';
  import { cn } from '#lib/utils.js';

  /**
   * A SettingsRow whose action opens in place (nLGOWYoo, Settings › Sign-in): closed, the label,
   * what it is now and the action on the right; open, the same label above the form, in the same
   * row, so a change never sits alone in a card of its own.
   */
  let {
    label,
    desc,
    open = false,
    testid,
    details,
    action,
    children,
  }: {
    label: string;
    desc?: string;
    open?: boolean;
    testid?: string;
    /** Under the description, closed or open (a status line, a quiet link) */
    details?: Snippet;
    /** Right of the label while closed */
    action?: Snippet;
    /** The form, while open */
    children?: Snippet;
  } = $props();
</script>

<div
  class={cn(
    'flex min-h-11 gap-x-4 gap-y-3 px-4 py-2.5 row-rule',
    open ? 'flex-col py-3' : 'flex-wrap items-center justify-between',
  )}
  data-testid={testid}
  data-open={open || undefined}
>
  <div class="flex min-w-0 flex-1 flex-col gap-0.5 text-sm leading-snug">
    <span class="font-medium">{label}</span>
    {#if desc}<span class="text-muted-foreground text-meta break-words">{desc}</span>{/if}
    {@render details?.()}
  </div>
  {#if open}
    {@render children?.()}
  {:else if action}
    <div class="flex shrink-0 items-center gap-2">{@render action()}</div>
  {/if}
</div>
