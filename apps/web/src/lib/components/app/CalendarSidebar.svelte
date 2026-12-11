<script lang="ts">
  import { CalendarLayers } from '#lib/calendar-layers.svelte.js';
  import { calendarView } from '#lib/calendar-range.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import CalendarLayersMenu from './CalendarLayers.svelte';
  import CalendarMini from './CalendarMini.svelte';

  /**
   * Desktop, the calendar: its part of the sidebar (where Tasks has its lists), as other
   * calendars have it: a small month to go to a day, and what shows, in folding groups. It folds
   * away like the lists (the button at the sidebar's foot, Ctrl/⌘+\), its setting apart from
   * theirs.
   */
  const ws = getWorkspace();
  const layers = new CalendarLayers(ws);
</script>

<div class="flex flex-col gap-4 px-2 pt-1 pb-3" data-testid="calendar-sidebar">
  <div class="px-1">
    <CalendarMini
      anchor={calendarView.anchor || ws.nav.today}
      today={ws.nav.today}
      from={calendarView.from}
      to={calendarView.to}
      onpick={(d) => calendarView.jump?.(d)}
    />
  </div>
  <CalendarLayersMenu {layers} sidebar />
</div>
