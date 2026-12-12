<script lang="ts">
  /**
   * The mark blind-stamped into a surface: no ink, the mark's
   * shape (tick cut out) a shade into the surface under it, a shadow on its top edge and a
   * catch-light on its bottom edge. `surface` is the colour it is pressed into (the page's, or an
   * island's). Decoration only: hidden from assistive tech, never takes a pointer.
   */
  let {
    size,
    surface = 'var(--background)',
    class: className,
  }: { size: number; surface?: string; class?: string } = $props();
</script>

<div
  class={['engraving', className]}
  style:width="{size}px"
  style:height="{size}px"
  style:--engraving-surface={surface}
  aria-hidden="true"
  data-engraving
>
  <i class="hi"></i><i class="lo"></i><i class="face"></i>
</div>

<style>
  .engraving {
    position: relative;
    flex: none;
    pointer-events: none;
    user-select: none;
  }
  i {
    position: absolute;
    inset: 0;
    /* The mono mark (assets/icon/mono.svg) inline: drawn with the page, not once a file loads */
    mask: url('data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%221.226 5.226 29.048 29.048%22%3E%3Cpath fill=%22%23fff%22 fill-rule=%22evenodd%22 d=%22M13.693,6.242A3.245,3.245 0 0 1 17.807,6.242L28.589,15.071A3.245,3.245 0 0 1 29.777,17.583L29.777,21.917A3.245,3.245 0 0 1 28.589,24.429L17.807,33.258A3.245,3.245 0 0 1 13.693,33.258L2.911,24.429A3.245,3.245 0 0 1 1.723,21.917L1.723,17.583A3.245,3.245 0 0 1 2.911,15.071ZM10.156,24.802A0.811,0.811 0 0 1 9.858,24.176L9.858,23.102A0.811,0.811 0 0 1 10.156,22.472L11.11,21.69A0.681,0.681 0 0 1 11.973,21.69L15.318,24.432A0.681,0.681 0 0 0 16.182,24.432L24.858,17.326A0.681,0.681 0 0 1 25.721,17.326L26.675,18.105A0.811,0.811 0 0 1 26.97,18.734L26.97,19.808A0.811,0.811 0 0 1 26.675,20.438L16.366,28.88A0.973,0.973 0 0 1 15.134,28.88Z%22/%3E%3C/svg%3E')
      center / contain no-repeat;
  }
  .lo {
    translate: 0 -1px;
    background: color-mix(in oklab, black 11%, transparent);
  }
  .hi {
    translate: 0 1.5px;
    background: white;
    opacity: 0.9;
  }
  .face {
    background: color-mix(in oklab, var(--engraving-surface), black 4%);
  }
  :global(.dark) .lo {
    background: color-mix(in oklab, black 35%, transparent);
  }
  :global(.dark) .hi {
    background: color-mix(in oklab, white 7%, transparent);
    opacity: 1;
  }
  :global(.dark) .face {
    background: color-mix(in oklab, var(--engraving-surface), black 10%);
  }
</style>
