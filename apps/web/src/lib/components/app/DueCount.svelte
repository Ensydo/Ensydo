<script lang="ts">
  import type { Due } from '#lib/nav.svelte.js';

  /** A view's or list's numbers in the sidebar and the phone's Tools: missed (red), Today (grey). */
  let { count }: { count: Due } = $props();
</script>

{#if count.late}<span
    class="text-destructive font-semibold tabular-nums"
    data-testid="count-overdue">{count.late}</span
  >{/if}
{#if count.today}<span class="tabular-nums" data-testid="count-today">{count.today}</span>{/if}
