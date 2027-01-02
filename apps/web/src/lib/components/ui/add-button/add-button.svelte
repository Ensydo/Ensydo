<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * The buttons on an AddLine: `line`, what a click anywhere on it adds (its + in the rows' checkbox
   * column, its words on their titles' line); `extra`, one more thing to add at
   * the line's end (its mark lights up with `group/add`; its word, in a span, goes on a narrow line)
   */
  let {
    look,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { look: 'line' | 'extra'; children?: Snippet } = $props();

  const LOOKS = {
    line: 'hover:text-foreground flex h-full min-w-0 flex-1 items-center gap-2.5 ps-2 pe-2 text-start after:absolute after:inset-0 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-primary-text',
    extra:
      'group/add hover:text-foreground hover:bg-fill-quiet relative my-[3px] flex shrink-0 items-center gap-1.5 self-stretch px-2.5 [&>span]:@max-sm/line:hidden',
  };
</script>

<button type="button" class={cn('focus-ring rounded-md', LOOKS[look], className)} {...rest}>
  {@render children?.()}
</button>
