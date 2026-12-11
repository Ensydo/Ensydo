<script lang="ts">
  import { chipClass } from '#lib/colors.js';
  import type { RoutineLabelOf } from '#lib/routine-groups.js';
  import { cn } from '#lib/utils.js';
  import ListIcon from './ListIcon.svelte';

  /**
   * A routine's small label on the Routines page (2026-12-04): grouped by category the real list
   * it's in (its icon, in its colour), grouped by list its category. A chip, as the Notes view's
   * list (TaskRow): no line around it.
   */
  let { label, class: className }: { label: RoutineLabelOf; class?: string } = $props();
</script>

<span
  class={cn(
    'text-micro flex max-w-32 min-w-0 shrink-0 items-center gap-1 rounded-full px-1.5',
    chipClass(label.list?.color),
    className,
  )}
  data-testid="habit-card-label"
>
  {#if label.list}<ListIcon list={label.list} class="text-micro size-3" />{/if}
  <span class="truncate">{label.name}</span>
</span>
