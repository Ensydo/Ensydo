<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /** An icon button at the search well's end, raised like a switcher segment while pressed */
  let { class: className, children, ...rest }: HTMLButtonAttributes & { children?: Snippet } =
    $props();
</script>

<button
  type="button"
  class={cn(
    'text-muted-foreground hover:text-foreground hover:bg-segment-on aria-pressed:bg-segment-on focus-ring flex size-[34px] shrink-0 items-center justify-center rounded-[7px] [&_svg]:size-4',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
