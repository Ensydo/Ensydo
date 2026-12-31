<script lang="ts">
  import { cn } from '#lib/utils.js';

  /** Where a flow of steps is: a dot per step, this one filled, and it in words (`label`). */
  let {
    step,
    of,
    label,
    class: className,
  }: { step: number; of: number; label: string; class?: string } = $props();
</script>

<div data-slot="steps" class={cn('flex items-center gap-3', className)}>
  <span class="flex gap-1.5" aria-hidden="true">
    {#each { length: of }, i (i)}
      <span class={['size-2 rounded-full', i + 1 === step ? 'bg-state' : 'bg-muted-foreground/40']}
      ></span>
    {/each}
  </span>
  <!-- (Said when it changes: the step's own title or field gets the focus.) -->
  <span class="text-muted-foreground text-meta" aria-live="polite">{label}</span>
</div>
