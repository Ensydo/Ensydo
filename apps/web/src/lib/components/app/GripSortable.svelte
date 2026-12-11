<script lang="ts">
  import { createSortable } from '@dnd-kit/svelte/sortable';
  import { sortableTransition } from '#lib/drag-motion.svelte.js';
  import { draggableAttrs, gripSensors } from '#lib/dnd.js';
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';

  /**
   * Something sorted by its grip only (phones' Arrange sheet: a list among its area's lists, an
   * area among the areas), inside a DragDropProvider. `children` gets the element's attachment,
   * the grip's, and whether it's being dragged.
   */
  let {
    id,
    index,
    group,
    type,
    children,
  }: {
    id: string;
    index: number;
    /** The group it sorts in (lists: their area) */
    group?: string;
    /** What it is and what it sorts among (`area-list`: a list, as in the sidebar) */
    type: string;
    children: Snippet<[Attachment<HTMLElement>, Attachment<HTMLElement>, boolean]>;
  } = $props();

  // svelte-ignore state_referenced_locally
  const kind = type;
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
    sensors: gripSensors,
    type: kind,
    accept: kind,
  });
  const attach: Attachment<HTMLElement> = (node) => sortable.attach(node);
  const grip: Attachment<HTMLElement> = (node) => draggableAttrs(sortable.attachHandle)(node);
</script>

{@render children(attach, grip, sortable.isDragging)}
