<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * An attached file's own buttons. `picture` fills its square; `drawing`: the same on the
   * drawing's own background, dark as Excalidraw draws it dark; `page`: a document's page with its
   * name under it; `name`: in a row; `play` (`play-sm`): a sound's; `remove`: the × over a corner
   * (the call site says where), with a mouse shown while the file (`group/att`) is under the
   * pointer; `shot`: a picture at its own shape, in a form
   */
  type Look = 'picture' | 'drawing' | 'page' | 'name' | 'play' | 'play-sm' | 'remove' | 'shot';
  let {
    look,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { look: Look; children?: Snippet } = $props();

  const TILE =
    'relative flex size-full items-center justify-center overflow-hidden rounded-control focus-ring';
  const PLAY =
    'bg-primary text-primary-foreground flex shrink-0 items-center justify-center rounded-full';
  const LOOKS: Record<Look, string> = {
    picture: `${TILE} bg-muted`,
    drawing: `${TILE} bg-white dark:bg-[#121212]`,
    page: 'block w-full text-left focus-ring-inset',
    name: 'min-w-0 flex-1 truncate text-left',
    play: `${PLAY} size-10`,
    'play-sm': `${PLAY} size-8`,
    shot: 'focus-ring block rounded-control',
    remove:
      'bg-background/90 absolute flex size-6 items-center justify-center rounded-full border shadow-xs pointer-fine:opacity-0 pointer-fine:group-hover/att:opacity-100 focus-visible:opacity-100',
  };
</script>

<button type="button" class={cn(LOOKS[look], className)} {...rest}>
  {@render children?.()}
</button>
