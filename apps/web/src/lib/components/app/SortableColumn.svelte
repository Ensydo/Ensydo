<script lang="ts">
  import { createSortable } from '@dnd-kit/svelte/sortable';
  import { sortableTransition } from '#lib/drag-motion.svelte.js';
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { draggableAttrs, wholeElementSensors } from '#lib/dnd.js';

  /**
   * A board column, or a list's section, that can be dragged by its header (given to `children`)
   * to reorder sections.
   */
  let {
    id,
    index,
    button = ':not(*)',
    keyboard = true,
    class: className = '',
    children,
  }: {
    /** The section's ID */
    id: string;
    index: number;
    /** A button inside the handle that drags too (it still clicks when not moved) */
    button?: string;
    /** Space and Enter pick it up (not when the handle is a button they already press) */
    keyboard?: boolean;
    class?: string;
    children: Snippet<[Attachment<HTMLElement>]>;
  } = $props();

  // The header is the handle, but its buttons (the ⋯ menu) must click, not drag; a mouse drag
  // starts after moving 5 px.
  // svelte-ignore state_referenced_locally
  const sensors = wholeElementSensors(button).slice(0, keyboard ? undefined : 1);

  const sortable = createSortable({
    get transition() {
      return sortableTransition();
    },
    sensors,
    get id() {
      return id;
    },
    get index() {
      return index;
    },
    type: 'column',
    accept: 'column',
  });

  let el = $state<HTMLElement>();
  /** Without its handle for a while (a section's heading being named), dnd-kit made the whole
   * element its button (role, tab stop): it's a plain element again once the handle is back. */
  const handle: Attachment<HTMLElement> = (node) => {
    const detach = (keyboard ? draggableAttrs(sortable.attachHandle) : sortable.attachHandle)(node);
    for (const a of [
      'role',
      'tabindex',
      'aria-pressed',
      'aria-grabbed',
      'aria-disabled',
      'aria-roledescription',
      'aria-describedby',
    ])
      el?.removeAttribute(a);
    return detach;
  };
</script>

<div
  bind:this={el}
  class={[className, sortable.isDragging && 'opacity-40']}
  {@attach sortable.attach}
>
  {@render children(handle)}
</div>
