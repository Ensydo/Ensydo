<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A row to press that isn't a menu's (for those: MenuRow, TouchRow). `reminder`: a reminder;
   * `list`: a list's name on a card of changes; `filter`: a tick and its name in a small panel;
   * `place`: where something goes, opens the lists; `start`: Get started's row, `start-head` its
   * open card's head; `show`: shows or hides what it names (`show-touch` on phones)
   */
  type Look =
    'reminder' | 'list' | 'filter' | 'place' | 'start' | 'start-head' | 'show' | 'show-touch';
  let {
    look,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { look: Look; children?: Snippet } = $props();

  const SHOW =
    'focus-ring flex min-w-0 items-center gap-2 rounded-md text-left [&_svg]:shrink-0';
  const LOOKS: Record<Look, string> = {
    reminder:
      'hover:bg-accent active:bg-accent focus-ring flex min-w-0 items-center gap-3 rounded-lg px-2 py-1.5 text-left md:gap-2.5 md:py-1',
    list: 'hover:bg-accent/60 focus-ring flex min-w-0 items-center gap-2.5 rounded-md px-2 py-1.5 text-left',
    filter:
      'hover:bg-accent active:bg-accent flex min-h-7 items-center gap-2.5 rounded-md px-1.5 text-left text-meta',
    place:
      'bg-fill-quiet hover:bg-accent data-[state=open]:bg-accent rounded-surface flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm',
    start:
      'focus-ring flex min-h-control items-center gap-2.5 rounded-sheet px-3 py-2 text-start text-row font-medium sm:text-sm',
    'start-head':
      'text-muted-foreground hover:text-foreground focus-ring flex min-h-9 items-center gap-2 rounded-md px-1.5 text-xs',
    show: `${SHOW} px-2 [&_svg]:size-4`,
    'show-touch': `${SHOW} px-2.5 [&_svg]:size-5`,
  };
</script>

<button type="button" class={cn(LOOKS[look], className)} {...rest}>
  {@render children?.()}
</button>
