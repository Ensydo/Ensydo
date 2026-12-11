<script lang="ts">
  import SkipForward from '@lucide/svelte/icons/skip-forward';
  import { cn } from '#lib/utils.js';

  /**
   * A skipped habit day's mark, faint on the day's faint grey: the skip icon, or on a day too
   * small for one (the year grid's) a diagonal line across it. The day is `relative`.
   */
  let { tiny = false, class: cls = '' }: { tiny?: boolean; class?: string } = $props();
</script>

{#if tiny}
  <span class={cn('skip-line pointer-events-none absolute inset-0 rounded-[inherit]', cls)}></span>
{:else}
  <SkipForward
    class={cn('text-subtle-foreground pointer-events-none absolute', cls)}
    strokeWidth={2.25}
    aria-hidden="true"
    data-testid="skip-mark"
  />
{/if}

<style>
  .skip-line {
    background: linear-gradient(
      to top right,
      transparent calc(50% - 0.75px),
      color-mix(in oklab, var(--color-muted-foreground) 60%, transparent) calc(50% - 0.75px)
        calc(50% + 0.75px),
      transparent calc(50% + 0.75px)
    );
  }
</style>
