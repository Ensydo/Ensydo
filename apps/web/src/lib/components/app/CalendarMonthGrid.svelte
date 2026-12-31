<script lang="ts">
  import { TextButton } from '#lib/components/ui/text-button/index.js';
  import { ticked } from '#lib/motion.svelte.js';
  import { onActivate } from '#lib/activate.js';
  import { spanBars } from '#lib/calendar-layout.js';
  import { addDays, fullDate } from '#lib/dates.js';
  import { calendarDot } from '#lib/calendars.js';
  import { intlLocale, m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import EventButton from './EventButton.svelte';
  import TaskCheckbox from './TaskCheckbox.svelte';
  import type { Timed, Untimed, CalendarPage, Bits } from '#lib/calendar-page/view.svelte.js';
  import type { CalendarPlacing } from '#lib/calendar-page/place.svelte.js';

  /** The desktop month (CalendarPage); a month beside it while it slides in isn't `main` (CalendarPager). */
  let {
    cal,
    place,
    bits,
    anchor: anchorProp,
    main = true,
  }: {
    cal: CalendarPage;
    place: CalendarPlacing;
    bits: Bits;
    anchor?: string;
    main?: boolean;
  } = $props();
  const anchor = $derived(anchorProp ?? cal.anchor);
  const mdays = $derived(cal.daysFor(anchor));
</script>

<!-- ============ Desktop month ============ -->

{#snippet monthGrid()}
  {@const weeks = Array.from({ length: mdays.length / 7 }, (_, w) => mdays.slice(w * 7, w * 7 + 7))}
  <!-- Every week as tall as the others, whatever its days hold (vIohy5ee; they shared the height
       by what they held before, JzEIUm07), with as many lines as a day has room for and "n more"
       taking the last one when it has more (no "17 more" under empty room). -->
  <!-- In rem (the app's root is 17 px): a week's height less its border, the day's number
       (1.625rem) and padding, then 1.25rem and a 1 px gap a line (the bars' lines too). -->
  {@const rem =
    typeof document === 'undefined'
      ? 16
      : parseFloat(getComputedStyle(document.documentElement).fontSize) || 16}
  {@const rowH = cal.deskMonthRows / Math.max(1, weeks.length)}
  {@const SLOTS = Math.max(
    2,
    // (A line is drawn on whole pixels: 1.25rem at 17 px is 21 px, not 21.25)
    Math.floor((rowH - 1 - 1.875 * rem) / (Math.round(1.25 * rem) + 1)),
  )}
  <div class="flex min-h-0 flex-1 flex-col" data-testid="calendar-month">
    <div class="grid grid-cols-7">
      {#each weeks[0] ?? [] as d (d)}
        <div class="text-muted-foreground px-2.5 pb-1.5 text-xs">
          {new Date(`${d}T12:00`).toLocaleDateString(intlLocale(), { weekday: 'short' })}
        </div>
      {/each}
    </div>
    <div
      class={cn('grid min-h-0 flex-1 auto-rows-fr', 'border-t border-(--cal-line)')}
      {@attach (el) => {
        if (!main) return;
        const ro = new ResizeObserver(() => (cal.deskMonthRows = el.clientHeight));
        ro.observe(el);
        return () => ro.disconnect();
      }}
    >
      {#each weeks as week (week[0])}
        {@const bars = spanBars(cal.spans, week)}
        {@const lines = Math.min(
          SLOTS - 1,
          bars.reduce((x, b) => Math.max(x, b.line + 1), 0),
        )}
        <!-- A new task dragged over days takes a line of its own under the bars, and its days'
             items move down below it (vIohy5ee: it covered them) -->
        {@const draft = place.draftSpan
          ? (spanBars(
              [{ key: 'draft', from: place.draftSpan.from, to: addDays(place.draftSpan.to, 1) }],
              week,
            )[0] ?? null)
          : null}
        <div
          class={cn('relative grid min-h-0 grid-cols-7', 'border-b border-(--cal-line)')}
          data-testid="calendar-month-week"
          style="grid-template-rows: 1.625rem {lines + (draft ? 1 : 0)
            ? `repeat(${lines + (draft ? 1 : 0)}, calc(1.25rem + 1px))`
            : ''} minmax(0, 1fr)"
        >
          {#each week as day, i (day)}
            {@const slot = cal.byDay.get(day)}
            {@const items = [
              ...(slot?.untimed ?? []).map((u) => ({ key: u.key, u, t: null as Timed | null })),
              ...[...(slot?.timed ?? [])]
                .sort((a, b) => a.start - b.start)
                .map((t) => ({ key: t.key, u: null as Untimed | null, t })),
            ]}
            {@const hiddenBars = bars.filter(
              (b) => b.line >= lines && b.start <= i && b.end >= i,
            ).length}
            <!-- Its items start under the bars over this day, not under the week's lowest: a
                 bar on Monday doesn't push Friday's down -->
            {@const drafted = !!draft && draft.start <= i && draft.end >= i}
            {@const own = drafted
              ? lines + 1
              : Math.min(
                  lines,
                  bars.reduce(
                    (x, b) => (b.start <= i && b.end >= i ? Math.max(x, b.line + 1) : x),
                    0,
                  ),
                )}
            {@const room = Math.max(0, SLOTS - own)}
            {@const shown = items.length > room ? Math.max(0, room - 1) : room}
            {@const other = day.slice(0, 7) !== anchor.slice(0, 7)}
            {@const target = place.dropHere({ kind: 'day', day }) && place.drag}
            <!-- svelte-ignore a11y_no_static_element_interactions (a click on its empty room makes a
                 task that day, dragged over more days one due on the last; keys add with T) -->
            <div
              class={cn(
                'flex min-h-0 min-w-0 flex-col gap-px overflow-hidden p-0.5',
                i > 0 && 'border-l border-(--cal-line)',
                other && 'bg-muted/40',
                target && 'bg-accent',
              )}
              style="grid-row: 1 / -1; grid-column: {i +
                1}; padding-top: calc(1.625rem + {own} * (1.25rem + 1px))"
              data-cal-drop="day"
              data-day={day}
              data-testid="calendar-month-day"
              data-probe="cal-month:{day}"
              onpointerdown={(e) => place.startSpanning(e, day)}
            >
              {#each items.slice(0, shown) as it (it.key)}
                {#if it.u}
                  {@render bits.untimedChip(it.u)}
                {:else if it.t?.kind === 'event'}
                  {@const e = it.t.event}
                  <EventButton
                    event={e}
                    {day}
                    class={cn(
                      'hover:bg-accent flex w-full min-w-0 items-center gap-1.5 rounded-item px-1.5 text-left text-xs leading-5',
                      cal.declined(e) && 'line-through opacity-55',
                    )}
                  >
                    <!-- The dot in a checkbox's box: centred under the tasks' checkboxes -->
                    <span class="flex size-3.5 shrink-0 items-center justify-center"
                      ><span
                        class={cn('size-2 rounded-full', calendarDot(e.calendar.color, e.free))}
                      ></span></span
                    >
                    <span class="text-muted-foreground shrink-0 tabular-nums"
                      >{cal.timeOf(it.t.start)}</span
                    >
                    <span class="truncate">{e.title || m.untitled()}</span>
                  </EventButton>
                {:else if it.t?.kind === 'task'}
                  {@const t = it.t.task}
                  <!-- svelte-ignore a11y_no_static_element_interactions (the pointer drags it; keys open the
                       task on its title, the button inside) -->
                  <div
                    class={cn(
                      'hover:bg-accent flex min-w-0 items-center gap-1.5 rounded-item px-1.5 text-xs leading-5 select-none pointer-fine:cursor-pointer focus-ring-within-inset',
                      place.drag?.task.id === t.id && place.drag.moved && 'opacity-30',
                    )}
                    data-testid="calendar-task"
                    data-task-id={t.id}
                    onpointerdown={(e) => place.grab(e, t, 'move')}
                  >
                    <TaskCheckbox
                      checked={ticked(t)}
                      onchange={(c) => void cal.act.toggle(t, c)}
                      class={cn('size-3.5', cal.taskCheck(t, false))}
                      aria-label={t.title}
                    />
                    <span class="text-muted-foreground shrink-0 tabular-nums"
                      >{cal.timeOf(it.t.start)}</span
                    >
                    <span
                      class={cn(
                        'truncate outline-none',
                        t.completedAt && 'text-muted-foreground line-through',
                      )}
                      role="button"
                      tabindex="0"
                      data-open
                      data-focus-in
                      onkeydown={onActivate(() => cal.sel.open(t.id))}
                      >{t.title || m.untitled()}</span
                    >
                  </div>
                {/if}
              {/each}
              <!-- Pressed, then let go: at the day's end both times, where the new task goes -->
              {#if place.pressDay === day || (place.newAt?.day === day && place.newAt.start === null && !place.draftSpan)}{@render bits.newGhost()}{/if}
              {#if target}{@render bits.dropGhost(target.task.title || m.untitled())}{/if}
              {#if items.length - shown + hiddenBars > 0}
                <TextButton
                  class="self-start px-1.5"
                  data-testid="calendar-more"
                  onclick={() => {
                    cal.anchor = day;
                    cal.rangePref.show('day');
                  }}>{m.calendar_more({ count: items.length - shown + hiddenBars })}</TextButton
                >
              {/if}
            </div>
            <div
              class="pointer-events-none flex items-center justify-between px-1.5 pt-1"
              style="grid-row: 1; grid-column: {i + 1}"
            >
              <button
                type="button"
                class={cn(
                  'pointer-events-auto rounded-full px-1.5 text-xs font-semibold tabular-nums hover:underline',
                  day === cal.today && 'bg-today text-white',
                  other && day !== cal.today && 'text-subtle-foreground',
                )}
                aria-label={fullDate(day)}
                aria-current={day === cal.today ? 'date' : undefined}
                data-testid="calendar-month-date"
                data-day={day}
                onclick={() => {
                  cal.anchor = day;
                  cal.rangePref.show('day');
                }}>{Number(day.slice(8))}</button
              >
              <span class="pointer-events-auto">{@render bits.habitDots(day)}</span>
            </div>
          {/each}
          <!-- A new task over days, outlined across them (its card points at its start) -->
          {#if draft}
            {@const b = draft}
            <div
              class="border-state bg-selection pointer-events-none flex min-w-0 items-center rounded-item border-2 px-1.5 text-xs leading-event font-medium"
              style="grid-row: {lines + 2}; grid-column: {b.start + 1} / {b.end +
                2}; margin: 0 3px; z-index: 2; align-self: start; height: 1.25rem"
              {@attach !b.cutStart ? place.anchorNewCard : undefined}
              data-testid="calendar-draft"
            >
              <span class="truncate">{m.calendar_new_task()}</span>
            </div>
          {/if}
          {#each bars.filter((b) => b.line < lines) as b (b.span.key)}
            {@render bits.spanBar(
              b.span,
              week[b.start]!,
              b.cutStart,
              b.cutEnd,
              `grid-row: ${b.line + 2}; grid-column: ${b.start + 1} / ${b.end + 2}; margin: 0 3px; z-index: 1; align-self: start; height: 1.25rem`,
            )}
          {/each}
        </div>
      {/each}
    </div>
  </div>
{/snippet}

{@render monthGrid()}
