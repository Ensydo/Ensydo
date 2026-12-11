<script lang="ts">
  import { Separator as Line } from '#lib/components/ui/separator/index.js';
  import { cn } from '#lib/utils.js';

  let { class: className = '' }: { class?: string } = $props();
</script>

<Line
  class={cn(
    'mx-3 my-1 data-horizontal:w-auto first:hidden last:hidden [[role=separator]+&]:hidden',
    className,
  )}
/>
