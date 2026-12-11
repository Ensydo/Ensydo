<script lang="ts">
  import type { Snippet } from 'svelte';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';

  /** An explanation on request ("Why do I need a passphrase?"): folded until asked. */
  let { label, testid, children }: { label: string; testid?: string; children: Snippet } = $props();
</script>

<details class="group text-sm" data-testid={testid}>
  <summary
    class="text-muted-foreground hover:text-foreground focus-ring flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-sm min-h-control [&::-webkit-details-marker]:hidden"
  >
    <ChevronRight class="size-4 shrink-0 transition-transform group-open:rotate-90" />{label}
  </summary>
  <div class="bg-muted rounded-control mt-2 flex flex-col gap-2 p-3.5">{@render children()}</div>
</details>
