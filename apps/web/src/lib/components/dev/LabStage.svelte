<script lang="ts">
  import type { Snippet } from 'svelte';
  import { VIEWPORTS } from '#lib/motion-lab/scenarios.js';
  import { STAGE_NAME } from '#lib/motion-lab/stage-env.js';

  /**
   * The phone a /dev lab tries things on: the real app on demo data (the motion lab's stage, set
   * up by the lab through `window.motionLabConfig`), loaded again whenever `loads` changes.
   * Wide screens: the whole phone, as tall as there's room for. Phones and narrow windows: the
   * page scrolls, and the phone's bottom (`crop` px of it, at its real size) stays pinned on top,
   * so the controls below can be used while watching it (`cropAt`: a window of it that far from
   * its top instead; `full`: the whole phone, not pinned). `viewport` desktop: the whole desktop,
   * as wide as there's room for. `under`: drawn under the frame, at its scale (what shows where the
   * frame is shorter: /dev/open's keyboard).
   */
  let {
    loads,
    crop = 230,
    cropAt,
    full = false,
    viewport: kind = 'phone',
    frame = $bindable(null),
    onload,
    testid,
    under,
  }: {
    loads: number;
    crop?: number;
    cropAt?: number;
    full?: boolean;
    viewport?: 'phone' | 'desktop';
    frame?: HTMLIFrameElement | null;
    onload?: () => void;
    testid: string;
    under?: Snippet<[number]>;
  } = $props();

  const viewport = $derived(VIEWPORTS[kind]);
  const desktop = $derived(kind === 'desktop');
  let width = $state(1280);
  let holderHeight = $state(0);
  const narrow = $derived(width < 1024 && !desktop);
  /** Only its bottom (or `cropAt`), pinned on top */
  const cropped = $derived(narrow && !full);
  const scale = $derived(
    desktop
      ? Math.min(
          1,
          (width < 1024 ? width - 32 : width * 0.62) / viewport.width,
          width >= 1024 && holderHeight ? holderHeight / viewport.height : 1,
        )
      : narrow
        ? Math.min(1, (width - 32) / viewport.width)
        : holderHeight
          ? Math.min(1, holderHeight / viewport.height)
          : 1,
  );
</script>

<svelte:window bind:innerWidth={width} />

<div
  class={[
    'bg-background flex shrink-0 justify-center lg:static lg:m-0 lg:h-full lg:p-0',
    cropped && 'sticky top-0 z-10 -mx-4 -mt-4 px-4 pt-4 pb-2',
  ]}
  bind:clientHeight={holderHeight}
>
  <div
    class={['relative overflow-hidden border shadow-sm', desktop ? 'rounded-lg' : 'rounded-[28px]']}
    style:width="{viewport.width * scale}px"
    style:height="{cropped ? crop : viewport.height * scale}px"
  >
    {@render under?.(scale)}
    {#key loads}
      {#if loads}
        <iframe
          bind:this={frame}
          name={STAGE_NAME}
          src="/?motion-stage"
          title="The app on a phone"
          class="bg-background absolute left-0 origin-top-left border-0"
          style:top="{cropped
            ? cropAt !== undefined
              ? -cropAt * scale
              : crop - viewport.height * scale
            : 0}px"
          style:width="{viewport.width}px"
          style:height="{viewport.height}px"
          style:transform="scale({scale})"
          {onload}
          data-testid={testid}
        ></iframe>
      {/if}
    {/key}
  </div>
</div>
