<script lang="ts">
  import { createDroppable } from '@dnd-kit/svelte';
  import { m } from '#lib/i18n.js';

  /**
   * Above the first category, while a habit is dragged and no habit is without a category: drops
   * it out of all categories (rOSNilLA). Thin, in the room above the first heading, so nothing
   * moves as the drag starts; it also takes the top of that heading.
   */
  let {
    id,
    active,
    shown = true,
  }: {
    id: string;
    /** A habit is dragged: it takes drops */
    active: boolean;
    /** Seen while active (not once the habit is in the group without category, below it) */
    shown?: boolean;
  } = $props();

  const droppable = createDroppable({
    get id() {
      return id;
    },
    get disabled() {
      return !active;
    },
    type: 'habit-category',
    accept: 'habit',
    // Over the heading's top, this wins.
    collisionPriority: 2,
  });
</script>

<div
  class={[
    'pointer-events-none relative -mb-9 h-9 transition-opacity duration-(--motion-fade)',
    active && shown ? 'opacity-100' : 'opacity-0',
  ]}
  data-testid="habit-drop-no-category"
  data-over={droppable.isDropTarget ? '' : undefined}
  aria-hidden={!active || !shown}
  {@attach droppable.attach}
>
  <div
    class={[
      'text-muted-foreground flex h-4 items-center rounded-md border border-dashed px-2 text-xs',
      droppable.isDropTarget && 'border-state text-foreground bg-selection',
    ]}
  >
    {m.habit_drop_no_category()}
  </div>
</div>
