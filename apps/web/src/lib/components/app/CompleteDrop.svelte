<script lang="ts">
  import { createDroppable } from '@dnd-kit/svelte';
  import type { Snippet } from 'svelte';

  /** Where a dragged open task is dropped to check it off: the Completed section or column. */
  let {
    id,
    class: className = '',
    children,
    ...rest
  }: {
    id: string;
    class?: string;
    children: Snippet;
    [attr: `data-${string}`]: unknown;
  } = $props();

  const droppable = createDroppable({
    get id() {
      return id;
    },
    type: 'section',
    accept: 'task',
  });
</script>

<div
  class={[
    'rounded-md transition-colors',
    className,
    droppable.isDropTarget && 'bg-selection ring-state/50 ring-2',
  ]}
  data-testid="complete-drop"
  {...rest}
  {@attach droppable.attach}
>
  {@render children()}
</div>
