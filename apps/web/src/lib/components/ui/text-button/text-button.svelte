<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A button that's only its words, in a line of text or under a list. `quiet`: small and muted
   * ("+3 more", "Reset"); `link`: underlined, in a sentence and its size; `link-quiet`: the same,
   * small and muted
   */
  type Variant = 'quiet' | 'link' | 'link-quiet';
  let {
    variant = 'quiet',
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { variant?: Variant; children?: Snippet } = $props();

  const QUIET = 'text-muted-foreground hover:text-foreground text-xs';
  const UNDERLINED = 'underline underline-offset-2';
  const LOOKS: Record<Variant, string> = {
    quiet: QUIET,
    link: `text-foreground ${UNDERLINED}`,
    'link-quiet': `${QUIET} ${UNDERLINED}`,
  };
</script>

<button type="button" class={cn(LOOKS[variant], className)} {...rest}>
  {@render children?.()}
</button>
