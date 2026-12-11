<script lang="ts" module>
  import { wholeElementSensors } from '#lib/dnd.js';

  /** Dragged by the whole row; its other controls (⋯) still click. */
  const sensors = wholeElementSensors('[data-sidebar=menu-button]');
</script>

<script lang="ts">
  import { createSortable } from '@dnd-kit/svelte/sortable';
  import { sortableTransition } from '#lib/drag-motion.svelte.js';
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';

  /**
   * Areas: a sidebar list that sorts among its area's lists and moves into another area (lists
   * don't go inside lists any more), inside a DragDropProvider.
   */
  let {
    id,
    index,
    group,
    children,
  }: {
    id: string;
    index: number;
    /** The area it's shown in (its ID, or DEFAULT_AREA / SHARED_WITH_YOU) */
    group: string;
    /** The row's attachment, and whether it's being dragged */
    children: Snippet<[Attachment<HTMLElement>, boolean]>;
  } = $props();

  const sortable = createSortable({
    get transition() {
      return sortableTransition();
    },
    get id() {
      return id;
    },
    get index() {
      return index;
    },
    get group() {
      return group;
    },
    sensors,
    type: 'area-list',
    accept: 'area-list',
  });
  const attach: Attachment<HTMLElement> = (node) => sortable.attach(node);
</script>

{@render children(attach, sortable.isDragging)}
