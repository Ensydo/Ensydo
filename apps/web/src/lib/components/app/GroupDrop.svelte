<script lang="ts">
  import { createDroppable } from '@dnd-kit/svelte';
  import type { Snippet } from 'svelte';
  import { INTO } from '#lib/workspace/drag.js';
  import { foldTogether } from '#lib/motion.svelte.js';

  /**
   * A group of a grouped view (heading and tasks), which tasks can be dropped into: its free
   * space and heading put a task at its end, and an empty group (shown while dragging) takes one.
   */
  let {
    id,
    empty = false,
    bare = false,
    lineEnds = false,
    children,
  }: {
    /** The group's key */
    id: string;
    /** An empty group, shown while a task is dragged */
    empty?: boolean;
    /**
     * It shows no task (the dragged one isn't in it): only then has an empty group its room to drop
     * into. The task dragged into it takes that room at once, in the drag's glide; were it kept
     * until the group has the task in the data, it went in one frame after the drop (2rqOkqIl).
     */
    bare?: boolean;
    /** It ends in an Add a task line (layout.css `data-line-ends`) */
    lineEnds?: boolean;
    children: Snippet;
  } = $props();

  const droppable = createDroppable({
    get id() {
      return INTO + id;
    },
    type: 'section',
    accept: 'task',
    // Tasks inside it win over the group itself.
    collisionPriority: 1,
  });

  /**
   * An empty group showing up as a drag starts folds open, what's below gliding down: it came in
   * one frame, every row below 84 px further down (2glhgme7). The others are there already.
   */
  function emptyIn(node: Element) {
    return empty ? foldTogether(node, undefined, { direction: 'in' }) : { duration: 0 };
  }
</script>

<div
  class={[
    'flow-root rounded-md',
    empty && bare && 'drop-empty pb-2',
    empty && droppable.isDropTarget && 'bg-selection',
  ]}
  data-group-drop={id}
  data-line-ends={lineEnds || undefined}
  in:emptyIn|global
  data-over={(empty && droppable.isDropTarget) || undefined}
  {@attach droppable.attach}
>
  {@render children()}
</div>
