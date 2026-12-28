<script lang="ts">
  /* eslint-disable ensydo-style/tokens -- a colour palette (data) */
  import { Segment } from '#lib/components/ui/segment/index.js';
  import { segmentGlide } from '#lib/segment-glide.js';
  import { Slider } from 'bits-ui';
  import { m } from '#lib/i18n.js';
  import Ban from '@lucide/svelte/icons/ban';
  import Check from '@lucide/svelte/icons/check';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import {
    colorBg,
    customColor,
    HUE_STEP,
    isCustomColor,
    PALETTE,
    parseColor,
    tintCss,
  } from '#lib/colors.js';
  import { colorName } from '#lib/color-names.js';
  import { cn } from '#lib/utils.js';

  /**
   * Picks a colour (lists, habits, tags, calendars): none, one of the palette, or a custom hue
   * (the rainbow swatch opens a hue slider with Vivid / Soft). With `auto` (tags), none means
   * that automatic colour instead. Every colour is a hue the theme draws at its own lightness
   * (lib/colors.ts), so whatever is picked stays readable in light and dark mode.
   */
  let {
    id,
    label,
    value,
    onchange,
    hint,
    auto,
    spread = false,
  }: {
    id: string;
    label: string;
    value: string | null;
    onchange: (color: string | null) => void;
    hint?: string;
    auto?: string;
    /** Spread across the width (a popover, a phone's sheet) */
    spread?: boolean;
  } = $props();

  /** The hue while the slider is dragged: shown at once, handed on when let go */
  let dragging = $state<number | null>(null);
  const custom = $derived(isCustomColor(value));
  const tint = $derived(parseColor(value));
  const hue = $derived(dragging ?? tint?.hue ?? 200);
  const soft = $derived(tint?.strength === 'soft');
  const shown = $derived(custom ? customColor(hue, soft) : value);

  /** Every 10th hue, as the theme draws it (each may have its own lightness) */
  const stops = (strength: 'vivid' | 'soft') =>
    Array.from({ length: 37 }, (_, i) => tintCss((i * 10) % 360, strength)).join(', ');
  /** The slider's track: every hue as the theme draws it */
  const rainbow = $derived(`linear-gradient(to right, ${stops(soft ? 'soft' : 'vivid')})`);
  const conic = `conic-gradient(${stops('vivid')})`;

  const swatch = 'focus-ring flex size-7 items-center justify-center rounded-full';
</script>

<div class="flex min-w-0 flex-col gap-2">
  <span class="text-sm font-medium" id={`${id}-label`}>{label}</span>
  <div
    class={cn(
      'grid grid-cols-8 gap-2 py-1',
      spread ? 'justify-items-center' : 'w-fit justify-items-start',
    )}
    role="radiogroup"
    aria-labelledby={`${id}-label`}
    data-testid="color-swatches"
  >
    <button
      type="button"
      role="radio"
      aria-checked={value === null}
      aria-label={auto ? m.colour_auto() : m.no_colour()}
      class={cn(swatch, 'border')}
      onclick={() => onchange(null)}
    >
      {#if auto}
        <span class="flex size-4 items-center justify-center rounded-full {colorBg(auto)}"
          >{#if value === null}<Check class="size-3 text-white" />{:else}<Sparkles
              class="size-2.5 text-white"
            />{/if}</span
        >
      {:else if value === null}
        <Check class="text-foreground size-4" />
      {:else}
        <Ban class="text-muted-foreground size-4" />
      {/if}
    </button>
    {#each PALETTE as c (c.name)}
      <button
        type="button"
        role="radio"
        aria-checked={value === c.name}
        aria-label={colorName(c.name)}
        class={cn(swatch, colorBg(c.name))}
        onclick={() => onchange(c.name)}
      >
        {#if value === c.name}<Check class="text-tint-on size-4" />{/if}
      </button>
    {/each}
    <button
      type="button"
      role="radio"
      aria-checked={custom}
      aria-label={m.colour_custom()}
      class={cn(swatch)}
      style:background={conic}
      onclick={() => {
        if (!custom) onchange(customColor(tint?.hue ?? 200));
      }}
      data-testid="color-custom"
    >
      <span
        class={cn(
          'flex size-3.5 items-center justify-center rounded-full border-2 border-white',
          custom ? colorBg(shown) : 'bg-white',
        )}
      >
        {#if custom}<Check class="text-tint-on size-3" />{/if}
      </span>
    </button>
  </div>
  {#if custom}
    <!-- Room above the slider for the lens -->
    <div class="flex flex-col gap-3 pt-12">
      <Slider.Root
        type="single"
        min={0}
        max={360 - HUE_STEP}
        step={HUE_STEP}
        thumbPositioning="contain"
        value={hue}
        onValueChange={(h) => (dragging = h)}
        onValueCommit={(h) => {
          dragging = null;
          onchange(customColor(h, soft));
        }}
        aria-label={m.colour_hue()}
        class="relative flex h-7 w-full touch-none items-center select-none"
        data-testid="color-hue"
      >
        <span class="h-6 w-full rounded-pill" style:background={rainbow}></span>
        <Slider.Thumb
          index={0}
          class={cn(
            'focus-ring block size-7 rounded-full border-[3px] border-white shadow-[0_1px_4px_rgb(0_0_0/0.4)]',
            'relative',
            colorBg(shown),
          )}
        >
          <!-- The lens: a drop of the picked colour above the thumb, clear of the finger -->
          <span
            class={cn(
              'pointer-events-none absolute bottom-[calc(100%+6px)] left-1/2 size-10 -translate-x-1/2 rotate-45 rounded-full rounded-br-none border-[3px] border-white shadow-[0_1px_6px_rgb(0_0_0/0.35)]',
              colorBg(shown),
            )}
            data-testid="color-lens"
          ></span>
        </Slider.Thumb>
      </Slider.Root>
      <div
        class="segmented"
        role="radiogroup"
        {@attach segmentGlide}
        aria-label={m.colour_strength()}
      >
        {#each [false, true] as s (s)}
          <Segment
            role="radio"
            aria-checked={soft === s}
            onclick={() => onchange(customColor(hue, s))}
            >{s ? m.colour_soft() : m.colour_vivid()}</Segment
          >
        {/each}
      </div>
    </div>
  {/if}
  {#if hint}<p class="text-muted-foreground text-xs">{hint}</p>{/if}
</div>
