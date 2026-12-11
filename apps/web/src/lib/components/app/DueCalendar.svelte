<script lang="ts">
  import { intlLocale, m } from '#lib/i18n.js';
  import { weekStartsOn } from '#lib/format.svelte.js';
  import { parseDate } from '@internationalized/date';
  import { Calendar as CalendarPrimitive } from 'bits-ui';
  import * as Calendar from '#lib/components/ui/calendar/index.js';
  import { addDays } from '#lib/dates.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { cn } from '#lib/utils.js';
  import { tick as nextTick, untrack } from 'svelte';
  import { tick as buzz } from '#lib/haptics.js';
  import { reducedMotion, MOTION } from '#lib/motion.svelte.js';
  import { CURVES, REST } from '#lib/motion/runtime/plan.js';
  import { play } from '#lib/motion/runtime/play.js';
  import Hourglass from '@lucide/svelte/icons/hourglass';
  import { localDate } from '#lib/dates.js';
  import type { DateValue } from '@internationalized/date';

  /**
   * The date menu's month: the name on the left, the arrows on the right, and days that fill
   * the menu's width. Today's number is in the brand colour, the picked day is filled (on the
   * phone sheet, `large`, a circle as tall as its row). Under the day numbers, one quiet dot marks
   * a day with events in the external calendars; outside the workspace (no context) there are
   * none. With a start and a
   * deadline, the one not being picked is marked too (the start amber, the deadline red with a
   * flag), and the days between them are shaded. The first and last week rows are filled with
   * the neighbouring months' days, quieter but pickable like the rest.
   */
  let {
    value,
    onpick,
    large = false,
    picking = 'start',
    start = null,
    deadline = null,
    through = null,
  }: {
    /** "YYYY-MM-DD" or null */
    value: string | null;
    onpick: (date: string) => void;
    large?: boolean;
    /** Which date `value` is: a deadline is filled red */
    picking?: 'start' | 'deadline';
    /** The task's start and deadline, to mark and shade the span between */
    start?: string | null;
    deadline?: string | null;
    /** A task over several days: its last day, the days from the start to it shaded (vIohy5ee) */
    through?: string | null;
  } = $props();
  const span = $derived(start && deadline && start < deadline ? { start, deadline } : null);
  const days = $derived(start && through && start < through ? { start, through } : null);

  // Outside the workspace there is no context, hence no calendars.
  const ws = getWorkspace();
  const calendars = ws?.calendars;
  const todayIso = $derived(ws?.nav.today ?? localDate());
  /** The month shown: the picked day's, else today's; the circle between the arrows goes back */
  let placeholder = $state<DateValue>(parseDate(untrack(() => value) ?? localDate()));
  /** The days, which slide in from the side of the month they come from */
  let daysBox = $state<HTMLElement | null>(null);
  const monthOf = (d: DateValue) => d.year * 12 + d.month;
  async function toMonth(next: DateValue) {
    // Only another month slides in: a day picked in the shown month moves the placeholder to it
    // too, and that played the slide (2vuEaFFg)
    const dir = monthOf(next) - monthOf(placeholder);
    placeholder = next;
    if (!dir || !daysBox || reducedMotion()) return;
    await nextTick();
    play(daysBox, {
      key: 'month-in',
      kind: 'enter',
      from: { ...REST, opacity: 0, tx: dir > 0 ? 32 : -32 },
      to: REST,
      duration: MOTION.move,
      delay: 0,
      curve: CURVES.out,
    });
  }
  /** A swipe sideways over the days: the next or the previous month */
  let swipe: { x: number; y: number } | null = null;
  function onswipestart(e: TouchEvent) {
    const t = e.touches[0];
    swipe = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : null;
  }
  function onswipeend(e: TouchEvent) {
    const t = e.changedTouches[0];
    if (!swipe || !t) return;
    const dx = t.clientX - swipe.x;
    const dy = t.clientY - swipe.y;
    swipe = null;
    if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    buzz();
    void toMonth(placeholder.add({ months: dx < 0 ? 1 : -1 }));
  }
  const onTodayMonth = $derived(placeholder.toString().slice(0, 7) === todayIso.slice(0, 7));
  const localDay = (ms: number) => {
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };

  /**
   * The days are plain cells, not bits-ui's Calendar.Cell and .Day: two components a day, 42
   * days, were ~70% of the phone's date panel's first frame (380–480 ms at 4× CPU, 6qxV6akX;
   * docs/development.md#a-tap-does-only-its-first-frame). They carry the same attributes, so the
   * Root's keyboard handling (arrows, Enter, Space: `data-bits-day`, `data-value`,
   * `data-outside-visible-months`) and the styles and specs reading them work as before; not
   * bits' per-day ids and `data-focused` (nothing here reads them).
   */
  /** A day's state, on its cell and its button, as bits-ui's Calendar puts them */
  const dayAttrs = (date: DateValue, month: DateValue) => {
    const day = date.toString();
    const outside = date.month !== month.month || date.year !== month.year;
    return {
      'data-value': day,
      'data-type': 'date',
      'data-today': day === todayIso ? '' : undefined,
      'data-outside-month': outside ? '' : undefined,
      // (One month shown: the same days; the Root's arrows skip them.)
      'data-outside-visible-months': outside ? '' : undefined,
      'data-selected': day === value ? '' : undefined,
    };
  };
  /** A day's name for screen readers ("Sunday, December 6, 2026") */
  const dayName = $derived(
    new Intl.DateTimeFormat(intlLocale(), {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }),
  );
  const label = (d: DateValue) => dayName.format(new Date(d.year, d.month - 1, d.day));

  /** The days of the shown weeks with events in the external calendars */
  function busyDays(weeks: { toString(): string }[][]): Record<string, true> {
    const out: Record<string, true> = {};
    const days = weeks.flat().map((d) => d.toString());
    if (!calendars || !days.length) return out;
    const first = days[0]!;
    const last = days.at(-1)!;
    for (const e of calendars.between(first, addDays(last, 1))) {
      // All-day events end on the day after their last (exclusive); timed ones in the last ms.
      const from = e.allDay ? (e.start as string) : localDay(e.start as number);
      const to = e.allDay
        ? addDays(e.end as string, -1)
        : localDay(Math.max(e.start as number, (e.end as number) - 1));
      for (let day = from < first ? first : from; day <= to && day <= last; day = addDays(day, 1))
        out[day] = true;
    }
    return out;
  }
</script>

<CalendarPrimitive.Root
  type="single"
  bind:value={
    () => (value ? parseDate(value) : undefined),
    // The picked day tapped again picks it again (the menu's Today draft is stored so), never
    // unpicks it: that left no day marked while the date stayed (2vuEaFFg)
    (d) => {
      const day = d?.toString() ?? value;
      if (day) onpick(day);
    }
  }
  weekStartsOn={weekStartsOn()}
  weekdayFormat="short"
  disableDaysOutsideMonth={false}
  locale={intlLocale()}
  bind:placeholder={() => placeholder, (next) => void toMonth(next)}
  fixedWeeks
  class="w-full"
>
  {#snippet children({ months, weekdays })}
    {#each months as month (month)}
      {@const busy = busyDays(month.weeks)}
      <div class="flex items-center justify-between">
        <Calendar.Heading
          class={cn('px-0 ps-1 font-semibold tabular-nums', large && 'text-base')}
        />
        <div class="flex items-center">
          <Calendar.PrevButton
            class={cn(
              'text-muted-foreground size-8 rounded-pill [&_svg]:size-4',
              large && 'size-9 [&_svg]:size-4.5',
            )}
          />
          <!-- Back to today's month -->
          <button
            type="button"
            class={cn(
              'hover:bg-accent focus-ring text-muted-foreground flex size-8 items-center justify-center rounded-pill transition-opacity',
              large && 'size-9',
              onTodayMonth && 'opacity-40',
            )}
            aria-label={m.calendar_go_today()}
            data-testid="calendar-today"
            onclick={() => void toMonth(parseDate(todayIso))}
          >
            <span class="size-2.5 rounded-full border-[1.5px] border-current"></span>
          </button>
          <Calendar.NextButton
            class={cn(
              'text-muted-foreground size-8 rounded-pill [&_svg]:size-4',
              large && 'size-9 [&_svg]:size-4.5',
            )}
          />
        </div>
      </div>
      <!-- Swiped sideways for another month; up and down still move the sheet -->
      <!-- svelte-ignore a11y_no_static_element_interactions (a swipe; the arrows page too) -->
      <div
        bind:this={daysBox}
        class="touch-pan-y"
        ontouchstart={onswipestart}
        ontouchend={onswipeend}
        ontouchcancel={() => (swipe = null)}
        data-testid="calendar-days"
      >
        <Calendar.Grid class="mt-2 tabular-nums">
          <Calendar.GridHead>
            <Calendar.GridRow class="grid grid-cols-7 select-none">
              {#each weekdays as weekday, i (i)}
                <Calendar.HeadCell
                  class={cn(
                    'flex h-6 w-auto items-center justify-center text-micro',
                    large && 'text-xs',
                  )}
                >
                  {weekday.slice(0, 2)}
                </Calendar.HeadCell>
              {/each}
            </Calendar.GridRow>
          </Calendar.GridHead>
          <Calendar.GridBody class={cn('flex flex-col gap-0.5', large && 'gap-0')}>
            {#each month.weeks as week (week)}
              <!-- No gap between the days, so the shaded span runs on; a pixel each side keeps them apart. -->
              <Calendar.GridRow class="grid grid-cols-7">
                {#each week as date (date)}
                  {@const day = date.toString()}
                  {@const startMark = picking !== 'start' && day === start && day !== value}
                  {@const deadlineMark =
                    picking !== 'deadline' && day === deadline && day !== value}
                  <td
                    role="gridcell"
                    aria-selected={day === value}
                    aria-disabled="false"
                    {...dayAttrs(date, month.value)}
                    class={cn(
                      'relative px-px text-center',
                      days && day > days.start && day < days.through && 'bg-state/15',
                      days &&
                        day === days.start &&
                        'bg-[linear-gradient(90deg,transparent_50%,color-mix(in_oklab,var(--state)_15%,transparent)_50%)]',
                      days &&
                        day === days.through &&
                        'bg-[linear-gradient(90deg,color-mix(in_oklab,var(--state)_15%,transparent)_50%,transparent_50%)]',
                      span && day > span.start && day < span.deadline && 'bg-destructive-soft',
                      span &&
                        day === span.start &&
                        'bg-[linear-gradient(90deg,transparent_50%,var(--destructive-soft)_50%)]',
                      span &&
                        day === span.deadline &&
                        'bg-[linear-gradient(90deg,var(--destructive-soft)_50%,transparent_50%)]',
                    )}
                    data-mark={startMark ? 'start' : deadlineMark ? 'deadline' : undefined}
                  >
                    <div
                      role="button"
                      aria-label={label(date)}
                      aria-disabled="false"
                      tabindex={date.compare(placeholder) === 0 ? 0 : -1}
                      data-bits-day=""
                      {...dayAttrs(date, month.value)}
                      onclick={() => onpick(day)}
                      class={cn(
                        'focus-ring flex w-full items-center justify-center text-meta leading-none select-none',
                        'data-[outside-month]:not-data-[selected]:text-muted-foreground',
                        // Today: its number in the brand colour, no ring (the user, 2026-12-02)
                        'data-[today]:not-data-[selected]:text-today data-[today]:font-semibold',
                        'data-[selected]:text-state-foreground data-[selected]:font-semibold',
                        picking === 'deadline' && 'data-[selected]:text-white',
                        'data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
                        startMark && 'text-warning font-semibold',
                        deadlineMark && 'text-destructive font-semibold',
                        large
                          ? [
                              // On the phone a circle as tall as the row, drawn behind the number;
                              // the whole cell stays the button.
                              'relative isolate h-9.5 rounded-control text-row',
                              'before:absolute before:inset-y-0 before:left-1/2 before:-z-10 before:aspect-square before:-translate-x-1/2 before:rounded-full',
                              'hover:before:bg-accent data-[selected]:before:bg-state',
                              picking === 'deadline' && 'data-[selected]:before:bg-destructive',
                              startMark &&
                                'before:bg-warning/10 before:ring-warning before:ring-[1.5px] before:ring-inset',
                              deadlineMark &&
                                'before:ring-destructive before:ring-[1.5px] before:ring-inset',
                            ]
                          : [
                              'hover:bg-accent h-9 rounded-control',
                              'data-[selected]:bg-state data-[selected]:hover:bg-state',
                              picking === 'deadline' &&
                                'data-[selected]:bg-destructive data-[selected]:hover:bg-destructive',
                              startMark && 'bg-warning/10 ring-warning ring-[1.5px] ring-inset',
                              deadlineMark && 'ring-destructive ring-[1.5px] ring-inset',
                            ],
                      )}
                    >
                      {date.day}
                    </div>
                    {#if deadlineMark}
                      <Hourglass
                        class="text-destructive pointer-events-none absolute -top-0.5 right-0.5 size-2.5"
                        aria-hidden="true"
                      />
                    {/if}
                    {#if busy[day]}
                      <!-- One quiet dot for a day with events, whichever calendars (the user,
                         2026-12-02); a ring in the page colour keeps it on the filled picked day. -->
                      <span
                        class="pointer-events-none absolute inset-x-0 bottom-[2px] flex justify-center"
                        aria-hidden="true"
                        data-testid="busy-dots"
                      >
                        <span
                          class="ring-background bg-muted-foreground/50 size-1 rounded-full ring-1"
                        ></span>
                      </span>
                    {/if}
                  </td>
                {/each}
              </Calendar.GridRow>
            {/each}
          </Calendar.GridBody>
        </Calendar.Grid>
      </div>
    {/each}
  {/snippet}
</CalendarPrimitive.Root>
