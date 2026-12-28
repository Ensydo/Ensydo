<script lang="ts">
  // The browser extension's background page (apps/extension/src/sw.ts): no UI, never shown.
  import { onMount } from 'svelte';
  import { startBackground } from '#lib/native/background.js';

  onMount(startBackground);
</script>
