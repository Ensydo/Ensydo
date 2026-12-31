<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A routine's name under its circle, on up to two lines, with a chevron after its last word that
   * says it opens something; `open`: what it opens is open. A finger's height at least.
   */
  let {
    name,
    open = false,
    class: className,
    ...rest
  }: Omit<HTMLButtonAttributes, 'name'> & { name: string; open?: boolean } = $props();

  /** The chevron stays on the last letter's line, also where a long word is broken (its last
   * letter as it's seen: an emoji of several parts stays whole) */
  const at = $derived([...new Intl.Segmenter().segment(name)].at(-1)?.index ?? 0);
</script>

<button
  type="button"
  class={cn(
    'focus-ring-inset text-foreground flex min-h-control-lg w-full flex-1 items-start justify-center rounded-md pt-1 pb-2 text-center text-xs',
    open ? 'bg-accent' : 'pointer-fine:hover:bg-accent/50',
    className,
  )}
  {...rest}
>
  <span class="max-w-full wrap-anywhere"
    >{name.slice(0, at)}<span class="whitespace-nowrap"
      >{name.slice(at)}<ChevronRight
        class="text-muted-foreground inline size-3 align-text-bottom"
        aria-hidden="true"
      /></span
    ></span
  >
</button>
