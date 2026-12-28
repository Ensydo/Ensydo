<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A button in the page's title: `section`, the one you're at, opens the list's sections; `icon`,
   * the title's own icon (a tag's, in its colour)
   */
  let {
    look,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { look: 'section' | 'icon'; children?: Snippet } = $props();

  const LOOKS = {
    section:
      'focus-ring text-muted-foreground flex h-8 min-w-0 shrink items-center gap-0.5 px-1.5 text-base',
    icon: '-m-1 shrink-0 p-1',
  };
</script>

<button type="button" class={cn('hover:bg-accent rounded-md', LOOKS[look], className)} {...rest}>
  {@render children?.()}
</button>
