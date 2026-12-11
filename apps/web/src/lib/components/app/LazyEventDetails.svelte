<script module lang="ts">
  import { part } from '#lib/lazy.svelte.js';

  /** The event card (EventDetails): loaded apart from the start, in the idle prefetch or on open */
  const eventDetailsPart = part(() => import('./EventDetails.svelte'));
</script>

<script lang="ts">
  import type { CalendarEvent } from '#lib/workspace/calendars.svelte.js';
  import Lazy from './Lazy.svelte';

  /** An external calendar's event card (EventDetails), loaded on its own (Rv6Ratd8) */
  let { event, day, onmaketask }: { event: CalendarEvent; day: string; onmaketask: () => void } =
    $props();
</script>

<Lazy part={eventDetailsPart}>
  {#snippet children(EventDetails)}
    <EventDetails {event} {day} {onmaketask} />
  {/snippet}
</Lazy>
