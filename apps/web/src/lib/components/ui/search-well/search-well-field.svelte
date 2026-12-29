<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /** The search well's field: an icon and a placeholder-like label, the whole well's room */
  let { class: className, children, ...rest }: HTMLButtonAttributes & { children?: Snippet } =
    $props();
</script>

<button
  type="button"
  class={cn(
    'text-muted-foreground hover:text-foreground focus-ring flex h-full min-w-0 flex-1 items-center gap-2 rounded-[7px] ps-1.25 pe-2 text-sm [&_svg]:size-4 [&_svg]:shrink-0',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
