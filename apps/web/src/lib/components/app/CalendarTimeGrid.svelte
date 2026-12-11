<script lang="ts">
  import { ticked } from '#lib/motion.svelte.js';
  import Video from '@lucide/svelte/icons/video';
  import { onActivate } from '#lib/activate.js';
  import { placeBlocks, spanBars } from '#lib/calendar-layout.js';
  import { eventTint } from '#lib/calendars.js';
  import { intlLocale, m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import EventButton from './EventButton.svelte';
  import TaskCheckbox from './TaskCheckbox.svelte';
  import type { CalendarPage, Bits } from '#lib/calendar-page/view.svelte.js';
  import type { CalendarPlacing } from '#lib/calendar-page/place.svelte.js';

  import { pinchZoom } from '#lib/calendar-page/zoom.js';
  import { viewInset } from '#lib/glass.js';

  /**
   * The days by the hour (CalendarPage): desktop day and week, phones' day, 3 days and week. A
   * page beside the one shown (CalendarPager) gets its own `days` and isn't `main`: it scrolls to
   * where the shown one is and is only looked at while it slides in.
   */
  let {
    cal,
    place,
    bits,
    days: daysProp,
    main = true,
  }: {
    cal: CalendarPage;
    place: CalendarPlacing;
    bits: Bits;
    days?: string[];
    main?: boolean;
  } = $props();
  const days = $derived(daysProp ?? cal.days);

  /** The shown page's scroller is the calendar's (where it opens, the zoom); a copy follows it */
  const scroller = (el: HTMLElement) => {
    if (!main) {
      el.scrollTop = cal.scroller?.scrollTop ?? 0;
      return;
    }
    cal.scroller = el;
    // What's seen of it: it runs up under the toolbar, padded by as much (glass.ts), less the
    // room at the day's ends (0:00's and 24:00's labels, the nav pill's on phones)
    const ro = new ResizeObserver(() => {
      const ends = el.firstElementChild ? getComputedStyle(el.firstElementChild) : null;
      const room = ends ? parseFloat(ends.paddingTop) + parseFloat(ends.paddingBottom) : 0;
      cal.gridH = el.clientHeight - viewInset(el) - room;
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (cal.scroller === el) cal.scroller = null;
    };
  };
  /** A day's booked minutes, in Plan mode from today on (null: not shown) */
  const bookedOf = (day: string) => (cal.plan.on && day >= cal.today ? cal.bookedOn(day) : null);
  /** A day's name in two letters (phones' day row: Mo, Tu…) */
  const short = (day: string) =>
    new Date(`${day}T12:00`).toLocaleDateString(intlLocale(), { weekday: 'short' }).slice(0, 2);
</script>

<!-- ============ The days by the hour (desktop day/week, phones' day / 3 days / week) ============ -->

{#snippet timeGrid()}
  {@const n = days.length}
  {@const cols = `grid-template-columns: ${cal.phone ? '2.75rem' : '3.25rem'} repeat(${n}, minmax(0, 1fr))`}
  {@const bars = spanBars(cal.spans, days)}
  {@const allLines = bars.reduce((x, b) => Math.max(x, b.line + 1), 0)}
  <!-- At most two lines of bars until "+n" unfolds the row (a quarter of the screen went to them
       before the first hour: JzEIUm07); what's under the fold counts in each day's "+n". -->
  {@const lines = cal.expanded ? allLines : Math.min(allLines, 2)}
  <!-- Phones' Day: the date sits beside the all-day row, not in a row of its own above it (an
       empty band before the first all-day item: dnzGW57w); the row's items a size larger, as
       there's room for them. -->
  {@const phoneDay = cal.phone && n === 1}
  {@const dayBooked = phoneDay ? bookedOf(days[0]!) : null}
  {@const off = dayBooked === null ? 0 : 1}
  {@const less =
    cal.expanded && (allLines > 2 || days.some((d) => (cal.byDay.get(d)?.untimed.length ?? 0) > 2))}
  <div class="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="calendar-grid">
    <!-- Day names (with booked hours in Plan mode, and the habits). Phones: the days shown, two
         letters over the date, in their columns (Day: the date over the hours' labels), sliding
         with them; no week strip above any more (vIohy5ee) -->
    {#snippet phoneDate(day: string)}
      <span class="flex flex-col items-center gap-0.5 py-1" data-testid="calendar-phone-date">
        <span class="text-muted-foreground text-micro">{short(day)}</span>
        <!-- Today in a filled circle (vIohy5ee) -->
        <span
          class={cn(
            'flex size-7 items-center justify-center rounded-full text-sm font-semibold tabular-nums',
            day === cal.today && 'bg-today text-white',
          )}>{Number(day.slice(8))}</span
        >
      </span>
    {/snippet}
    {#snippet bookedLine(booked: number)}
      {@const over = booked > 8 * 60}
      <div class="flex min-w-0 items-center gap-1.5" data-testid="calendar-booked">
        <!-- The bar gives way first in a narrow column; the hours always show in full -->
        <span class="bg-fill-quiet relative h-1 min-w-0 flex-1 overflow-hidden rounded-full">
          <span
            class={cn(
              'absolute inset-y-0 left-0 rounded-full',
              over ? 'bg-destructive' : 'bg-muted-foreground',
            )}
            style="width: {Math.min(100, (booked / (8 * 60)) * 100)}%"
          ></span>
        </span>
        <span
          class={cn(
            'shrink-0 text-micro tabular-nums',
            over ? 'text-destructive' : 'text-muted-foreground',
          )}>{booked ? cal.hoursText(booked) : m.calendar_free()}</span
        >
      </div>
    {/snippet}
    {#if !phoneDay}
      <div
        data-cal-solid
        class="bg-background relative z-20 grid touch-pan-y [scrollbar-gutter:stable] overflow-y-hidden"
        style={cols}
      >
        <!-- The hours scroll on under the glass header; over their labels' column it's solid, or
             the labels show through as grey smudges (JzEIUm07). -->
        <div class="bg-background"></div>
        {#each days as day (day)}
          {@const booked = bookedOf(day)}
          <!-- One line: the day, the habits' ring; in Plan mode the booked hours under it as a
               bar with its length (three wrapped lines in a narrow column before: JzEIUm07). -->
          <div
            class={cn(
              'flex min-w-0 flex-col gap-1 pb-1.5 text-xs',
              cal.phone && n > 1 ? 'px-0' : 'px-2',
            )}
            data-testid="calendar-day-head"
            data-probe="cal-head:{day}"
          >
            {#if cal.phone && n > 1}
              <div class="flex min-w-0 flex-col items-center">
                {@render phoneDate(day)}
                {@render bits.habitDots(day)}
              </div>
            {:else}
              <div class="flex min-w-0 items-center gap-1.5">
                {#if !cal.phone}
                  <span
                    class={cn(
                      'truncate',
                      day === cal.today ? 'text-today' : 'text-muted-foreground',
                    )}
                    >{new Date(`${day}T12:00`).toLocaleDateString(intlLocale(), {
                      weekday: n === 1 ? 'long' : 'short',
                    })}</span
                  >
                  <!-- Phones: the strip above has the dates -->
                  <span
                    class={cn(
                      'shrink-0 text-sm font-semibold tabular-nums',
                      day === cal.today && 'rounded-full bg-today px-1.5 text-white',
                    )}>{Number(day.slice(8))}</span
                  >
                {/if}
                <!-- Day view on desktop: beside the date, not a window's width away -->
                <span class={cn('flex shrink-0 items-center', (n > 1 || cal.phone) && 'ml-auto')}>
                  {@render bits.habitDots(day)}
                </span>
              </div>
            {/if}
            {#if booked !== null}{@render bookedLine(booked)}
            {/if}
          </div>
        {/each}
      </div>
    {/if}
    <!-- Bars of all-day and multi-day events, then the row of untimed tasks and deadlines -->
    <div
      class={cn(
        // Solid: nothing of the hours or the page's lines shows through it (vIohy5ee)
        'group/allday bg-background relative z-20 grid touch-pan-y [scrollbar-gutter:stable] overflow-y-hidden pb-1',
        'border-b border-(--cal-line)',
      )}
      style={cols}
      data-cal-solid
      data-roomy={phoneDay || undefined}
    >
      {#if phoneDay}
        <!-- The date with the habits' ring under it, beside the day's all-day items -->
        <div
          class="flex flex-col items-center self-start pb-1"
          style="grid-row: 1 / span {off + lines + 1 + (less ? 1 : 0)}; grid-column: 1"
          data-testid="calendar-day-head"
          data-probe="cal-head:{days[0]}"
        >
          {@render phoneDate(days[0]!)}
          {@render bits.habitDots(days[0]!)}
        </div>
        {#if dayBooked !== null}
          <div class="px-2 pt-1.5" style="grid-row: 1; grid-column: 2">
            {@render bookedLine(dayBooked)}
          </div>
        {/if}
      {:else}
        <div class="bg-background -mb-1" style="grid-row: 1 / -1; grid-column: 1"></div>
      {/if}
      {#each bars.filter((b) => b.line < lines) as b (b.span.key)}
        {@render bits.spanBar(
          b.span,
          days[b.start]!,
          b.cutStart,
          b.cutEnd,
          `grid-row: ${off + b.line + 1}; grid-column: ${b.start + 2} / ${b.end + 3}; margin: 1px 2px;`,
        )}
      {/each}
      {#each days as day, i (day)}
        {@const items = cal.byDay.get(day)?.untimed ?? []}
        {@const folded = bars.filter((b) => b.line >= lines && b.start <= i && b.end >= i).length}
        {@const target = place.dropHere({ kind: 'day', day }) && place.drag}
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions
             (phones: a tap places the task being placed; keys have the task's own date menu) -->
        <div
          class={cn('flex min-h-6 min-w-0 flex-col gap-px rounded-md p-0.5', target && 'bg-accent')}
          style="grid-row: {off + lines + 1}; grid-column: {i + 2}"
          data-cal-drop="day"
          data-day={day}
          data-testid="calendar-allday"
          onclick={(e) => {
            if (e.target !== e.currentTarget) return;
            if (cal.phone) {
              if (place.placing) place.placeAt(day, null);
            } else place.newTask(day, null, null);
          }}
        >
          {#each items.slice(0, cal.cap) as u (u.key)}
            {@render bits.untimedChip(u)}
          {/each}
          {#if place.newAt?.day === day && place.newAt.start === null}{@render bits.newGhost()}{/if}
          {#if target}{@render bits.dropGhost(target.task.title || m.untitled())}{/if}
          {#if place.plusAt?.day === day && place.plusAt.start === null}{@render bits.plusGhost()}{/if}
          {#if items.length > cal.cap || folded}
            <button
              type="button"
              class="text-muted-foreground hover:text-foreground self-start px-1.5 text-xs"
              data-testid="calendar-more"
              onclick={() => (cal.expanded = true)}
              >+{Math.max(0, items.length - cal.cap) + folded}</button
            >
          {/if}
        </div>
      {/each}
      {#if less}
        <button
          type="button"
          class="text-muted-foreground hover:text-foreground justify-self-start px-2 text-xs"
          style="grid-row: {off + lines + 2}; grid-column: 2 / -1"
          onclick={() => (cal.expanded = false)}>{m.calendar_less()}</button
        >
      {/if}
    </div>
    <!-- Its own pan-y: a scroller's touch-action isn't the pager's, and a sideways swipe on it was
         the browser's after 10 px, the page springing back (vIohy5ee). It opens at the morning:
         phones pull down to search from above it (data-pull-above, pull-search.ts). -->
    <div
      class="min-h-0 flex-1 touch-pan-y overflow-y-auto [scrollbar-gutter:stable]"
      data-testid={main ? 'calendar-hours' : undefined}
      data-pull-above
      {@attach scroller}
      {@attach main ? pinchZoom(cal) : undefined}
    >
      <!-- Room for 0:00's and 24:00's labels at its ends, and on phones for the nav pill, so
           the day can be scrolled up to its end above it (vIohy5ee) -->
      <div class="pt-2 pb-2 max-sm:pb-[var(--nav-room,7rem)]">
        <div class="relative grid" style="{cols}; height: {cal.HOUR * 24}px" data-hour={cal.HOUR}>
          <div class="relative">
            {#each cal.HOURS as h (h)}
              <span
                class="text-subtle-foreground absolute right-2 -translate-y-1/2 text-micro tabular-nums"
                style="top: {h * cal.HOUR}px">{cal.hourLabel(h)}</span
              >
            {/each}
          </div>
          {#each days as day, i (day)}
            {@const placed = placeBlocks(cal.byDay.get(day)?.timed ?? [])}
            <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events
               (a press on an empty hour makes a task there; keys add with T) -->
            <div
              class={cn('relative', i > 0 && 'shadow-[inset_1px_0_var(--cal-line)]')}
              style={`background-image: linear-gradient(to bottom, color-mix(in oklab, var(--cal-line) 70%, transparent) 1px, transparent 1px), linear-gradient(to top, color-mix(in oklab, var(--cal-line) 70%, transparent) 1px, transparent 1px); background-size: 100% ${cal.HOUR * cal.hourStep}px, 100% 100%; background-repeat: repeat-y, no-repeat`}
              data-cal-drop="time"
              data-day={day}
              data-testid="calendar-day"
              data-probe="cal-day:{day}"
              onpointerdown={(e) => place.startMaking(e, day)}
              onclick={(e) => {
                if (!cal.phone || e.target !== e.currentTarget) return;
                const top = (e.currentTarget as HTMLElement).getBoundingClientRect().top;
                const start = Math.min(
                  24 * 60 - 30,
                  Math.floor(((e.clientY - top) / cal.HOUR) * 2) * 30,
                );
                if (place.placing) place.placeAt(day, start);
                else place.newTask(day, start, null);
              }}
            >
              {#if cal.plan.on}
                {#each cal.gapsOn(day) as g (g.start)}
                  <div
                    class="border-success/40 pointer-events-none absolute inset-x-1 rounded-item border border-dashed"
                    style="top: {(g.start / 60) * cal.HOUR + 1}px; height: {((g.end - g.start) /
                      60) *
                      cal.HOUR -
                      2}px"
                    data-testid="calendar-free"
                  ></div>
                {/each}
              {/if}
              <!-- Now: under the blocks, so an event at this minute isn't struck through (it read as
                 cancelled, JzEIUm07); its dot at the column's edge stays in sight. -->
              {#if day === cal.today}
                <div
                  class="pointer-events-none absolute inset-x-0 h-0.5 bg-today"
                  style="top: {(cal.nowMin / 60) * cal.HOUR}px"
                  data-testid="calendar-now"
                >
                  <span class="absolute -top-[3px] -left-1 size-2 rounded-full bg-today"></span>
                </div>
              {/if}
              {#each placed as p (p.block.key)}
                {@const b = p.block}
                {#if b.kind === 'event'}
                  <!-- The tint is see-through: a solid card under it keeps the hour lines and the
                     now line from running through its title (it read as cancelled: JzEIUm07). -->
                  <div
                    class="bg-background pointer-events-none absolute rounded-item"
                    style={cal.blockStyle(b.start, b.end, p.column, p.columns)}
                    aria-hidden="true"
                  ></div>
                  <EventButton
                    event={b.event}
                    {day}
                    class={cn(
                      'absolute flex flex-col overflow-hidden rounded-item px-1.5 text-left text-xs',
                      // Too short for a line and its padding (15 min): the title centred in it,
                      // not pushed down and cut off
                      cal.short(b.start, b.end) ? 'justify-center leading-none' : 'py-0.5',
                      eventTint(b.event.calendar.color, b.event.free),
                      (day < cal.today || (day === cal.today && b.end <= cal.nowMin)) &&
                        'opacity-55',
                      // Declined (shown with Show declined): struck through, as Google has it
                      cal.declined(b.event) && 'line-through opacity-55',
                    )}
                    style={cal.blockStyle(b.start, b.end, p.column, p.columns)}
                  >
                    <span class="flex items-center gap-1 font-medium">
                      <span class="truncate">{b.event.title || m.untitled()}</span>
                      {#if b.event.joinUrl}<Video class="size-3 shrink-0 opacity-70" />{/if}
                    </span>
                    {#if cal.roomForTime(b.start, b.end)}<span class="truncate opacity-75"
                        >{cal.span(b)}</span
                      >{/if}
                  </EventButton>
                {:else}
                  {@const resizing =
                    place.drag?.mode === 'resize' && place.drag.task.id === b.task.id}
                  {@const endMin = resizing
                    ? Math.min(1440, b.start + place.drag!.duration)
                    : b.end}
                  <!-- A time but no duration: a thin chip at that time, never a block of a length it
                     doesn't have (b8gk8pjh). Stretched at its bottom edge, it gets one. -->
                  {@const point = b.point && !(resizing && place.drag!.moved)}
                  <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events
                     (the pointer drags it; keys open the task on its title, the button inside) -->
                  <div
                    class={cn(
                      'absolute flex flex-col overflow-hidden px-1.5 text-xs select-none pointer-fine:cursor-pointer focus-ring-within',
                      point
                        ? 'justify-center rounded-full'
                        : cal.short(b.start, endMin)
                          ? 'justify-center rounded-item leading-none'
                          : 'rounded-item py-0.5',
                      // In its list's colour, as an event in its calendar's (vIohy5ee); a list
                      // without one: neutral grey (the page's colour read as an empty slot)
                      cal.taskTint(b.task),
                      b.task.completedAt && 'opacity-55',
                      place.drag?.task.id === b.task.id &&
                        place.drag.moved &&
                        place.drag.mode === 'move' &&
                        'opacity-30',
                    )}
                    style={point
                      ? cal.pointStyle(b.start, p.column, p.columns)
                      : cal.blockStyle(b.start, endMin, p.column, p.columns)}
                    data-testid="calendar-task"
                    data-task-id={b.task.id}
                    data-point={point || undefined}
                    onpointerdown={(e) => place.grab(e, b.task, 'move', b)}
                    onclick={(e) => {
                      // A tap anywhere on it opens it (vIohy5ee: only its title did); the mouse
                      // opens it on letting go (place.grab), the checkbox only ticks
                      if ((e as unknown as PointerEvent).pointerType === 'mouse' && !cal.phone)
                        return;
                      if ((e.target as HTMLElement).closest('[data-slot=checkbox]')) return;
                      cal.sel.open(b.task.id);
                    }}
                  >
                    <span class="flex items-center gap-1.5 font-medium">
                      {#if cal.checks}<TaskCheckbox
                          checked={ticked(b.task)}
                          onchange={(c) => void cal.act.toggle(b.task, c)}
                          class={cn('size-3.5', cal.taskCheck(b.task))}
                          aria-label={b.task.title}
                        />{/if}
                      <span
                        class={cn('truncate outline-none', b.task.completedAt && 'line-through')}
                        role="button"
                        tabindex="0"
                        data-open
                        data-focus-in
                        onkeydown={onActivate(() => cal.sel.open(b.task.id))}
                        >{b.task.title || m.untitled()}</span
                      >
                    </span>
                    {#if !point && cal.roomForTime(b.start, endMin)}<span
                        class="truncate opacity-75"
                        >{cal.span({ start: b.start, end: endMin })}</span
                      >{/if}
                    {#if !cal.phone}
                      <span
                        class="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize"
                        aria-hidden="true"
                        data-testid="calendar-resize"
                        onpointerdown={(e) => place.grab(e, b.task, 'resize', b)}
                      ></span>
                    {/if}
                  </div>
                {/if}
              {/each}
              {#if place.drag?.moved && place.drag.mode === 'move' && place.drag.target?.kind === 'time' && place.drag.target.day === day}
                {@const s = place.drag.target.start}
                <div
                  class="border-state bg-selection pointer-events-none absolute inset-x-0.5 z-10 rounded-item border-2 px-1.5 py-0.5 text-xs font-medium"
                  style="top:{(s / 60) * cal.HOUR}px;height:{place.drag.task.duration
                    ? (place.drag.task.duration / 60) * cal.HOUR - 2
                    : cal.POINT_H}px"
                  data-testid="calendar-drop-preview"
                >
                  {cal.timeOf(s)} · {place.drag.task.title}
                </div>
              {/if}
              {#if place.plusAt?.day === day && place.plusAt.start !== null}
                <div
                  class="border-state bg-selection pointer-events-none absolute inset-x-0.5 z-10 rounded-item border-2 border-dashed px-1.5 text-xs leading-4 font-medium tabular-nums"
                  style="top:{(place.plusAt.start / 60) * cal.HOUR}px;height:{cal.HOUR / 2 - 2}px"
                  data-testid="calendar-plus-spot"
                >
                  {cal.timeOf(place.plusAt.start)}
                </div>
              {/if}
              {#if place.making?.day === day && place.making.moved}
                <div
                  class="border-state bg-selection pointer-events-none absolute inset-x-0.5 z-10 rounded-item border-2 px-1.5 py-0.5 text-xs font-medium tabular-nums"
                  style="top:{(place.making.start / 60) * cal.HOUR}px;height:{((place.making.end -
                    place.making.start) /
                    60) *
                    cal.HOUR -
                    2}px"
                >
                  {cal.span(place.making)}
                </div>
              {/if}
              {#if place.newAt?.day === day && place.newAt.start !== null}
                {@const start = place.newAt.start}
                {@const length = place.newAt.duration}
                <div
                  class={cn(
                    'border-state bg-selection pointer-events-none absolute inset-x-0.5 z-10 flex flex-wrap content-start gap-x-1.5 overflow-hidden border-2 px-1.5 text-xs leading-4',
                    length ? 'rounded-item' : 'rounded-full leading-[0.875rem]',
                  )}
                  style="top:{length
                    ? (start / 60) * cal.HOUR
                    : Math.min(
                        (start / 60) * cal.HOUR,
                        24 * cal.HOUR - cal.POINT_H,
                      )}px;height:{length
                    ? Math.max(18, (length / 60) * cal.HOUR - 2)
                    : cal.POINT_H}px"
                  {@attach place.anchorNewCard}
                  data-testid="calendar-draft"
                >
                  <span class="font-medium">{m.calendar_new_task()}</span>
                  <span class="text-muted-foreground tabular-nums"
                    >{length ? cal.span({ start, end: start + length }) : cal.timeOf(start)}</span
                  >
                </div>
              {/if}
            </div>
          {/each}
        </div>
      </div>
    </div>
  </div>
{/snippet}

{@render timeGrid()}
