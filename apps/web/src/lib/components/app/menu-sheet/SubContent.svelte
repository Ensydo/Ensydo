<script lang="ts">
  import type { Snippet } from 'svelte';
  import MenuSheet from './MenuSheet.svelte';
  import { subSheet } from './context.js';

  /** (`class` is a dropdown's: a sheet has its own size) */
  let { children, class: _class }: { children: Snippet; class?: unknown } = $props();
  const sub = subSheet();
</script>

<MenuSheet bind:open={sub.open} title={sub.title}>
  {@render children()}
</MenuSheet>
