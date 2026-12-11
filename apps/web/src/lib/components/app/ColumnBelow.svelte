<script lang="ts">
  import { createDroppable } from '@dnd-kit/svelte';
  import type { Snippet } from 'svelte';

  /**
   * The empty space below a board column: a card dropped there goes to the column's end. Its ID
   * is `below:<column>`, which MainApp's drag handlers turn into a move to that column. At its
   * top, the column's New task (ColumnAdd, `children`).
   */
  let {
    id,
    onover,
    children,
  }: {
    /** The column's drag group */
    id: string;
    /** Whether a card is over it, so the column can show as the drop target */
    onover: (over: boolean) => void;
    children?: Snippet;
  } = $props();

  const droppable = createDroppable({
    get id() {
      return `below:${id}`;
    },
    type: 'section',
    accept: 'task',
  });

  $effect(() => {
    onover(droppable.isDropTarget);
  });
</script>

<!-- (Desktop: none under a full column, which runs down to the window's bottom, crtxoBjt.) -->
<div class="flex-1 max-sm:min-h-2" data-testid="column-below" {@attach droppable.attach}>
  {@render children?.()}
</div>
