<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';
  import { toolSegment } from './look.js';

  /**
   * One choice of a switcher that looks like the tool switcher's, on a track with `toolTrack`: `on`,
   * the current one, raised. `dense`: shorter, in smaller text; `kind`: a routine's kinds
   * (`kind-touch` on phones), the current one in the bright text
   */
  type Size = 'default' | 'dense' | 'kind' | 'kind-touch';
  let {
    on,
    size = 'default',
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { on: boolean; size?: Size; children?: Snippet } = $props();

  const SIZES: Record<Size, string> = {
    default: 'h-10 text-sm',
    dense: 'h-7 text-meta',
    kind: 'h-8 text-meta',
    'kind-touch': 'h-11 text-sm',
  };
</script>

<button
  type="button"
  role="radio"
  aria-checked={on}
  class={cn(
    toolSegment(on),
    'gap-1.5 px-2',
    SIZES[size],
    on && size.startsWith('kind') && 'text-foreground',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
