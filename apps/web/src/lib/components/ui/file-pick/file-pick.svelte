<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';
  import type { WithElementRef } from '#lib/utils.js';

  /**
   * The browser's file picker without its own look: never seen, a button of ours opens it
   * (`ref.click()`)
   */
  let {
    // No fallback: with one, Svelte refuses a caller's ref that starts undefined
    ref = $bindable(),
    ...rest
  }: WithElementRef<Omit<HTMLInputAttributes, 'type' | 'class'>, HTMLInputElement> = $props();
</script>

<input bind:this={ref} type="file" class="hidden" {...rest} />
