<script lang="ts" module>
  import type { Component } from 'svelte';

  /** One of a ViewSwitch's choices */
  export interface ViewChoice<T extends string> {
    value: T;
    label: string;
    /** Beside the label (`iconClass`: e.g. hidden in narrower windows) */
    icon?: Component<{ class?: string }>;
    iconClass?: string;
    /** More on its button: a tooltip's, a data attribute for tests */
    attrs?: Record<string, unknown>;
  }
</script>

<script lang="ts" generics="T extends string">
  import { segmentGlide } from '#lib/segment-glide.js';
  import { toolSegment, toolTrack } from '#lib/components/ui/tool-segment/look.js';
  import { cn } from '#lib/utils.js';

  /**
   * A page header's short switcher between its views: the Routines page's Year · Week · Month ·
   * Table, the calendar's Day · Week · Month. The tool switcher's look (ui/tool-segment),
   * smaller: rounded rectangles, never pills (EZxWvPi1: the header's pill-round buttons rounded
   * its choices too, islands.css leaves them alone by `data-tool-track`). The picked one glides
   * there (segmentGlide).
   */
  let {
    value,
    choices,
    label,
    onpick,
    class: className,
    testid,
  }: {
    value: T;
    choices: ViewChoice<T>[];
    /** What it switches, for screen readers */
    label: string;
    onpick: (value: T) => void;
    class?: string;
    testid?: string;
  } = $props();
</script>

<div
  class={cn(
    toolTrack,
    // eslint-disable-next-line ensydo-style/tokens -- 8 px, its choices 6 px
    'gap-0.5 rounded-[8px]',
    className,
  )}
  data-tool-track
  role="radiogroup"
  aria-label={label}
  data-testid={testid}
  {@attach segmentGlide}
>
  {#each choices as c (c.value)}
    {@const on = value === c.value}
    <button
      type="button"
      role="radio"
      aria-checked={on}
      class={cn(
        toolSegment(on),
        // eslint-disable-next-line ensydo-style/tokens -- a short switcher: rounded rectangles, not pills
        'text-meta h-[26px] rounded-[6px] px-2',
        on && 'text-foreground',
      )}
      {...c.attrs}
      onclick={() => onpick(c.value)}
    >
      {#if c.icon}<c.icon class={cn('size-3.5 shrink-0', c.iconClass)} />{/if}
      {c.label}
    </button>
  {/each}
</div>
