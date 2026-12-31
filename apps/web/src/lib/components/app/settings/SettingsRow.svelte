<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Label } from '#lib/components/ui/label/index.js';
  import { cn } from '#lib/utils.js';

  /**
   * One row of a SettingsGroup: the label (and a line saying what it does) on the left, its
   * control on the right, every row at least the same height. Without a label, the row holds
   * whatever it's given (a list item, a form, a button), padded like the others.
   */
  let {
    label,
    desc,
    for: forId,
    testid,
    el = 'div',
    stacks = false,
    class: className,
    children,
  }: {
    label?: string;
    desc?: string;
    /** The control's id */
    for?: string;
    testid?: string;
    /** `li` when the group holds a list (`<ul class="contents">`) */
    el?: 'div' | 'li';
    /** On a phone the control goes under the label, as wide as the row */
    stacks?: boolean;
    class?: string;
    children?: Snippet;
  } = $props();
</script>

{#if label}
  <svelte:element
    this={el}
    class={cn(
      'relative flex min-h-11 items-center justify-between gap-4 px-4 py-2.5 row-rule',
      // A row whose control covers it (SettingsSelect): the row lights up as one target.
      'has-[>[data-row-target]:hover]:bg-accent/50 has-[>[data-row-target][data-state=open]]:bg-accent/50',
      // Its value goes under the label when the label wouldn't keep 10 of its letters' widths
      // beside it (big fonts, long values: sxMMh4jY), instead of being cut off.
      'has-[>[data-row-target]]:flex-wrap has-[>[data-row-target]]:gap-y-0',
      stacks && 'max-sm:flex-col max-sm:items-stretch max-sm:gap-3',
      className,
    )}
    data-testid={testid}
  >
    <!-- Stacked, its 10em would be a height: an empty gap above the control. -->
    <Label
      for={forId}
      class={cn(
        'min-w-0 flex-[1_1_10em] flex-col items-start gap-0.5 leading-snug',
        stacks && 'max-sm:flex-none',
      )}
    >
      {label}
      {#if desc}<span class="text-muted-foreground text-meta font-normal">{desc}</span>{/if}
    </Label>
    {@render children?.()}
  </svelte:element>
{:else}
  <svelte:element
    this={el}
    class={cn('flex flex-col gap-3 px-4 py-3 row-rule', className)}
    data-testid={testid}
  >
    {@render children?.()}
  </svelte:element>
{/if}
