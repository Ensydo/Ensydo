<script lang="ts">
  import type { Snippet } from 'svelte';

  /** A heading over some of a sheet menu's rows, as a dropdown's label */
  let { children, class: _class }: { children?: Snippet; class?: unknown } = $props();
</script>

<div class="text-muted-foreground shrink-0 px-3 pt-2 pb-1 text-xs">{@render children?.()}</div>
