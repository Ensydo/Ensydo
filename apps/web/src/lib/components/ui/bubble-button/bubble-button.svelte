<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A button on a hint's coloured ground: `primary` the guide's, `ink` a tip's (the text's colour).
   * `quiet`: the way out; `word`: a word to try; `go`: the one that goes on
   */
  let {
    ground,
    look = 'quiet',
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & {
    ground: 'primary' | 'ink';
    look?: 'quiet' | 'word' | 'go';
    children?: Snippet;
  } = $props();

  const GROUNDS = {
    primary: {
      base: 'rounded-md [--focus-color:color-mix(in_oklab,var(--primary-foreground)_60%,transparent)]',
      quiet: 'text-primary-foreground/90 hover:bg-primary-foreground/10',
      go: 'bg-primary-foreground text-primary',
    },
    ink: {
      base: 'rounded-lg [--focus-color:color-mix(in_oklab,var(--background)_60%,transparent)]',
      quiet: 'text-background/70 hover:bg-background/10',
      go: 'bg-background text-foreground',
    },
  };
  const LOOKS = { quiet: 'px-2.5 font-medium', word: 'px-2 font-medium', go: 'px-3 font-semibold' };
</script>

<button
  type="button"
  class={cn(
    'focus-ring min-h-9 text-xs',
    GROUNDS[ground].base,
    GROUNDS[ground][look === 'go' ? 'go' : 'quiet'],
    LOOKS[look],
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
