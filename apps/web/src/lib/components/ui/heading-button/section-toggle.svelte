<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { ClassValue, HTMLButtonAttributes } from 'svelte/elements';

  /**
   * A section's heading in a list, which opens and folds it. `tone`: the heading's colour (a
   * class); `warn`: red (Overdue); `ghost`: a small quiet one, for a part that isn't a section
   */
  let {
    ghost = false,
    warn = false,
    tone = '',
    class: className,
    children,
    ...rest
  }: Omit<HTMLButtonAttributes, 'class'> & {
    ghost?: boolean;
    warn?: boolean;
    tone?: string;
    class?: ClassValue;
    children?: Snippet;
  } = $props();
</script>

<button
  type="button"
  class={[
    'relative flex min-w-0 flex-1 items-baseline gap-1.5 text-left',
    ghost
      ? 'text-muted-foreground in-data-over:text-foreground text-sm font-medium'
      : 'text-base font-semibold',
    // A coloured heading keeps its colour on hover (it turned black, which looked off).
    ghost ? '' : tone ? `${tone} hover:opacity-80` : 'hover:text-foreground',
    warn && 'text-destructive hover:text-destructive',
    className,
  ]}
  {...rest}
>
  {@render children?.()}
</button>
