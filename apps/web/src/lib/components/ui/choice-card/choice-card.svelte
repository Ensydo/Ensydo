<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A choice as big as a card. `mode`: an icon, a name and a line about it, on a quiet fill;
   * `plan`: a price; `person`: one of the list's people, a row each; `who`: the same with a line
   * about each, picked at once. `on`: the one picked
   */
  type Look = 'mode' | 'plan' | 'person' | 'who';
  let {
    look,
    on = false,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { look: Look; on?: boolean; children?: Snippet } = $props();

  const LOOKS: Record<Look, { base: string; on: string; off: string }> = {
    mode: {
      base: 'p-2.5 text-left',
      on: 'bg-state/5 ring-state ring-mark ring-inset',
      off: 'bg-fill-quiet hover:bg-accent',
    },
    plan: {
      base: 'focus-ring relative flex min-h-28 flex-col items-start gap-1 border p-3.5 text-start',
      on: 'border-state ring-state bg-state/5 ring-1',
      off: 'hover:bg-accent',
    },
    person: {
      base: 'flex min-h-12 items-center gap-3 border px-3 text-left text-sm',
      on: 'border-state bg-selection',
      off: 'hover:bg-accent',
    },
    who: {
      base: 'flex items-center gap-3 border p-3 text-left',
      on: '',
      off: 'hover:bg-accent active:bg-accent',
    },
  };
</script>

<button
  type="button"
  class={cn('rounded-surface', LOOKS[look].base, on ? LOOKS[look].on : LOOKS[look].off, className)}
  {...rest}
>
  {@render children?.()}
</button>
