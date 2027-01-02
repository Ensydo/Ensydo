<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /** The add row at a list's end (AddRow): as wide and as high as a task's row, and lit as one */
  let {
    class: className,
    children,
    ...rest
  }: HTMLAttributes<HTMLDivElement> & { children?: Snippet } = $props();
</script>

<div
  class={cn(
    'text-muted-foreground hover:bg-accent/60 @container/line relative flex h-(--task-row-h) w-full items-center rounded-md pe-[3px] text-sm',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</div>
