<script lang="ts">
  import favicon from '../../../../../static/favicon.svg?raw';
  import { TICK, TICK_MID } from '#lib/ensydo-tick.js';

  /**
   * The app icon (static/favicon.svg, the one `Mark` shows) inline, so its white tick can draw:
   * the tick is masked by a stroke along its middle line (the technique of DoneTick). `play`
   * draws it from 380 ms over 280 ms (the start screen's entrance, in step with AuthFrame's);
   * without it the tick is simply there. Gradient and clip ids are made unique per instance.
   */
  let { size = 84, play = false }: { size?: number; play?: boolean } = $props();

  const uid = $props.id();
  const svg = $derived.by(() => {
    const mask = `<mask id="${uid}-tick" maskUnits="userSpaceOnUse" x="-10" y="0" width="60" height="50"><path class="draw" d="${TICK_MID}" pathLength="1" fill="none" stroke="#fff" stroke-width="5.6" stroke-linejoin="round"/></mask>`;
    return favicon
      .replace(/\b(id="|url\(#)(eh\w*)/g, (_, a, id) => `${a}${uid}-${id}`)
      .replace(
        `<path d="${TICK}" fill="#fff"/>`,
        `${mask}<path d="${TICK}" fill="#fff" mask="url(#${uid}-tick)"/>`,
      )
      .replace('<svg ', '<svg width="100%" height="100%" style="display:block;overflow:visible" ');
  });
</script>

<span
  class="start-mark block shrink-0"
  style:width="{size}px"
  style:height="{size}px"
  data-play={play ? '' : undefined}
  aria-hidden="true"
>
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- our own static/favicon.svg -->
  {@html svg}
</span>

<style>
  .start-mark :global(.draw) {
    stroke-dasharray: 1 1;
    stroke-dashoffset: 0;
  }
  [data-play] :global(.draw) {
    animation: draw-tick 280ms var(--ease-out) 380ms both;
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
