<script lang="ts">
  import { createDroppable } from '@dnd-kit/svelte';
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';

  /**
   * A habit category's heading as a drop target (a list's and Only me's too, NATTSBKu): a habit
   * dragged onto it goes into the category (at its start, or at its end when the dragged card's
   * middle is below the heading's), also while it's folded or has no habits yet. Its ID is the
   * key of its habits in the Habits page's drag state (`list:<id>` for a list's).
   */
  let { id, children }: { id: string; children: Snippet<[Attachment<HTMLElement>]> } = $props();

  const droppable = createDroppable({
    get id() {
      return id;
    },
    type: 'habit-category',
    accept: 'habit',
  });
</script>

{@render children(droppable.attach)}
