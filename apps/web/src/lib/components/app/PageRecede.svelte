<script lang="ts" module>
  /** How many are on: while any is, <html> says so (islands.css: the surfaces over it) */
  let shading = 0;
</script>

<script lang="ts">
  /**
   * The page under a shade while an open task floats over it (MST5iRZh, /dev/detail-separation;
   * layout.css "An open task"): a board's floating card, a
   * card beside its task (FloatCards). Not the task panel over a board: a sheet of its own, beside
   * it unshaded (Z7qUYCV7). Always there, so it fades in and out with the card's own motion (its
   * morph);
   * as one task gives way to another `on` stays, so a switch doesn't dip it. Under what it shades
   * for (placed before it at its layer, `class`), over the window (`fixed`) or its pane.
   */
  let {
    on,
    fixed = false,
    class: layer,
  }: { on: boolean; fixed?: boolean; class: string } = $props();

  $effect(() => {
    if (!on) return;
    const html = document.documentElement;
    if (!shading++) html.dataset.pageRecedes = '';
    return () => {
      if (!--shading) delete html.dataset.pageRecedes;
    };
  });
</script>

<div
  aria-hidden="true"
  class={['page-recede pointer-events-none inset-0', fixed ? 'fixed' : 'absolute', layer]}
  data-on={on || undefined}
  data-testid="page-recede"
></div>

<style>
  /* (No blur: a shade, not a surface; what's under it stays as sharp as it is.) Hidden once it
     has faded out, so it's no layer of the page's while nothing is open. */
  .page-recede {
    background: var(--recede-shade);
    opacity: 0;
    visibility: hidden;
    transition:
      opacity var(--motion-morph) var(--ease-in-out),
      visibility 0s linear var(--motion-morph);
  }
  /* Reduced motion (the Animations setting too): a quick fade, as everything else there */
  :global(html[data-motion='reduced']) .page-recede {
    transition-duration: var(--motion-fade), 0s;
    transition-delay: 0s, var(--motion-fade);
  }
  :global(html[data-motion='reduced']) .page-recede[data-on] {
    transition-delay: 0s;
  }
  .page-recede[data-on] {
    opacity: 1;
    visibility: visible;
    transition-delay: 0s;
  }
</style>
