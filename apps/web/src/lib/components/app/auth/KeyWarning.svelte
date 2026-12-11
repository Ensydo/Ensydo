<script lang="ts">
  import type { Snippet } from 'svelte';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';

  /** A warning that can cost data (the recovery key): amber, with a title. */
  let { title, testid, children }: { title: string; testid?: string; children: Snippet } = $props();
</script>

<div
  class="bg-warning/10 ring-warning/30 rounded-surface flex gap-3 p-3.5 text-sm ring-1"
  role="note"
  data-testid={testid}
>
  <TriangleAlert class="text-warning mt-0.5 size-4 shrink-0" />
  <div class="flex flex-col gap-1">
    <p class="text-warning font-semibold">{title}</p>
    <div class="flex flex-col gap-1">{@render children()}</div>
  </div>
</div>
