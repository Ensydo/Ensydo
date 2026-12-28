<script lang="ts">
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn, type WithElementRef } from '#lib/utils.js';

  /**
   * The shade under something that floats over the page and closes with a tap beside it. Its layer
   * and how it comes and goes are the call site's (dialogs and sheets have their own);
   * not `shown`, it's see-through and lets taps by
   */
  let {
    ref = $bindable(),
    shown = true,
    class: className,
    ...rest
  }: WithElementRef<HTMLButtonAttributes, HTMLButtonElement> & { shown?: boolean } = $props();
</script>

<button bind:this={ref} type="button" class={cn('bg-scrim/60 fixed inset-0', !shown && 'pointer-events-none opacity-0', className)} {...rest}
></button>
