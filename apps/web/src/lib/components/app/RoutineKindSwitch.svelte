<script lang="ts">
  import { ROUTINE_KINDS, type RoutineKind } from '@ensydo/kernel';
  import type { Attachment } from 'svelte/attachments';
  import { colorText } from '#lib/colors.js';
  import { m } from '#lib/i18n.js';
  import { ROUTINE_KIND_LOOK } from '#lib/routine-kinds.js';
  import { segmentGlide } from '#lib/segment-glide.js';
  import { toolSegment, toolTrack } from '#lib/tool-segments.js';
  import { cn } from '#lib/utils.js';

  /**
   * Do · Avoid · Chore at the top of the routine editor (GJmdMsRM): a segmented control as the
   * tool switcher (ToolSwitcher), each kind with its icon in its colour, selected or not; the
   * selected one raised with the bright text. Where icon and label don't fit (phones under ~360
   * px), the padding tightens, then the icons go, as ToolSwitcher's fit steps.
   */
  let {
    value,
    phone = false,
    onchange,
  }: { value: RoutineKind; phone?: boolean; onchange: (kind: RoutineKind) => void } = $props();

  /** 0 roomy, 1 tighter padding, 2 without icons; measured on resize only */
  let fit = $state<0 | 1 | 2>(0);
  const fitting: Attachment<HTMLElement> = (el) => {
    const measure = () => {
      const labels = [...el.querySelectorAll<HTMLElement>('[data-kind-label]')];
      if (!labels.length) return;
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      // The labels' own widths (as they are: they're not cut), 2 px for the selected one's
      // weight, the track's padding (2 × 3 px); per segment its padding (2 × px-2, or px-1) and
      // the icon (size-4 / 3.5) with its gap (gap-1.5).
      const words = labels.reduce((n, l) => n + l.scrollWidth, 0) + 2;
      const room = el.clientWidth - 6;
      const icon = (phone ? 1 : 0.875) * rem + 0.375 * rem;
      const n = labels.length;
      // and gap-0.5 between segments
      const gaps = (n - 1) * 0.125 * rem;
      fit =
        words + gaps + n * (1 * rem + icon) <= room
          ? 0
          : words + gaps + n * (0.5 * rem + icon) <= room
            ? 1
            : 2;
    };
    // The control's width, and the labels' (another language's words)
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const l of el.querySelectorAll('[data-kind-label]')) ro.observe(l);
    measure();
    return () => ro.disconnect();
  };
</script>

<div
  class={cn(toolTrack, 'gap-0.5')}
  role="radiogroup"
  aria-label={m.routine_kind()}
  data-testid="routine-kind"
  data-fit={fit}
  {@attach fitting}
  {@attach segmentGlide}
>
  {#each ROUTINE_KINDS as k (k)}
    {@const look = ROUTINE_KIND_LOOK[k]}
    {@const on = value === k}
    <button
      type="button"
      role="radio"
      aria-checked={on}
      class={cn(
        toolSegment(on),
        'gap-1.5',
        phone ? 'h-11 text-sm' : 'text-meta h-8',
        fit ? 'px-1' : 'px-2',
        on && 'text-foreground',
      )}
      data-testid="routine-kind-{k}"
      onclick={() => onchange(k)}
    >
      {#if fit < 2}
        <look.Icon class={cn('shrink-0', phone ? 'size-4' : 'size-3.5', colorText(look.color))} />
      {/if}
      <span class="truncate" data-kind-label>{look.label()}</span>
    </button>
  {/each}
</div>
