<script lang="ts">
  import type { Snippet } from 'svelte';
  import { setSubSheet } from './context.js';

  /** A submenu in a menu shown as a sheet: its trigger opens a sheet of its own over it. */
  let { children }: { children: Snippet } = $props();

  const sub = $state({ open: false, title: '' });
  setSubSheet(sub);
</script>

{@render children()}
