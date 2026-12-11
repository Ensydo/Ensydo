<script lang="ts" module>
  import { wholeElementSensors } from '#lib/dnd.js';

  /**
   * A habit is dragged by its whole card or row; its check and days still click. No keyboard
   * sensor: Enter and Space on a card open its details.
   */
  const sensors = wholeElementSensors(':not(*)').slice(0, 1);
</script>

<script lang="ts">
  import { createSortable } from '@dnd-kit/svelte/sortable';
  import { drop } from '#lib/drag-motion.svelte.js';
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';

  /**
   * Makes a habit sortable on the Habits page: within its group (a category, the user's own without
   * one, a list's) and into any other (NATTSBKu: into another list it's moved, HabitUi.dropInto).
   */
  let {
    id,
    index,
    group,
    source = null,
    children,
  }: {
    id: string;
    index: number;
    /** Its category's ID, or '' without one; `list:<id>` in a list */
    group: string;
    /** The habit being dragged, while one is */
    source?: string | null;
    /** The attachment, and whether it's the placeholder of the habit being dragged */
    children: Snippet<[Attachment<HTMLElement>, boolean]>;
  } = $props();

  // The habits making room glide by the Habits page's own FLIP (HabitsPage), not dnd-kit's. Not
  // `transition: null`: the Svelte adapter spreads it over dnd-kit's default (250 ms), so dnd-kit
  // played its own glide over the page's, from its droppable shapes, which are stale while cards
  // move (a card restarted from a column away, rJNXoPhD). A glide of 0 ms is no glide.
  const sortable = createSortable({
    transition: { duration: 0 },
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
    type: 'habit',
    accept: 'habit',
  });
</script>

<!-- The placeholder (faded; a copy follows the pointer) also while the copy lands on it, and from
     the first frame when it's shown anew (dragged into another category: a new card, which dnd-kit
     takes as the dragged one a frame late). -->
{@render children(
  sortable.attach,
  sortable.isDragging || (sortable.isDropping && drop.landed !== id) || source === id,
)}
