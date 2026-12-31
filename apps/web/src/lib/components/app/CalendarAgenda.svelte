<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import { ticked } from '#lib/motion.svelte.js';
  import { eventTint } from '#lib/calendars.js';
  import { addDays } from '#lib/dates.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import EventButton from './EventButton.svelte';
  import TaskCheckbox from './TaskCheckbox.svelte';
  import type { CalendarPage, Bits } from '#lib/calendar-page/view.svelte.js';
  import type { CalendarPlacing } from '#lib/calendar-page/place.svelte.js';

  /** Schedule (CalendarPage): the days ahead as a list, phones' and the desktop's (vIohy5ee). */
  let { cal, place, bits }: { cal: CalendarPage; place: CalendarPlacing; bits: Bits } = $props();
</script>

<!-- The time column once anything in the list is timed, on every day: the checkboxes line up
     from day to day (vIohy5ee; was per day, A19). A list of untimed rows only has no gutter. -->
{#snippet agendaRow(day: string, r: ReturnType<typeof cal.agendaOf>[number], timed: boolean)}
  <div
    class={cn(
      'grid min-h-11 items-center gap-2',
      timed ? 'grid-cols-[3.25rem_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)]',
    )}
  >
    {#if timed}
      <span class="text-muted-foreground pr-1 text-right text-xs tabular-nums">
        {#if r.kind === 'timed' || r.kind === 'gap'}{cal.timeOf(
            r.kind === 'gap' ? r.start : r.item.start,
          )}{/if}
      </span>
    {/if}
    {#if r.kind === 'span'}{#if r.span.task}
        <!-- A task over several days: on each of them, as a task of the day -->
        {@render bits.untimedChip({ kind: 'task', key: r.key, task: r.span.task }, 'md')}
      {:else if r.span.event}
        <EventButton
          event={r.span.event}
          {day}
          class={cn(
            'flex min-h-10 w-full min-w-0 items-center rounded-item px-3 text-left',
            eventTint(r.span.event.calendar.color, r.span.event.free),
          )}
        >
          <span class="truncate text-row">{r.span.event.title || m.untitled()}</span>
        </EventButton>{/if}
    {:else if r.kind === 'untimed'}
      {@render bits.untimedChip(r.item, 'md')}
    {:else if r.kind === 'gap'}
      <button
        type="button"
        class="text-muted-foreground flex min-h-9 items-center gap-2 rounded-control bg-[repeating-linear-gradient(135deg,transparent_0_6px,color-mix(in_oklab,var(--foreground)_5%,transparent)_6px_12px)] px-3 text-left text-sm"
        data-testid="calendar-gap"
        onclick={() => {
          // Desktop: a new task there; phones: To schedule's sheet for it
          if (!cal.phone) return place.newTask(day, r.start, null);
          place.slot = { day, start: r.start };
          place.planSheet = true;
        }}><Plus class="size-4" />{m.calendar_free_until({ time: cal.timeOf(r.end) })}</button
      >
    {:else if r.item.kind === 'event'}
      {@const e = r.item.event}
      <EventButton
        event={e}
        {day}
        class={cn(
          'flex min-h-11 w-full min-w-0 flex-col justify-center rounded-item px-3 text-left',
          eventTint(e.calendar.color, e.free),
        )}
      >
        <span class="truncate text-row">{e.title || m.untitled()}</span>
        <span class="text-xs opacity-75">{cal.span(r.item)}</span>
      </EventButton>
    {:else}
      {@const t = r.item.task}
      <!-- In its list's colour, as an event in its calendar's (vIohy5ee) -->
      <div
        class={cn('flex min-h-11 min-w-0 items-center gap-3 rounded-item px-3', cal.taskTint(t))}
        data-testid="calendar-task"
      >
        <TaskCheckbox
          mark={t.lookOnly}
          checked={ticked(t)}
          onchange={(c) => void cal.act.toggle(t, c)}
          class={cn('size-5', cal.taskCheck(t))}
          aria-label={t.title}
        />
        <button
          type="button"
          class="flex min-w-0 flex-1 flex-col text-left"
          onclick={() => cal.sel.open(t.id)}
        >
          <span class={cn('truncate text-row', t.completedAt && 'line-through opacity-75')}
            >{t.title || m.untitled()}</span
          >
          <!-- A time but no duration: the time beside it says it all (b8gk8pjh). -->
          {#if !r.item.point}<span class="text-xs opacity-75"
              >{cal.hoursText(r.item.end - r.item.start)}</span
            >{/if}
        </button>
      </div>
    {/if}
  </div>
{/snippet}

{#snippet agenda(list: string[])}
  {@const timed = list.some((d) =>
    cal.agendaOf(d).some((r) => r.kind === 'timed' || r.kind === 'gap'),
  )}
  <!-- The days set apart by a hairline -->
  <div
    class={cn('flex flex-col', cal.phone ? 'pb-40' : 'mx-auto w-full max-w-3xl pb-10')}
    data-testid="calendar-agenda"
  >
    {#each list as day, i (day)}
      {@const rows = cal.agendaOf(day)}
      <!-- Calm: an empty day only shows when it's today. -->
      {#if rows.length || day === cal.today}
        {@const booked =
          cal.plan.on && day >= cal.today && day < addDays(cal.today, 3) ? cal.bookedOn(day) : null}
        <!-- + held over a day's heading or items puts the new task on that day. -->
        <div
          class={cn(
            'rounded-control',
            i > 0 && 'border-t border-(--cal-line)',
            place.plusAt?.day === day && 'ring-state bg-selection ring-2 ring-inset',
          )}
          data-cal-drop="day"
          data-day={day}
          data-testid="calendar-agenda-day"
          data-probe="cal-agenda:{day}"
        >
          <h3
            class={cn(
              'sticky top-0 z-10 flex items-center justify-between gap-2 px-4 pt-3.5 pb-1 text-sm font-semibold',
              'bg-background',
              day === cal.today ? 'text-today' : 'text-foreground',
              place.plusAt?.day === day && 'bg-transparent',
            )}
          >
            <span class="truncate">{cal.dayHeading(day)}</span>
            {#if booked !== null}
              <span class="text-muted-foreground text-xs font-normal tabular-nums"
                >{booked
                  ? m.calendar_booked({ time: cal.hoursText(booked) })
                  : m.calendar_free()}</span
              >
            {:else}
              {@render bits.habitDots(day)}
            {/if}
          </h3>
          <!-- A little air between the rows: their colours don't run into each other -->
          <div class={cn('flex flex-col gap-1', timed ? 'px-2' : 'px-1')}>
            {#each rows as r (r.key)}
              {@render agendaRow(day, r, timed)}
            {:else}
              <p class="text-muted-foreground py-2 pl-3 text-sm">{m.calendar_nothing()}</p>
            {/each}
          </div>
        </div>
      {/if}
    {/each}
  </div>
{/snippet}

{@render agenda(cal.days)}
