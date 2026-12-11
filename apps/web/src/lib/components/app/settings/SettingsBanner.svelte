<script lang="ts">
  import type { Component, Snippet } from 'svelte';
  import { cn } from '#lib/utils.js';

  /** A status in Settings (blocked, offline, a warning): a coloured banner, not a setting. */
  let {
    icon: Icon,
    title,
    tone = 'warning',
    testid,
    class: className,
    children,
  }: {
    icon?: Component<{ class?: string }>;
    title?: string;
    tone?: 'warning' | 'danger' | 'info';
    testid?: string;
    class?: string;
    children?: Snippet;
  } = $props();
</script>

<div
  role="note"
  class={cn(
    'flex w-full items-start gap-3 rounded-sheet p-3 text-sm',
    tone === 'warning' && 'bg-warning/10 text-warning',
    tone === 'danger' && 'bg-destructive-soft text-destructive',
    tone === 'info' && 'bg-fill-quiet text-muted-foreground',
    className,
  )}
  data-testid={testid}
>
  {#if Icon}<Icon class="mt-0.5 size-4 shrink-0" />{/if}
  <div class="flex min-w-0 flex-1 flex-col gap-0.5">
    {#if title}<span class="font-medium">{title}</span>{/if}
    {#if children}<span class={cn(title && 'text-xs leading-relaxed opacity-90')}
        >{@render children()}</span
      >{/if}
  </div>
</div>
