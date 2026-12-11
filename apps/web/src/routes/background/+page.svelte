<script lang="ts">
  // The Android app's background page (BackgroundRunner.kt): no UI, never shown.
  import { onMount } from 'svelte';
  import { startBackground } from '#lib/native/background.js';

  onMount(startBackground);
</script>
