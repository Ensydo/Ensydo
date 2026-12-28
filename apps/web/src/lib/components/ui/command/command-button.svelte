<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A button in the search's field or at its foot: `remove`, a filter chip's ×; `field`, an icon at
   * the field's end, tinted while pressed; `key`, a key and what it does
   */
  let {
    look,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { look: 'remove' | 'field' | 'key'; children?: Snippet } = $props();

  const LOOKS = {
    remove: 'text-muted-foreground hover:text-foreground flex h-full items-center px-1',
    field:
      'text-muted-foreground hover:bg-accent hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground flex size-7 items-center justify-center rounded-md',
    key: 'hover:text-foreground flex items-center gap-1.5',
  };
</script>

<button type="button" class={cn(LOOKS[look], className)} {...rest}>
  {@render children?.()}
</button>
