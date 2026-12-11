<script lang="ts">
  import { cn } from '#lib/utils.js';
  import { TICK, TICK_MID, TICK_VIEWBOX } from '#lib/ensydo-tick.js';

  /**
   * The app icon's tick, alone and filled: the white tick of static/icons/icon.svg, revealed by
   * a stroke along its middle line (a mask), so `play` draws it once, left to right. Without
   * `play` it's just there. Each instance has its own mask id.
   */
  let { play = false, class: className }: { play?: boolean; class?: string } = $props();

  const uid = $props.id();
</script>

<svg
  viewBox={TICK_VIEWBOX}
  class={cn('done-tick size-[34px] overflow-visible', className)}
  data-play={play ? '' : undefined}
  aria-hidden="true"
>
  <defs>
    <mask id="{uid}-tick" maskUnits="userSpaceOnUse" x="0" y="5" width="40" height="40">
      <path
        class="draw"
        d={TICK_MID}
        pathLength="1"
        fill="none"
        stroke="#fff"
        stroke-width="5.6"
        stroke-linejoin="round"
      />
    </mask>
  </defs>
  <path d={TICK} fill="currentColor" mask="url(#{uid}-tick)" />
</svg>

<style>
  .draw {
    stroke-dasharray: 1 1;
    stroke-dashoffset: 0;
  }
  [data-play] .draw {
    animation: draw-tick 340ms var(--ease-out) 80ms backwards;
  }
  @keyframes draw-tick {
    from {
      stroke-dashoffset: 1;
    }
    to {
      stroke-dashoffset: 0;
    }
  }
</style>
