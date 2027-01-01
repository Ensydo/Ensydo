<script lang="ts">
  import Settings2 from '@lucide/svelte/icons/settings-2';
  import { Button } from '#lib/components/ui/button/index.js';
  import { CalendarButton, CalendarDayCell } from '#lib/components/ui/calendar-button/index.js';
  import { TextButton } from '#lib/components/ui/text-button/index.js';
  import { viewSheet } from '#lib/mobile-nav/menu.svelte.js';
  import { phoneRange } from '#lib/calendar-range.svelte.js';
  import CalendarClock from '@lucide/svelte/icons/calendar-clock';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Layers from '@lucide/svelte/icons/layers';
  import ListTodo from '@lucide/svelte/icons/list-todo';
  import { spanBars } from '#lib/calendar-layout.js';
  import { eventTint } from '#lib/calendars.js';
  import { intlLocale, m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import CalendarMini from './CalendarMini.svelte';
  import CalendarAgenda from './CalendarAgenda.svelte';
  import CalendarMonthStrip from './CalendarMonthStrip.svelte';
  import CalendarPager from './CalendarPager.svelte';
  import TodayIcon from './TodayIcon.svelte';
  import CalendarTimeGrid from './CalendarTimeGrid.svelte';
  import type { Timed, Untimed, CalendarPage, Bits } from '#lib/calendar-page/view.svelte.js';
  import type { SchedulePlan } from '#lib/calendar-page/plan.svelte.js';
  import type { CalendarPlacing } from '#lib/calendar-page/place.svelte.js';
  import { barIn, barOut } from '#lib/motion.svelte.js';
  import { untrack, tick } from 'svelte';
  import { MOTION, reducedMotion } from '#lib/motion/tokens.js';
  import { CURVES, REST } from '#lib/motion/runtime/plan.js';
  import { play, settleOwn, stop } from '#lib/motion/runtime/play.js';
  import { motionIn, motionOut } from '#lib/motion/runtime/transitions.js';

  /** The calendar on phones (CalendarPage): its header, Schedule, the month, the day strip and the time grid (paged sideways: CalendarPager), the Plan bars. */
  let {
    cal,
    sched,
    place,
    bits,
  }: { cal: CalendarPage; sched: SchedulePlan; place: CalendarPlacing; bits: Bits } = $props();

  // ---- The month menu: the calendar slides down to show it, and back up over it ----
  let menuShown = $state(false);
  let menuEl = $state<HTMLElement>();
  let bodyEl = $state<HTMLElement>();
  $effect(() => {
    const open = cal.phoneMenu;
    untrack(() => void fold(open));
  });
  let stripEl = $state<HTMLElement>();
  /**
   * The hours' day strip: the menu's month marks the days shown, so the strip goes as it comes
   * (it fades, and the calendar stops short by its height: the month takes its place), not the
   * week twice (vIohy5ee)
   */
  const stripRoom = () => (stripEl?.isConnected ? stripEl.offsetHeight : 0);
  async function fold(open: boolean) {
    if (!bodyEl) return;
    if (open) {
      menuShown = true;
      await tick();
    }
    if (!bodyEl || open !== cal.phoneMenu) return;
    const full = Math.max(0, (menuEl?.offsetHeight ?? 0) - stripRoom());
    const h = open ? full : 0;
    // From where it's drawn: a tap again midway turns it back from there
    const from = stop(bodyEl) ?? { ...REST, ty: open ? 0 : full };
    const to = { ...REST, ty: h };
    const strip = stripEl?.isConnected ? stripEl : null;
    const stripFrom = (strip && stop(strip)) ?? { ...REST, opacity: open ? 1 : 0 };
    if (reducedMotion()) {
      bodyEl.style.transform = h ? `translateY(${h}px)` : '';
      if (strip) strip.style.opacity = open ? '0' : '';
      if (!open) menuShown = false;
      return;
    }
    const track = { duration: MOTION.move, delay: 0, curve: CURVES.out };
    const p = play(
      bodyEl,
      { key: 'calendar-month-menu', kind: 'pose', from, to, ...track },
      { name: 'calendar month menu' },
    );
    const fade = strip
      ? play(
          strip,
          {
            key: 'calendar-month-menu-strip',
            kind: 'pose',
            from: stripFrom,
            to: { ...REST, opacity: open ? 0 : 1 },
            ...track,
          },
          { name: 'calendar strip under the month menu' },
        )
      : null;
    const done = await p.finished;
    if (done && !open && !cal.phoneMenu) {
      settleOwn(bodyEl, p);
      if (strip && fade) settleOwn(strip, fade);
      menuShown = false;
    }
  }
  /** Its title is the days themselves, not a month */
  const severalDays = $derived(cal.range === '3day' || cal.range === 'week');
</script>

<!-- ============ Phones ============ -->

{#snippet phoneHeader()}
  <!-- The month (its menu goes to a date), then Today, what shows, the View sheet (ranges, Show
       completed / declined: as a list's View) and Plan last (vIohy5ee). -->
  <!-- Large text (max-xs): the month on a line of its own, the buttons under it -->
  <!-- The narrowest phones (< 380 px) get the month whole: smaller icons, Plan without its icon -->
  <!-- Over the glass's backdrop (glass.css, z 4): nothing runs under this header (the body below
       clips its own), and the backdrop drew over the header and the month menu (vIohy5ee) -->
  <div
    class="relative z-10 flex items-center gap-1.5 px-3 pt-2.5 pb-2.5 max-[400px]:gap-0.5 max-[400px]:px-2 max-xs:flex-wrap"
    data-testid="calendar-toolbar"
  >
    <CalendarButton
      look={severalDays ? 'title-days' : 'title'}
      class="mr-auto ps-2 pe-1 max-xs:w-full"
      aria-expanded={cal.phoneMenu}
      data-testid="calendar-menu"
      onclick={() => (cal.phoneMenu = !cal.phoneMenu)}
    >
      <span
        class="inline-block truncate first-letter:uppercase max-[350px]:whitespace-normal"
        data-testid="calendar-title">{cal.title}</span
      >
      <ChevronDown
        class={cn(
          'text-muted-foreground shrink-0 transition-transform',
          severalDays ? 'size-4' : 'size-5',
          cal.phoneMenu && 'rotate-180',
        )}
      />
    </CalendarButton>
    <!-- Today: a calendar with today's date (vIohy5ee), as big as the icons beside it -->
    <Button
      variant="ghost"
      size="icon-bar"
      class="shrink-0"
      aria-label={m.day_today()}
      data-testid="calendar-today"
      onclick={cal.goToday}><TodayIcon day={cal.today} class="size-6" /></Button
    >
    <Button
      variant="ghost"
      size="icon-bar-lg"
      class="shrink-0"
      aria-label={m.calendar_layers()}
      data-testid="calendar-layers-button"
      onclick={() => (cal.layersSheet = true)}><Layers /></Button
    >
    <!-- View, as a list's: the ranges and what shows (ViewSheet) -->
    <Button
      variant="ghost"
      size="icon-bar-lg"
      class="shrink-0"
      aria-label={m.view_options()}
      aria-haspopup="dialog"
      aria-expanded={viewSheet.open}
      data-testid="view-options"
      onclick={() => (viewSheet.open = true)}><Settings2 /></Button
    >
    <!-- Plan in sight, a button as the app's others in the brand's colour (vIohy5ee) -->
    <Button
      variant={cal.plan.on ? 'tinted' : 'default'}
      class="ms-1 shrink-0 max-[380px]:px-3 max-xs:ms-auto max-xs:px-3 max-[380px]:[&>svg]:hidden max-xs:[&>svg]:hidden"
      aria-pressed={cal.plan.on}
      data-testid="calendar-plan"
      onclick={() => (cal.plan.on = !cal.plan.on)}
      ><ListTodo class="size-4" />{m.calendar_plan()}</Button
    >
  </div>
{/snippet}

{#snippet phoneMonth(anchor: string, main: boolean)}
  {@const mdays = cal.daysFor(anchor)}
  <!-- As Google Calendar has it on phones: the month fills the screen, each day with its items as
       small chips (titles cut short), events of several days as one bar across them, "+n" past
       what fits. A tap opens that day (placing a task: puts it there). -->
  {@const weeks = Array.from({ length: mdays.length / 7 }, (_, w) => mdays.slice(w * 7, w * 7 + 7))}
  <!-- As many lines as a week's row has room for: its height less the day's number, a chip's
       16 px each (the last one "+n" when more don't fit). -->
  {@const FIT = Math.max(2, Math.floor((cal.monthRows / Math.max(1, weeks.length) - 24) / 16))}
  <div class="flex min-h-0 flex-1 flex-col pb-safe-21" data-testid="calendar-month">
    <div class="grid grid-cols-7">
      {#each weeks[0] ?? [] as d (d)}
        <!-- Two letters, as the hours' day row has them (vIohy5ee) -->
        <span class="text-muted-foreground py-1 text-center text-micro">
          {new Date(`${d}T12:00`)
            .toLocaleDateString(intlLocale(), { weekday: 'short' })
            .slice(0, 2)}
        </span>
      {/each}
    </div>
    <!-- Every week as tall as the others, whatever its days hold (vIohy5ee) -->
    <div
      class={cn('grid min-h-0 flex-1 auto-rows-fr', 'border-t border-(--cal-line)')}
      {@attach (el) => {
        if (!main) return;
        const ro = new ResizeObserver(() => (cal.monthRows = el.clientHeight));
        ro.observe(el);
        return () => ro.disconnect();
      }}
    >
      {#each weeks as week (week[0])}
        {@const bars = spanBars(cal.spans, week)}
        {@const lines = Math.min(
          FIT - 1,
          bars.reduce((x, b) => Math.max(x, b.line + 1), 0),
        )}
        <div
          class={cn('relative grid min-h-0 grid-cols-7', 'border-b border-(--cal-line)')}
          data-testid="calendar-month-week"
          style="grid-template-rows: 1.375rem {lines
            ? `repeat(${lines}, 1rem)`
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
            <!-- Its items start under the bars over this day, not under the week's lowest -->
            {@const own = Math.min(
              lines,
              bars.reduce((x, b) => (b.start <= i && b.end >= i ? Math.max(x, b.line + 1) : x), 0),
            )}
            {@const room = Math.max(0, FIT - own)}
            {@const shown = items.length > room ? Math.max(0, room - 1) : room}
            {@const more = items.length - shown + hiddenBars}
            <CalendarDayCell
              first={i === 0}
              outside={day.slice(0, 7) !== anchor.slice(0, 7)}
              target={place.plusAt?.day === day}
              data-plus={place.plusAt?.day === day || undefined}
              style="grid-row: 1 / -1; grid-column: {i +
                1}; padding-top: calc(1.375rem + {own} * 1rem)"
              aria-label={new Date(`${day}T12:00`).toLocaleDateString(intlLocale(), {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
              })}
              data-day={day}
              data-testid="calendar-month-day"
              onclick={() => {
                if (place.placing) return place.placeAt(day, null);
                cal.anchor = day;
                cal.picked = day;
                phoneRange.show('day');
              }}
            >
              {#each items.slice(0, shown) as it (it.key)}
                {@const t = it.u?.task ?? (it.t?.kind === 'task' ? it.t.task : null)}
                <!-- Everything as all-day items are: a chip in its list's (calendar's) colour, at
                     a time too (dots before titles took a column's room) -->
                <span
                  class={cn(
                    'flex h-event-phone shrink-0 items-center truncate rounded-xs px-0.5 text-tiny leading-event-phone',
                    it.t?.kind === 'event'
                      ? eventTint(it.t.event.calendar.color, it.t.event.free)
                      : it.u?.kind === 'deadline'
                        ? t && !t.completedAt && t.deadline && t.deadline.date <= cal.today
                          ? 'font-medium text-today'
                          : 'text-muted-foreground font-medium'
                        : it.u?.kind === 'ghost'
                          ? 'text-muted-foreground border border-dashed leading-[0.8125rem]'
                          : t
                            ? cal.taskTint(t)
                            : 'bg-muted text-foreground',
                    t?.completedAt && 'line-through opacity-55',
                    it.t?.kind === 'event' && cal.declined(it.t.event) && 'line-through opacity-55',
                  )}
                  data-testid="calendar-month-item"
                  ><span class="truncate"
                    >{it.t?.kind === 'event'
                      ? it.t.event.title || m.untitled()
                      : t?.title || m.untitled()}</span
                  ></span
                >
              {/each}
              {#if more > 0}
                <span class="text-muted-foreground px-0.5 text-tiny leading-none">+{more}</span>
              {/if}
            </CalendarDayCell>
            <span
              class="pointer-events-none flex justify-center pt-0.5"
              style="grid-row: 1; grid-column: {i + 1}"
            >
              <span
                class={cn(
                  'flex size-5 items-center justify-center rounded-full text-micro font-medium tabular-nums',
                  day === cal.today
                    ? 'bg-today text-white'
                    : day.slice(0, 7) !== anchor.slice(0, 7) && 'text-other-month',
                )}>{Number(day.slice(8))}</span
              >
            </span>
          {/each}
          {#each bars.filter((b) => b.line < lines) as b (b.span.key)}
            <span
              class={cn(
                'pointer-events-none truncate px-0.5 text-tiny leading-event-phone',
                b.span.event
                  ? eventTint(b.span.event.calendar.color, b.span.event.free)
                  : b.span.task
                    ? cal.taskTint(b.span.task)
                    : 'bg-muted text-foreground',
                b.cutStart ? 'rounded-l-none' : 'rounded-l-xs',
                b.cutEnd ? 'rounded-r-none' : 'rounded-r-xs',
              )}
              style="grid-row: {b.line + 2}; grid-column: {b.start + 1} / {b.end +
                2}; margin: 0 1px 1px;"
              data-testid="calendar-span"
              >{(b.span.event ?? b.span.task)?.title || m.untitled()}</span
            >
          {/each}
        </div>
      {/each}
    </div>
  </div>
{/snippet}

{#snippet hoursPage(anchor: string, main: boolean)}
  <CalendarTimeGrid {cal} {place} {bits} days={cal.daysFor(anchor)} {main} />
{/snippet}

{@render phoneHeader()}
<!-- What Plan mode changes: cross-fades as it comes or goes (CalendarPage) -->
<div class="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden" data-cal-body>
  <!-- The month menu lives in the page, under the header: the calendar slides down to show it and
       its bottom goes out of sight meanwhile, as Google Calendar's does. Only a transform moves:
       a row unfolding laid the whole calendar out anew on every frame, blank frames between
       (vIohy5ee). -->
  {#if menuShown}
    <div
      bind:this={menuEl}
      class="absolute inset-x-0 top-0 px-3 pb-3"
      data-testid="calendar-phone-menu"
    >
      {#if cal.range === 'month'}
        <CalendarMonthStrip month={cal.picked} today={cal.today} onpick={cal.jump} />
      {:else}
        <CalendarMini
          anchor={cal.anchor}
          today={cal.today}
          from={cal.range === 'schedule' ? null : cal.first}
          to={cal.range === 'schedule' ? null : cal.end}
          phone
          onpick={cal.jump}
        />
      {/if}
    </div>
  {/if}
  <!-- (Its own colour on what's below the strip: the menu's month shows through as the strip
       fades.) -->
  <div bind:this={bodyEl} class="relative flex min-h-0 flex-1 flex-col">
    {#if cal.range === 'schedule'}
      <div class="bg-background min-h-0 flex-1 overflow-y-auto">
        <CalendarAgenda {cal} {place} {bits} />
      </div>
    {:else if cal.range === 'month'}
      <CalendarPager {cal} page={phoneMonth} class="bg-background" />
    {:else}
      <CalendarPager {cal} page={hoursPage} class="bg-background" />
    {/if}
  </div>
</div>
<!-- The bars over the page rise in and drop away (as the desktop's batch bar does). Above the round
     + (MobileNav: the pill 22 px up and 66 tall, + 13 over it and 60 tall; 8 between): lower, + lay
     over their last button, and Cancel opened a new task. -->
{#if place.placing}
  <div
    in:motionIn={barIn()}
    out:motionOut={barOut()}
    data-probe="calendar-placing"
    class="bg-state text-state-foreground fixed inset-x-3 bottom-[calc(max(22px,env(safe-area-inset-bottom)+0.75rem)+147px)] z-(--z-dock) flex items-center gap-3 rounded-sheet px-4 py-3 text-sm shadow-lg"
    data-testid="calendar-placing"
  >
    <CalendarClock class="size-4 shrink-0" />
    <span class="min-w-0 flex-1"
      >{m.calendar_place({ title: place.placing.title || m.untitled() })}</span
    >
    <TextButton
      variant="strong"
      data-testid="calendar-place-cancel"
      onclick={() => (place.placing = null)}>{m.action_cancel()}</TextButton
    >
  </div>
{:else if cal.plan.on}
  <div
    in:motionIn={barIn()}
    out:motionOut={barOut()}
    data-probe="calendar-planbar"
    class="bg-state text-state-foreground fixed inset-x-3 bottom-[calc(max(22px,env(safe-area-inset-bottom)+0.75rem)+147px)] z-(--z-dock) flex items-center gap-3 rounded-sheet px-4 py-3 text-sm shadow-lg"
    data-testid="calendar-planbar"
  >
    <ListTodo class="size-4 shrink-0" />
    <span class="min-w-0 flex-1"
      ><b class="font-semibold">{m.calendar_planning()}</b> · {m.calendar_to_schedule_count({
        count: sched.toSchedule,
      })}</span
    >
    <TextButton
      variant="strong"
      data-testid="calendar-plan-open"
      onclick={() => (place.planSheet = true)}>{m.calendar_open_plan()}</TextButton
    >
    <TextButton
      variant="strong"
      data-testid="calendar-plan-done"
      onclick={() => (cal.plan.on = false)}>{m.action_done()}</TextButton
    >
  </div>
{/if}
