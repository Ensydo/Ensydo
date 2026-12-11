<script lang="ts">
  import { foldBlock } from '#lib/motion.svelte.js';
  import Video from '@lucide/svelte/icons/video';
  import { calendarDot, coversDay, eventTime } from '#lib/calendars.js';
  import { addDays, dayLabel } from '#lib/dates.js';
  import { m } from '#lib/i18n.js';
  import { ROW_TITLE } from '#lib/task-title.js';
  import { cn } from '#lib/utils.js';
  import { startMs, type CalendarEvent } from '#lib/workspace/calendars.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import EventButton from './EventButton.svelte';
  import CalendarDays from '@lucide/svelte/icons/calendar-days';
  import SectionHeader from './SectionHeader.svelte';

  /**
   * The external calendars' events of some days, above the tasks: Today shows one day with a
   * "now" line, Upcoming the next week by day. All-day events come first. Rows and heading are
   * the tasks' own, so the view reads as one list (RySfNIC7).
   */
  let { days }: { days: number } = $props();

  const { nav, calendars, lists } = getWorkspace();
  const today = $derived(nav.today);
  const foldKey = $derived(`schedule:${days === 1 ? 'today' : 'upcoming'}`);
  const folded = $derived(lists.collapsed.current.includes(foldKey));

  let now = $state(Date.now());
  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), 60_000);
    return () => clearInterval(timer);
  });

  const byDay = $derived.by(() => {
    const out: { day: string; chips: CalendarEvent[]; rows: CalendarEvent[] }[] = [];
    for (let i = 0; i < days; i++) {
      const day = addDays(today, i);
      const events = calendars.between(day, addDays(day, 1), (c) => c.inToday);
      out.push({
        day,
        chips: events.filter((e) => coversDay(e, day)),
        rows: events.filter((e) => !coversDay(e, day)),
      });
    }
    return out.filter((d) => d.chips.length || d.rows.length);
  });
  const count = $derived(byDay.reduce((n, d) => n + d.chips.length + d.rows.length, 0));

  const past = (e: CalendarEvent) => !e.allDay && (e.end as number) <= now;
</script>

{#snippet trigger(event: CalendarEvent, day: string)}
  <!-- A row like a task's: a dot where its checkbox would be, the title, the time at its end -->
  <EventButton
    {event}
    {day}
    testid="schedule-event"
    reveal={false}
    class={cn(
      'hover:bg-accent focus-ring flex w-full min-w-0 items-center gap-2.5 rounded-md px-2 pt-(--task-row-pt) pb-(--task-row-pb) text-left',
      past(event) && 'opacity-55',
    )}
  >
    <span class="flex h-(--row-line) w-4 shrink-0 items-center justify-center">
      <span class={cn('size-2 rounded-full', calendarDot(event.calendar.color, event.free))}></span>
    </span>
    <span class={cn('min-w-0 flex-1 truncate', ROW_TITLE, past(event) && 'line-through')}
      >{event.title || m.untitled()}</span
    >
    {#if event.joinUrl}<Video class="text-muted-foreground size-3.5 shrink-0" />{/if}
    <span class="text-muted-foreground shrink-0 pl-2 text-xs tabular-nums"
      >{eventTime(event, day)}</span
    >
  </EventButton>
{/snippet}

{#if count}
  <section aria-label={m.schedule()} data-testid="schedule">
    <!-- The same heading and rows as the tasks' groups below it (RySfNIC7) -->
    <SectionHeader
      section={null}
      label={m.schedule()}
      icon={CalendarDays}
      {count}
      collapsed={folded}
      ontoggle={() => lists.toggleCollapsed(foldKey)}
      testid="schedule-heading"
    />
    {#if !folded}
      <div class="flex flex-col gap-2" in:foldBlock out:foldBlock>
        {#each byDay as d (d.day)}
          <ul>
            {#if days > 1}
              <li class="text-muted-foreground px-2 pt-1 text-xs font-medium">
                {dayLabel(d.day, today)}
              </li>
            {/if}
            {#each d.chips as e (e.key)}
              <li>{@render trigger(e, d.day)}</li>
            {/each}
            {#each d.rows as e, i (e.key)}
              {@const nowBefore =
                d.day === today && startMs(e) > now && (i === 0 || startMs(d.rows[i - 1]!) <= now)}
              {#if nowBefore}
                <!-- Now, between the events before and after it: a line under the titles -->
                <li
                  class="flex h-0 items-center ps-[calc(0.5rem+1rem+0.625rem)] pe-2"
                  aria-hidden="true"
                >
                  <span class="h-0.5 flex-1 rounded-full bg-today"></span>
                </li>
              {/if}
              <li>{@render trigger(e, d.day)}</li>
            {/each}
          </ul>
        {/each}
      </div>
    {/if}
  </section>
{/if}
