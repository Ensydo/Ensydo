<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import BottomSheet from './BottomSheet.svelte';
  import EventDetails from './LazyEventDetails.svelte';

  /** Phones: an external calendar's event, opened from the Schedule or the calendar view. */
  const { calendars } = getWorkspace();
  let shown = $state(calendars.sheet);
  $effect(() => {
    // Keep showing the last one while the sheet slides away.
    if (calendars.sheet) shown = calendars.sheet;
  });
</script>

<BottomSheet
  bind:open={() => !!calendars.sheet, (o) => !o && (calendars.sheet = null)}
  label={m.event_details()}
  testid="event-sheet"
>
  {#if shown}
    <div class="px-5 pt-2 pb-[calc(env(safe-area-inset-bottom)+1.25rem)]">
      <EventDetails
        event={shown.event}
        day={shown.day}
        onmaketask={() => {
          const event = shown!.event;
          calendars.sheet = null;
          void calendars.makeTask(event);
        }}
      />
    </div>
  {/if}
</BottomSheet>
