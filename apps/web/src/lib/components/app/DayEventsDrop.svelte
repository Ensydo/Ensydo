<script lang="ts">
  import { createDroppable } from '@dnd-kit/svelte';
  import { headingCollision } from '#lib/list-drop.js';
  import { EVENTS } from '#lib/workspace/drag.js';
  import type { ScheduleDay } from '#lib/workspace/calendars.svelte.js';
  import ScheduleDayRows from './ScheduleDayRows.svelte';

  /**
   * A day's events at the top of its board column (aANPPMy5). They stay where they are; a card let
   * go with the pointer on them goes to the top of the column's tasks, also when the card reaches
   * over the next column's (which the column's own drop, SectionDrop, loses to).
   */
  let { id, day }: { /** The column's drag group */ id: string; day: ScheduleDay } = $props();

  const droppable = createDroppable({
    get id() {
      return EVENTS + id;
    },
    type: 'section',
    accept: 'task',
    collisionDetector: headingCollision,
  });
</script>

<li {@attach droppable.attach}><ScheduleDayRows {day} /></li>
