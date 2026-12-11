<script lang="ts">
  import type { Snippet } from 'svelte';

  /** Phones have no keys for it: its children (the key) aren't shown. */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  let { children }: { children?: Snippet } = $props();
</script>
