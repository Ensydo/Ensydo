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
    mask: url('data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%221.226 5.226 29.048 29.048%22%3E%3Cpath fill=%22%23fff%22 fill-rule=%22evenodd%22 d=%22M29.606,22.453A2.6,2.6 0 0 1 28.654,24.464L17.398,33.685A2.6,2.6 0 0 1 14.102,33.685L2.846,24.464A2.6,2.6 0 0 1 1.894,22.453L1.894,17.047A2.6,2.6 0 0 1 2.846,15.036L14.102,5.815A2.6,2.6 0 0 1 17.398,5.815L28.654,15.036A2.6,2.6 0 0 1 29.606,17.047ZM9.93,22.636A0.5,0.5 0 0 1 10.113,22.249L11.227,21.337L11.289,21.294L11.358,21.259L11.433,21.234L11.512,21.218L11.593,21.213L11.674,21.218L11.753,21.234L11.828,21.259L11.897,21.294L11.959,21.337L15.068,23.884L15.183,23.965L15.312,24.029L15.452,24.077L15.599,24.106L15.75,24.115L15.901,24.106L16.048,24.077L16.188,24.029L16.317,23.965L16.432,23.884L24.807,17.024L24.868,16.981L24.937,16.946L25.012,16.92L25.091,16.905L25.172,16.9L25.253,16.905L25.332,16.92L25.407,16.946L25.476,16.981L25.538,17.024L26.652,17.936A0.5,0.5 0 0 1 26.835,18.323L26.835,19.198A0.5,0.5 0 0 1 26.652,19.585L16.067,28.256A0.5,0.5 0 0 1 15.433,28.256L10.113,23.898A0.5,0.5 0 0 1 9.93,23.511Z%22/%3E%3C/svg%3E')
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
