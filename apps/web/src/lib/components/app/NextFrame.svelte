<script lang="ts">
  import type { Snippet } from 'svelte';

  /**
   * What it holds, a frame after it's put on the page: the frame of the input that put it there
   * is drawn first (a row shows as chosen), without waiting for what
   * takes a while to build. What it holds comes in on its own motion (it starts hidden: no pop).
   * DetailCard's details (TcoZlWCe).
   */
  let { children, now = false }: { children: Snippet; now?: boolean } = $props();
  // (`now`: at once, as anything else)
  // svelte-ignore state_referenced_locally
  let shown = $state(now);
  $effect(() => {
    if (shown) return;
    // (Two: the first frame's callbacks still come before that frame is drawn)
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => (shown = true));
    });
    return () => cancelAnimationFrame(frame);
  });
</script>

{#if shown}{@render children()}{/if}
