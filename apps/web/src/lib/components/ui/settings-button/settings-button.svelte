<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A button in Settings' list of sections. `row`: a section in a phone's grouped card; `rail`: the
   * same in the column on bigger screens; `card` and `rail-card`: who you are (and what needs
   * doing) above them. `current`: the section that's open
   */
  type Look = 'row' | 'rail' | 'card' | 'rail-card';
  let {
    look,
    current = false,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { look: Look; current?: boolean; children?: Snippet } = $props();

  const LOOKS: Record<Look, string> = {
    row: 'active:bg-accent min-h-12 items-center gap-3 px-3 text-row row-rule [--rule-inset:calc(var(--spacing)*3)]',
    rail: 'items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm',
    card: 'bg-card active:bg-accent shrink-0 items-center gap-3 rounded-page p-3',
    'rail-card': 'shrink-0 items-center gap-2.5 rounded-md px-2 py-1.5 text-sm',
  };
</script>

<button
  type="button"
  class={cn(
    'flex text-left',
    LOOKS[look],
    // A tint, not bg-background: the glass makes that see-through inside dialogs.
    look === 'rail' &&
      (current
        ? 'current-page font-medium'
        : 'text-foreground/85 hover:bg-foreground/5 hover:text-foreground'),
    look === 'rail-card' && (current ? 'current-page' : 'hover:bg-foreground/5'),
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
