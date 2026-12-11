<script lang="ts">
  import { cn } from '#lib/utils.js';

  /**
   * How far a checklist is, as a small ring: it fills clockwise from the top (style H, TjCIRQjx),
   * in the text's colour, grey (`coloured` makes it blue, green when
   * done; for Get started). Sized by its class (`size-*`).
   */
  let {
    done,
    total,
    coloured = false,
    class: className,
  }: { done: number; total: number; coloured?: boolean; class?: string } = $props();

  const R = 7;
  const LENGTH = 2 * Math.PI * R;
  const all = $derived(total > 0 && done >= total);
</script>

<svg
  viewBox="0 0 18 18"
  class={cn('shrink-0 -rotate-90', className)}
  aria-hidden="true"
  data-testid="progress-ring"
  data-all={all || undefined}
>
  <circle cx="9" cy="9" r={R} fill="none" stroke-width="2.4" class="stroke-muted-foreground/25" />
  <circle
    cx="9"
    cy="9"
    r={R}
    fill="none"
    stroke-width="2.4"
    stroke-linecap="round"
    stroke-dasharray={LENGTH}
    stroke-dashoffset={LENGTH * (1 - (total ? Math.min(done, total) / total : 0))}
    class={cn(
      'transition-[stroke-dashoffset,stroke] duration-(--motion-move) ease-out',
      // Grey like the details around it, done or not
      !coloured ? 'stroke-current' : all ? 'stroke-success' : 'stroke-primary',
      // Nothing ticked yet: no dot of a round cap at the top.
      !done && 'opacity-0',
    )}
  />
</svg>
