<script lang="ts">
  import type { Snippet } from 'svelte';

  /** A plain note at the top of a form (logged out, account deleted, the password was reset). */
  let { testid, children }: { testid?: string; children: Snippet } = $props();
</script>

<p class="bg-muted rounded-control p-3 text-sm" role="status" data-testid={testid}>
  {@render children()}
</p>
