<script lang="ts">
  // The desktop app's quick-add window (apps/desktop: openQuickAdd).
  import DesktopQuickAdd from '#lib/components/app/DesktopQuickAdd.svelte';
  import { isDesktop } from '#lib/native/platform.js';
  import { onMount } from 'svelte';

  // Elsewhere it has nothing to show: the app instead.
  onMount(() => {
    if (!isDesktop) location.replace('/');
    else document.getElementById('boot-shell')?.remove();
  });
</script>

{#if isDesktop}<DesktopQuickAdd />{/if}
