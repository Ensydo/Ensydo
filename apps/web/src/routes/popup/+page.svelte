<script lang="ts">
  // The browser extension's popup (apps/extension: popup.html opens this route).
  import ClipPopup from '#lib/components/app/ClipPopup.svelte';
  import { isExtension } from '#lib/native/platform.js';
  import { onMount } from 'svelte';

  // Elsewhere it has nothing to show: the app instead.
  onMount(() => {
    if (!isExtension) location.replace('/');
    else document.getElementById('boot-shell')?.remove();
  });
</script>

{#if isExtension}<ClipPopup />{/if}
