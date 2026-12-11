<script lang="ts" module>
  import { wholeElementSensors } from '#lib/dnd.js';

  const wholeRowSensors = wholeElementSensors('[data-testid=task-title]');
</script>

<script lang="ts">
  import { createSortable } from '@dnd-kit/svelte/sortable';
  import { sortableTransition } from '#lib/drag-motion.svelte.js';
  import { onMount } from 'svelte';

  /**
   * A row's dnd-kit sortable, made when SortableTaskRow lets it (after the frame its list came
   * in): hands it over with `onready`, and takes it back when it goes.
   */
  let {
    id,
    index,
    group,
    flip,
    onready,
  }: {
    id: string;
    index: number;
    group: string;
    flip: boolean;
    onready: (sortable: ReturnType<typeof createSortable> | null) => void;
  } = $props();

  const sortable = createSortable({
    get transition() {
      return flip ? null : sortableTransition();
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
    sensors: wholeRowSensors,
    type: 'task',
    accept: 'task',
  });
  // Read once now, before its effects run: @dnd-kit/svelte (createDeepSignal) only watches what
  // was read by then, and the row reads these later, once it gets the sortable.
  void sortable.isDragging;
  void sortable.isDropping;
  onMount(() => {
    onready(sortable);
    return () => onready(null);
  });
</script>
