<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import type { Component, Snippet } from 'svelte';

  /**
   * The last row of a list in a card that adds to it ("+ Add a passkey"), the whole row one target
   * in the accent colour, like a list's own add row (no lone outlined buttons).
   */
  let {
    icon: Icon = Plus,
    destructive = false,
    onclick,
    disabled = false,
    testid,
    children,
  }: {
    /** The row's icon: + by default */
    icon?: Component<{ class?: string }>;
    /** In the destructive colour (a calendar's "Remove calendar") */
    destructive?: boolean;
    onclick: () => void;
    disabled?: boolean;
    testid?: string;
    children: Snippet;
  } = $props();
</script>

<button
  type="button"
  class={[
    destructive ? 'text-destructive' : 'text-primary-text',
    'hover:bg-accent focus-ring-inset flex min-h-11 w-full items-center gap-3 px-4 py-2.5 text-start text-sm font-medium outline-none row-rule disabled:opacity-50',
  ]}
  {onclick}
  {disabled}
  data-testid={testid}
>
  <Icon class="size-4.5 shrink-0" />
  {@render children()}
</button>
