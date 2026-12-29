<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';
  import { toolSegment, toolTrack } from './look.js';

  /**
   * The tool switcher folded to its current choice: that icon alone, raised on a track as narrow as
   * it, as tall as the switcher. It brings the whole switcher out.
   */
  let { class: className, children, ...rest }: HTMLButtonAttributes & { children?: Snippet } =
    $props();
</script>

<button type="button" class={cn(toolTrack, 'focus-ring w-8', className)} data-tool-track {...rest}>
  <span
    data-current
    class={cn(toolSegment(true), 'h-full [&_svg]:text-primary-text [&_svg]:size-4 [&_svg]:shrink-0')}
  >
    {@render children?.()}
  </span>
</button>
