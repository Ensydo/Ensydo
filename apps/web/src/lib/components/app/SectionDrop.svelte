<script lang="ts">
  import { createDroppable } from '@dnd-kit/svelte';
  import type { Snippet } from 'svelte';
  import { INTO } from '#lib/workspace/drag.js';

  /** A section's task list, which tasks can be dropped into even when it's empty or collapsed. */
  let {
    /** The section's drag group (see `groupKey`) */
    id,
    active = false,
    flat = false,
    class: className = '',
    children,
  }: {
    id: string;
    /**
     * A task is being dragged: an empty (or folded) section is tall enough to drop into then,
     * reaching down over what follows it, so nothing in the list moves as a drag starts.
     */
    active?: boolean;
    /** Takes no room while empty, though tasks still drop into it: the tasks without a section,
     * none of them, above sections (the outline lines up with the first heading, RI8CBGaz) */
    flat?: boolean;
    class?: string;
    children: Snippet;
  } = $props();

  const droppable = createDroppable({
    get id() {
      return INTO + id;
    },
    type: 'section',
    accept: 'task',
    // Tasks inside it win over the section itself.
    collisionPriority: 1,
  });
</script>

<ul
  role="list"
  class={[
    // (Flat: room to drop into, but over the first heading's top, taking none: whole pixels, as
    // 0.5rem of a 17px text rounds to 9px high but 8px pulled up.)
    'rounded-md',
    flat && !active ? 'h-[8px] -mb-[8px]' : 'min-h-2',
    className,
    active &&
      (flat
        ? 'not-has-[[data-testid=task]]:min-h-[40px] not-has-[[data-testid=task]]:-mb-[40px]'
        : 'not-has-[[data-testid=task]]:-mb-8 not-has-[[data-testid=task]]:min-h-10'),
    droppable.isDropTarget && 'bg-accent/40',
  ]}
  data-testid="section-tasks"
  {@attach droppable.attach}
>
  {@render children()}
</ul>
