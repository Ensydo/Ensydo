<script lang="ts">
  import { createDroppable } from '@dnd-kit/svelte';
  import { headingCollision } from '#lib/list-drop.js';
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';

  /** An area's heading in the sidebar: a list dropped on it goes to the end of that area. */
  let { id, children }: { id: string; children: Snippet<[Attachment<HTMLElement>, boolean]> } =
    $props();

  const droppable = createDroppable({
    get id() {
      return id;
    },
    type: 'area',
    accept: 'area-list',
    collisionDetector: headingCollision,
  });
  const attach: Attachment<HTMLElement> = (node) => droppable.attach(node);
</script>

{@render children(attach, droppable.isDropTarget)}
