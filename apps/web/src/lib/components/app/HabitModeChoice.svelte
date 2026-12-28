<script lang="ts">
  import Merge from '@lucide/svelte/icons/merge';
  import Split from '@lucide/svelte/icons/split';
  import type { HabitMode } from '@ensydo/kernel';
  import { ChoiceCard } from '#lib/components/ui/choice-card/index.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';

  /**
   * Whose check-ins count in a shared list: Together (one track) or Each of us, each with its icon
   * (ways coming together, or parting). The one picked has an outline of the state ink and its
   * faint tint, as Settings › Plan's cards (PlanCards; 2026-12-04, imoymxh4); no
   * edges otherwise (the routine editor and Share).
   */
  let {
    mode,
    onchange,
    class: className,
  }: { mode: HabitMode; onchange: (mode: HabitMode) => void; class?: string } = $props();

  const CHOICES = [
    ['together', m.habit_mode_together(), m.habit_mode_together_desc(), Merge],
    ['each', m.habit_mode_each(), m.habit_mode_each_desc(), Split],
  ] as const;
</script>

<div
  class={cn('grid grid-cols-2 gap-2', className)}
  role="radiogroup"
  aria-label={m.habit_who_counts()}
>
  {#each CHOICES as [id, label, desc, Icon] (id)}
    <ChoiceCard
      look="mode"
      on={mode === id}
      role="radio"
      aria-checked={mode === id}
      aria-describedby="habit-mode-{id}-desc"
      data-testid="habit-mode-{id}"
      onclick={() => onchange(id)}
    >
      <span class="flex items-center gap-1.5 text-sm font-medium"
        ><Icon class="size-4 shrink-0" />{label}</span
      >
      <span id="habit-mode-{id}-desc" class="text-muted-foreground block text-xs leading-snug"
        >{desc}</span
      >
    </ChoiceCard>
  {/each}
</div>
