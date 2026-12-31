<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A button that's only its words, in a line of text or under a list. `quiet`: small and muted
   * ("+3 more", "Reset"); `link`: underlined, in a sentence and its size; `link-quiet`: the same,
   * small and muted; `more`: quiet in medium type, opens the rest of a panel; `action`
   * (`-accent`): the line's own size in medium, a fill under the pointer; `strong`: semibold in the
   * surrounding text's colour, on a coloured bar; `side` (`-accent`): in the sidebar's own lines;
   * `fold`: quiet, with a chevron after it; `load`: the next part of a long list; `older`: the same for
   * what's been done longer ago, muted, with a chevron before it; `learn`: in the accent, leads to
   * more about it; `opens` (`-meta`): in the accent with a chevron
   * after it, opens something more; `done`: closes a phone's sheet, at the end of its title
   */
  type Variant =
    | 'quiet'
    | 'link'
    | 'link-quiet'
    | 'more'
    | 'action'
    | 'action-accent'
    | 'strong'
    | 'side'
    | 'side-accent'
    | 'fold'
    | 'load'
    | 'older'
    | 'learn'
    | 'opens'
    | 'opens-meta'
    | 'done';
  let {
    variant = 'quiet',
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { variant?: Variant; children?: Snippet } = $props();

  const QUIET = 'text-muted-foreground hover:text-foreground text-xs';
  const UNDERLINED = 'underline underline-offset-2';
  const ACTION = 'hover:bg-accent rounded-sm px-1.5 py-0.5 font-medium';
  const SIDE = 'hover:bg-sidebar-hover focus-ring rounded px-1.5 py-0.5 font-medium';
  const OPENS = 'text-primary-text focus-ring flex items-center gap-1 rounded-md font-medium';
  const LOOKS: Record<Variant, string> = {
    quiet: QUIET,
    link: `text-foreground ${UNDERLINED}`,
    'link-quiet': `${QUIET} ${UNDERLINED}`,
    more: `${QUIET} font-medium`,
    action: `text-foreground ${ACTION}`,
    'action-accent': `text-primary-text ${ACTION}`,
    strong: 'font-semibold',
    side: `${SIDE} hover:text-foreground`,
    'side-accent': `${SIDE} text-primary-text`,
    fold: `${QUIET} focus-ring flex items-center gap-0.5 rounded-sm px-1 py-0.5`,
    load: 'text-primary-text hover:bg-accent rounded-md px-2 py-1 text-sm font-medium',
    older:
      'text-muted-foreground hover:text-foreground flex h-control-lg items-center gap-2 rounded-md px-2 text-meta font-semibold disabled:opacity-50',
    learn:
      'text-primary-text focus-ring rounded-sm font-medium underline-offset-2 hover:underline',
    opens: `${OPENS} text-sm`,
    'opens-meta': `${OPENS} text-meta`,
    done: 'text-primary-text focus-ring h-control shrink-0 rounded-control px-3 text-row font-medium',
  };
</script>

<button type="button" class={cn(LOOKS[variant], className)} {...rest}>
  {@render children?.()}
</button>
