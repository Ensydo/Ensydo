<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import type { CalendarEvent } from '#lib/workspace/calendars.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import EventDetails from './LazyEventDetails.svelte';

  /**
   * An external calendar's event that opens its details: in a popover beside it on desktop, in
   * the event sheet on phones (EventSheet, one for the app).
   */
  let {
    event,
    day,
    class: className,
    style,
    testid = 'calendar-event',
    reveal = true,
    children,
  }: {
    event: CalendarEvent;
    day: string;
    class?: string;
    style?: string;
    testid?: string;
    /** It's the calendar's: search's event opens here (Calendars.reveal); not the Schedule's */
    reveal?: boolean;
    children: Snippet;
  } = $props();

  const { shell, calendars, sel, addBar } = getWorkspace();
  let open = $state(false);
  // One details card at a time (vIohy5ee): a task (or a new one) opening closes this, and this
  // opening closes them.
  $effect(() => {
    if (sel.selectedId || addBar.newCard) open = false;
  });
  const opened = (o: boolean) => {
    if (!o) return;
    if (sel.selectedId) sel.selectedId = null;
    if (addBar.newCard) addBar.closeNewCard();
  };
  let trigger = $state<HTMLElement | null>(null);
  // Desktop: a press on the calendar's empty room outside the open card only closes it (a day's
  // empty room made a new task under it too). Any other press (a task, another event, a day's
  // number, a field, the sidebar) closes it and does what it does: opens that.
  $effect(() => {
    if (!open || shell.phone) return;
    let swallowing = false;
    const inside = (t: EventTarget | null) =>
      t instanceof Element &&
      (trigger?.contains(t) ||
        !!t.closest(
          '[data-slot=popover-content], [data-slot$=menu-content], [role=dialog], [role=menu], [role=listbox]',
        ));
    /** The calendar's room where a press makes a new task, not something on it */
    const emptyRoom = (t: EventTarget | null) =>
      t instanceof Element &&
      !!t.closest('[data-cal-drop]') &&
      !t.closest('button, a[href], input, [role=button], [data-task-id]');
    const down = (e: PointerEvent) => {
      if (inside(e.target)) return;
      open = false;
      if (!emptyRoom(e.target)) return;
      e.stopPropagation();
      e.preventDefault();
      swallowing = true;
    };
    window.addEventListener('pointerdown', down, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      // That press's lifting and its click, once the card is gone (until the next press)
      if (!swallowing) return;
      const swallow = (e: Event) => {
        e.stopPropagation();
        e.preventDefault();
        if (e.type === 'click') done();
      };
      const done = () => {
        window.removeEventListener('pointerup', swallow, true);
        window.removeEventListener('click', swallow, true);
        window.removeEventListener('pointerdown', done, true);
        clearTimeout(late);
      };
      window.addEventListener('pointerup', swallow, true);
      window.addEventListener('click', swallow, true);
      window.addEventListener('pointerdown', done, true);
      const late = setTimeout(done, 1000);
    };
  });
  // Desktop: search opened this event (the calendar is at its day now): on its first day (a
  // multi-day one has a part on each), scrolled into sight (the hours open at the morning)
  $effect(() => {
    const r = calendars.reveal;
    if (
      !reveal ||
      shell.phone ||
      !trigger ||
      r?.key !== event.key ||
      r.calendarId !== event.calendar.id ||
      r.day !== day
    )
      return;
    untrack(() => {
      calendars.reveal = null;
      trigger?.scrollIntoView({ block: 'nearest' });
      open = true;
      opened(true);
    });
  });
</script>

{#if shell.phone}
  <button
    type="button"
    class={className}
    {style}
    data-testid={testid}
    onclick={() => (calendars.sheet = { event, day })}
  >
    {@render children()}
  </button>
{:else}
  <Popover.Root bind:open onOpenChange={opened}>
    <Popover.Trigger bind:ref={trigger} class={className} {style} data-testid={testid}>
      {@render children()}
    </Popover.Trigger>
    <Popover.Content class="w-80" align="start">
      <EventDetails
        {event}
        {day}
        onmaketask={() => {
          open = false;
          void calendars.makeTask(event);
        }}
      />
    </Popover.Content>
  </Popover.Root>
{/if}
