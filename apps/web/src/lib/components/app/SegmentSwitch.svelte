<script lang="ts" generics="T extends string">
  import type { Component } from 'svelte';
  import { segmentGlide } from '#lib/segment-glide.js';
  import { toolSegment, toolTrack } from '#lib/tool-segments.js';
  import { cn } from '#lib/utils.js';

  /**
   * A choice of a few, looking like the app's other switchers (the tool switcher's raised choice
   * with its icon, gliding to the one picked): the phone's All day / Time (the user, 2026-12-03),
   * a routine's Share's With people / In a list (2026-12-04).
   */
  let {
    options,
    value,
    onchange,
    testid,
    label,
    dense = false,
    class: className,
  }: {
    options: readonly { value: T; label: string; icon: Component }[];
    value: T;
    onchange: (value: T) => void;
    /** The control's test ID; each choice's is `<testid>-<value>` */
    testid: string;
    /** What it's about, for screen readers */
    label?: string;
    /** Shorter, with smaller text */
    dense?: boolean;
    class?: string;
  } = $props();
</script>

<div
  class={cn(toolTrack, 'gap-0.5', className)}
  role="radiogroup"
  aria-label={label}
  data-testid={testid}
  {@attach segmentGlide}
>
  {#each options as o (o.value)}
    <button
      type="button"
      role="radio"
      aria-checked={value === o.value}
      class={cn(
        toolSegment(value === o.value),
        'h-10 gap-1.5 px-2 text-sm',
        dense && 'text-meta h-7',
      )}
      data-testid="{testid}-{o.value}"
      onclick={() => value !== o.value && onchange(o.value)}
      ><o.icon class={cn('size-4 shrink-0', dense && 'size-3.5')} /><span class="truncate"
        >{o.label}</span
      ></button
    >
  {/each}
</div>
