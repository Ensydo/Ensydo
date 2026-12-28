<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A button that's only its words, in a line of text or under a list. `quiet`: small and muted
   * ("+3 more", "Reset"); `link`: underlined, in a sentence and its size; `link-quiet`: the same,
   * small and muted; `more`: quiet in medium type, opens the rest of a panel; `action`
   * (`-accent`): the line's own size in medium, a fill under the pointer; `strong`: semibold in the
   * surrounding text's colour, on a coloured bar; `opens` (`-meta`): in the accent with a chevron
   * after it, opens something more
   */
  type Variant =
    | 'quiet'
    | 'link'
    | 'link-quiet'
    | 'more'
    | 'action'
    | 'action-accent'
    | 'strong'
    | 'opens'
    | 'opens-meta';
  let {
    variant = 'quiet',
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { variant?: Variant; children?: Snippet } = $props();

  const QUIET = 'text-muted-foreground hover:text-foreground text-xs';
  const UNDERLINED = 'underline underline-offset-2';
  const ACTION = 'hover:bg-accent rounded-sm px-1.5 py-0.5 font-medium';
  const OPENS = 'text-primary-text focus-ring flex items-center gap-1 rounded-md font-medium';
  const LOOKS: Record<Variant, string> = {
    quiet: QUIET,
    link: `text-foreground ${UNDERLINED}`,
    'link-quiet': `${QUIET} ${UNDERLINED}`,
    more: `${QUIET} font-medium`,
    action: `text-foreground ${ACTION}`,
    'action-accent': `text-primary-text ${ACTION}`,
    strong: 'font-semibold',
    opens: `${OPENS} text-sm`,
    'opens-meta': `${OPENS} text-meta`,
  };
</script>

<button type="button" class={cn(LOOKS[variant], className)} {...rest}>
  {@render children?.()}
</button>
