<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { chipLook, type ChipLook } from '#lib/chip.js';
  import { cn } from '#lib/utils.js';

  /**
   * A chip to press: a filter, a choice in a row, something set on a task. What each `look` is
   * for: lib/chip.ts. `touch`: the bigger one on phones. `on` is the look only; the call site
   * says what it means (`aria-pressed`)
   */
  let {
    look = 'plain',
    touch = false,
    on = false,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & {
    look?: ChipLook;
    touch?: boolean;
    on?: boolean;
    children?: Snippet;
  } = $props();
</script>

<button type="button" class={cn(chipLook(look, touch, on), className)} {...rest}>
  {@render children?.()}
</button>
