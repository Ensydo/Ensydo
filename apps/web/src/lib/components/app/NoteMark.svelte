<script lang="ts">
  import { NOTE_MARK } from '#lib/checkbox.js';
  import { priority as priorityOf } from '#lib/priority.js';
  import { cn } from '#lib/utils.js';

  /**
   * A note's mark where a task has its checkbox (2Iw335zO: "matches the
   * size and shape and color of our checkbox, and contains 2-3 straight lines"; then "needs a dent
   * or a folded corner, otherwise it looks like a checkbox"): the box's size, corners and colours
   * as a page with its top right corner folded down, three lines of text on it. A priority colours
   * it as it does a checkbox. `class` sizes it as the checkbox beside it is (`size-5` on touch);
   * its outline stays as thick as the box's line (1.5 px, TASK_CHECKBOX) at any size, on the box's
   * edge, its lines three quarters of that.
   */
  let {
    priority = 0,
    class: className,
    ...rest
  }: {
    priority?: number;
    class?: string;
    'aria-label'?: string;
    'data-note-icon'?: boolean;
  } = $props();
  const look = $derived(priorityOf(priority).note || NOTE_MARK);
  // Its colours are see-through, and where the fold meets the edge two strokes overlapped and
  // drew that spot darker (Np1ujXj3). So the strokes only shape a mask and the colour is laid on
  // once through it, as the checkbox's border is: one even colour, the fill under it all.
  const uid = $props.id();
  // (The stroke is centred on the path: it runs half a line inside the edge.) Its round corners are
  // the checkbox's 32 % of the 16-unit box on the outer edge (5.12), so 4.37 on the stroke's centre.
  const OUTLINE =
    'M5.12 0.75H10.75L15.25 5.25V10.88A4.37 4.37 0 0 1 10.88 15.25H5.12A4.37 4.37 0 0 1 0.75 10.88V5.12A4.37 4.37 0 0 1 5.12 0.75Z';
</script>

<!-- An image only with a name; without one (a decoration beside words that say it) it's hidden
     from screen readers (axe: role-img-alt). -->
<span
  role={rest['aria-label'] ? 'img' : undefined}
  aria-hidden={rest['aria-label'] ? undefined : 'true'}
  class={cn('flex size-4 shrink-0', look, className)}
  data-priority={priority || undefined}
  data-slot="note-mark"
  {...rest}
>
  <svg viewBox="0 0 16 16" class="size-full overflow-visible" aria-hidden="true">
    <defs>
      <mask id="{uid}-page" maskUnits="userSpaceOnUse" x="-2" y="-2" width="20" height="20">
        <path
          d={OUTLINE}
          fill="white"
          stroke="white"
          stroke-width="1.5"
          stroke-linejoin="round"
          vector-effect="non-scaling-stroke"
        />
      </mask>
      <mask id="{uid}-ink" maskUnits="userSpaceOnUse" x="-2" y="-2" width="20" height="20">
        <g fill="none" stroke="white" stroke-linecap="round" stroke-linejoin="round">
          <path d={OUTLINE} stroke-width="1.5" vector-effect="non-scaling-stroke" />
          <path
            d="M10.75 0.75V3.75A1.5 1.5 0 0 0 12.25 5.25H15.25"
            stroke-width="1.125"
            vector-effect="non-scaling-stroke"
          />
          <path
            d="M4.5 5.5H7.5M4.5 8.5H11.5M4.5 11.5H11.5"
            stroke-width="1.125"
            vector-effect="non-scaling-stroke"
          />
        </g>
      </mask>
    </defs>
    <!-- The fill (the class's `fill-*`), under the edge too, as a box's background is -->
    <rect x="-2" y="-2" width="20" height="20" mask="url(#{uid}-page)" />
    <rect x="-2" y="-2" width="20" height="20" fill="currentColor" mask="url(#{uid}-ink)" />
  </svg>
</span>
