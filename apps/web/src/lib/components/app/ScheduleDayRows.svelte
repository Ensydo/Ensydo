<script lang="ts">
  import Video from '@lucide/svelte/icons/video';
  import { calendarDot, eventTime } from '#lib/calendars.js';
  import { dayLabel } from '#lib/dates.js';
  import { m } from '#lib/i18n.js';
  import { ROW_TITLE } from '#lib/task-title.js';
  import { cn } from '#lib/utils.js';
  import {
    startMs,
    type CalendarEvent,
    type ScheduleDay,
  } from '#lib/workspace/calendars.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import EventButton from './EventButton.svelte';

  /**
   * A day's calendar events as rows like the tasks' (RySfNIC7): the all-day ones first, today's
   * with a "now" line between the past and the coming. In the Schedule (ScheduleBlock, a board's
   * ScheduleColumn), and under the day's heading in Upcoming by date (6zRmgfRH) and on boards by
   * date. On a board with Cards they're cards as the tasks are: the calendar's colour a bar, the
   * time under the title.
   */
  let { day: d, label = false }: { day: ScheduleDay; label?: boolean } = $props();

  const { nav, model } = getWorkspace();
  const today = $derived(nav.today);
  const card = $derived(!!nav.board && model.boardCards);

  let now = $state(Date.now());
  // Only today's rows have a "now" to move: one clock, not one per day of the week.
  $effect(() => {
    if (d.day !== today) return;
    const timer = setInterval(() => (now = Date.now()), 60_000);
    return () => clearInterval(timer);
  });

  const past = (e: CalendarEvent) => !e.allDay && (e.end as number) <= now;
</script>

{#snippet time(event: CalendarEvent, day: string)}
  <span class="text-muted-foreground block text-xs tabular-nums"
    >{eventTime(event, day, today)}</span
  >
{/snippet}

{#snippet call(event: CalendarEvent)}
  {#if event.joinUrl}<Video class="text-muted-foreground size-3.5 shrink-0 self-center" />{/if}
{/snippet}

{#snippet trigger(event: CalendarEvent, day: string)}
  <!-- A row like a task's: a dot where its checkbox would be, the title, the time at its end -->
  <EventButton
    {event}
    {day}
    testid="schedule-event"
    reveal={false}
    class={cn(
      'hover:bg-accent focus-ring flex w-full min-w-0 gap-2.5 rounded-md px-2 pt-(--task-row-pt) pb-(--task-row-pb) text-left',
      !card && 'items-center',
      past(event) && 'opacity-55',
    )}
  >
    {#if card}
      <span class={cn('w-1 shrink-0 rounded-full', calendarDot(event.calendar.color, event.free))}
      ></span>
      <span class="min-w-0 flex-1">
        <span class={cn('line-clamp-2', ROW_TITLE, past(event) && 'line-through')}
          >{event.title || m.untitled()}</span
        >
        {@render time(event, day)}
      </span>
      {@render call(event)}
    {:else}
      <span class="flex h-(--row-line) w-4 shrink-0 items-center justify-center">
        <span class={cn('size-2 rounded-full', calendarDot(event.calendar.color, event.free))}
        ></span>
      </span>
      <span class={cn('min-w-0 flex-1 truncate', ROW_TITLE, past(event) && 'line-through')}
        >{event.title || m.untitled()}</span
      >
      {@render call(event)}
      <span class="shrink-0 pl-2">{@render time(event, day)}</span>
    {/if}
  </EventButton>
{/snippet}

<ul data-testid="schedule-day" data-day={d.day}>
  {#if label}
    <li class="text-muted-foreground px-2 pt-1 text-xs font-medium">
      {dayLabel(d.day, today)}
    </li>
  {/if}
  {#each d.chips as e (e.key)}
    <li data-side-card={card || undefined}>{@render trigger(e, d.day)}</li>
  {/each}
  {#each d.rows as e, i (e.key)}
    {@const nowBefore =
      d.day === today && startMs(e) > now && (i === 0 || startMs(d.rows[i - 1]!) <= now)}
    {#if nowBefore}
      <!-- Now, between the events before and after it: a line under the titles (laid out as a
           row: its padding, the dot's place and the gap before the title) -->
      <li
        class={cn('flex items-center gap-2.5', card ? 'mb-1.5 px-1' : 'h-0 px-2')}
        aria-hidden="true"
      >
        {#if !card}<span class="w-4 shrink-0"></span>{/if}
        <span class="h-0.5 flex-1 rounded-full bg-today"></span>
      </li>
    {/if}
    <li data-side-card={card || undefined}>{@render trigger(e, d.day)}</li>
  {/each}
</ul>
