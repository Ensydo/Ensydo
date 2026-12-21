<script lang="ts">
  import type { RoutineKind } from '@ensydo/kernel';
  import { colorText } from '#lib/colors.js';
  import { ROUTINE_KIND_LOOK } from '#lib/routine-kinds.js';
  import { cn } from '#lib/utils.js';

  /**
   * A routine's kind (Do, Avoid, Chore) at the start of the line under its name, in its colour
   * with its icon, then a dot: on the cards and in the details, so it's always said what it is.
   */
  let { kind, class: className }: { kind: RoutineKind; class?: string } = $props();
  const look = $derived(ROUTINE_KIND_LOOK[kind]);
</script>

<span
  class={cn('flex shrink-0 items-center gap-1 font-medium', colorText(look.color), className)}
  data-testid="routine-kind-mark"
  ><look.Icon class="size-3" />{look.label()}<span class="text-muted-foreground font-normal">·</span
  ></span
>
