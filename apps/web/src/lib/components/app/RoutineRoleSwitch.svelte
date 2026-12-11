<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { segmentGlide } from '#lib/segment-glide.js';
  import { cn } from '#lib/utils.js';

  /**
   * (6p0xZrPZ) Does it too · Watches: whether someone in a routine's list does it or only watches
   * (a viewer). In a routine's Share, per person; in its list's Share, for who's invited.
   */
  let {
    watches,
    onchange,
    label,
    testid,
    class: className,
  }: {
    watches: boolean;
    onchange: (watches: boolean) => void;
    /** What it's about, for screen readers */
    label: string;
    /** Its buttons' test IDs: `<testid>-does`, `<testid>-watches` */
    testid: string;
    class?: string;
  } = $props();
</script>

<div
  class={cn('segmented grid grid-cols-2', className)}
  role="radiogroup"
  aria-label={label}
  {@attach segmentGlide}
>
  <button
    type="button"
    role="radio"
    aria-checked={!watches}
    class="segment"
    data-testid="{testid}-does"
    onclick={() => onchange(false)}>{m.routine_role_does()}</button
  >
  <button
    type="button"
    role="radio"
    aria-checked={watches}
    class="segment"
    data-testid="{testid}-watches"
    onclick={() => onchange(true)}>{m.routine_role_watches()}</button
  >
</div>
