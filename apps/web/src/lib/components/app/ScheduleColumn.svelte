<script lang="ts">
  import CalendarDays from '@lucide/svelte/icons/calendar-days';
  import { columnRoom } from '#lib/column-room.js';
  import { m } from '#lib/i18n.js';
  import { drawnUntilAway } from '#lib/near.js';
  import { scrollFade } from '#lib/scroll-fade.js';
  import { eventCount, type ScheduleDay } from '#lib/workspace/calendars.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ScheduleDayRows from './ScheduleDayRows.svelte';
  import SectionHeader from './SectionHeader.svelte';

  /**
   * The events of Today's or Upcoming's board as its first column, built as its other columns are
   * (BoardColumn, ListHabits' `column`; aANPPMy5). By date there's none: each day's are at the top
   * of its own column. Nothing is dropped into it.
   */
  let {
    days,
    class: className = '',
  }: {
    days: ScheduleDay[];
    /** The column's slot */
    class?: string;
  } = $props();

  const { nav, shell } = getWorkspace();
</script>

<div class={className}>
  <section
    class="relative flex min-h-0 flex-col rounded-control p-1"
    aria-label={m.schedule()}
    data-board-column
    data-testid="schedule"
  >
    <SectionHeader
      section={null}
      label={m.schedule()}
      icon={CalendarDays}
      iconClass="text-muted-foreground"
      count={eventCount(days)}
      collapsed={false}
      horizontal
      testid="schedule-heading"
    />
    <!-- Room around the rows inside the scroller, as in BoardColumn; drawn in full from its first
         frame, as there. -->
    <div
      class="-mx-1 -mt-1 min-h-0 overflow-x-hidden overflow-y-auto px-1 pt-1 scrollbar-gutter-stable"
      data-column-scroll
      {@attach scrollFade}
      {@attach drawnUntilAway}
      {@attach shell.phone ? columnRoom : undefined}
    >
      <div class="flex flex-col gap-2">
        {#each days as d (d.day)}
          <ScheduleDayRows day={d} label={days.length > 1 || d.day !== nav.today} />
        {/each}
      </div>
    </div>
  </section>
</div>
