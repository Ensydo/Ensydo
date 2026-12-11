<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { colorText } from '#lib/lists.js';
  import { listProgress, type List } from '#lib/tasks.js';
  import { cn } from '#lib/utils.js';

  /** Things-like project pie: a thin ring that fills as a wedge (sidebar, the phone's All lists). */
  let { list, class: className }: { list: List; class?: string } = $props();

  const p = $derived(listProgress(list));
  const pct = $derived(Math.round(p * 100));
  const a = $derived(p * 2 * Math.PI);
</script>

<span
  class={cn(
    // 0.875rem rounded to an even number of pixels (14, 16 at the desktop's 18 px, 18 at 20 px),
    // so the ring and its centre sit on whole pixels in rows of whole-pixel height.
    'tint-mark pointer-events-none flex size-[round(0.875rem,2px)] shrink-0',
    list.color ? colorText(list.color) : 'text-muted-foreground',
    className,
  )}
  role="img"
  aria-label={m.list_progress({ percent: pct })}
  data-testid="list-progress"
  data-percent={pct}
>
  <svg viewBox="0 0 14 14" class="size-full" aria-hidden="true">
    <circle
      cx="7"
      cy="7"
      r="6.25"
      fill="none"
      stroke="currentColor"
      stroke-width="1.25"
      opacity="0.55"
    />
    {#if p >= 1}
      <circle cx="7" cy="7" r="3.75" fill="currentColor" />
    {:else if p > 0}
      <path
        d="M7 7 V3.25 A3.75 3.75 0 {a > Math.PI ? 1 : 0} 1 {7 + 3.75 * Math.sin(a)} {7 -
          3.75 * Math.cos(a)} Z"
        fill="currentColor"
      />
    {/if}
  </svg>
</span>
