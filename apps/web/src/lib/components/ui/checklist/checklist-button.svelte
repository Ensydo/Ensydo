<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A checklist's buttons: `remove` at a line's end while it's written in or under the pointer
   * (`group/check`), `grip` to drag it with a mouse, `fold` over the completed ones, its chevron in
   * the column of the boxes
   */
  let {
    look,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { look: 'remove' | 'grip' | 'fold'; children?: Snippet } = $props();

  const LOOKS = {
    remove:
      'text-destructive hover:bg-destructive-soft hidden size-control-sm shrink-0 place-items-center rounded-md group-focus-within/check:grid group-hover/check:grid',
    grip: 'text-muted-foreground hover:text-foreground grid size-7 shrink-0 cursor-grab touch-none place-items-center rounded-md opacity-0 peer-focus/field:hidden group-hover/check:opacity-100 focus-visible:opacity-100 active:cursor-grabbing pointer-coarse:hidden',
    fold: 'text-subtle-foreground hover:text-foreground flex h-control items-center gap-[0.625rem] rounded-md pe-2 text-xs font-medium pointer-coarse:text-meta',
  };
</script>

<button type="button" class={cn('focus-ring', LOOKS[look], className)} {...rest}>
  {@render children?.()}
</button>
