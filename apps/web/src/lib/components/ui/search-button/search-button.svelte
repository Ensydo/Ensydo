<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * What the phone's search is made of: `row`, something found or gone to (`on`: Enter picks it;
   * `lit`: the finger is on it, where that's given), `recent`, a search made before, `filter`, one
   * that's set, `icon`, round at the field's end (`on` while it does something). The rows' and
   * chips' heights are `--fs-row` and `--fs-chip` (the lab tunes them)
   */
  let {
    look = 'row',
    on = false,
    lit,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & {
    look?: 'row' | 'recent' | 'filter' | 'icon';
    on?: boolean;
    lit?: boolean;
    children?: Snippet;
  } = $props();

  const LOOKS = {
    row: 'text-row flex h-[var(--fs-row,2.375rem)] w-full shrink-0 items-center gap-2.5 rounded-xl px-2.5 text-left',
    recent:
      'bg-fill-quiet text-meta flex h-[var(--fs-chip,2rem)] shrink-0 items-center gap-1.5 rounded-full ps-2.5 pe-3',
    filter:
      'bg-fill-quiet flex h-8 max-w-48 items-center gap-1.5 rounded-full ps-3 pe-2.5 text-sm',
    icon: 'text-muted-foreground grid size-8 shrink-0 place-items-center rounded-full',
  };
</script>

<button
  type="button"
  class={cn(
    LOOKS[look],
    on && (look === 'icon' ? 'bg-accent text-foreground' : 'bg-accent'),
    lit !== undefined && 'transition-colors duration-(--motion-fade)',
    lit && 'bg-primary text-primary-foreground',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
