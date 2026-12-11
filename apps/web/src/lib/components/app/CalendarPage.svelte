<script lang="ts">
  import { onMount } from 'svelte';
  import { noteUsage } from '#lib/usage-note.js';
  import { ticked } from '#lib/motion.svelte.js';
  import Hourglass from '@lucide/svelte/icons/hourglass';
  import RepeatIcon from '@lucide/svelte/icons/refresh-cw';
  import Check from '@lucide/svelte/icons/check';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import ListIcon from './ListIcon.svelte';
  import { onActivate } from '#lib/activate.js';
  import { eventTint, TINT_HOVER } from '#lib/calendars.js';
  import { colorText } from '#lib/colors.js';
  import { dayLabel } from '#lib/dates.js';
  import { habitIcon } from '#lib/habits.js';
  import { cycleDay, dayOf } from '#lib/routine-view.js';
  import { withTaps } from '#lib/habit-taps.svelte.js';
  import { m } from '#lib/i18n.js';
  import type { Habit } from '#lib/tasks.js';
  import { tip } from '#lib/tip.js';
  import { cn } from '#lib/utils.js';
  import CalendarNewCard from './CalendarNewCard.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import CalendarLayersMenu from './CalendarLayers.svelte';
  import Cog from '@lucide/svelte/icons/settings';
  import { app } from '#lib/app.svelte.js';
  import { ui } from '#lib/ui.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import EventButton from './EventButton.svelte';
  import TaskCheckbox from './TaskCheckbox.svelte';
  import { calendarPage } from '#lib/calendar-page/view.svelte.js';
  import { schedulePlan } from '#lib/calendar-page/plan.svelte.js';
  import { calendarPlacing } from '#lib/calendar-page/place.svelte.js';
  import CalendarToolbar from './CalendarToolbar.svelte';
  import CalendarPlanPanel from './CalendarPlanPanel.svelte';
  import CalendarTimeGrid from './CalendarTimeGrid.svelte';
  import CalendarMonthGrid from './CalendarMonthGrid.svelte';
  import CalendarPhone from './CalendarPhone.svelte';
  import CalendarPager from './CalendarPager.svelte';
  import CalendarAgenda from './CalendarAgenda.svelte';
  import type { Untimed, EventSpan } from '#lib/calendar-page/view.svelte.js';

  /**
   * The calendar (decision "Calm calendar, planning on demand"): at rest only the
   * days, events, timed tasks and one row of untimed tasks and deadlines; what's shown is picked
   * in a menu (L; synced), Plan mode (P) adds To schedule, booked hours and free time. Desktop:
   * a day, a week or a month, tasks dragged to a time, a day or back to To schedule, an empty
   * hour clicked or dragged over for a new task. Phones: Schedule (an agenda), Day, 3 days or
   * Month from the month name's menu, and tap-to-place instead of dragging.
   */
  const cal = calendarPage(
    (day, start, duration) => place.newTask(day, start, duration),
    () => !!place.drag || !!place.making,
  );
  onMount(() => noteUsage('calendar'));
  const sched = schedulePlan(cal);
  const place = calendarPlacing(cal);
  const bits = { habitDots, untimedChip, dropGhost, newGhost, plusGhost, spanBar };
  // A size larger in a day's all-day row (Day view: the row has the width; dnzGW57w), set by
  // CalendarTimeGrid's `group/allday` with data-roomy
  const ROOMY = 'group-data-roomy/allday:text-sm group-data-roomy/allday:leading-6';
  const ROOMY_CHECK = 'group-data-roomy/allday:size-4';
  const ROOMY_ICON = 'group-data-roomy/allday:size-3.5';

  // Plan mode coming or going (desktop): its column comes or goes beside the page at once, the
  // days laid out for the room left (vIohy5ee: the cross-fade and the panel's uncovering read as
  // half-done). Phones: its bar rises (CalendarPhone).
</script>

<!-- ============ Pieces ============ -->

{#snippet deskPage(anchor: string, main: boolean)}
  {#if cal.range === 'month'}
    <CalendarMonthGrid {cal} {place} {bits} {anchor} {main} />
  {:else}
    <CalendarTimeGrid {cal} {place} {bits} days={cal.daysFor(anchor)} {main} />
  {/if}
{/snippet}

{#snippet habitDots(day: string)}
  <!-- One ring a day (JzEIUm07: four unlabelled dots a day were confetti): it
       fills with the share of the day's habits kept; a click lists them to check one off. -->
  {#if cal.habitsShown.length && day <= cal.today}
    <!-- As tapped: a tap in its list shows in its frame, the write takes its turn (RB30etuU) -->
    <!-- Avoid isn't a to-do: its days don't count here (4hmBGNL8) -->
    {@const states = cal.habitsShown
      .filter((stored) => stored.routine.kind !== 'avoid')
      .map((stored) => {
        const h = withTaps(stored);
        return { h, s: dayOf(h as Habit, day, cal.today) };
      })}
    {@const counted = states.filter((x) => x.s !== 'none' && x.s !== 'off' && x.s !== 'skipped')}
    {@const done = counted.filter((x) => x.s === 'done').length}
    {@const share = counted.length
      ? (done + counted.filter((x) => x.s === 'partial').length / 2) / counted.length
      : 0}
    {@const label = m.calendar_habits_day({ done, count: counted.length })}
    <Popover.Root>
      <Popover.Trigger
        class="hover:bg-accent relative flex size-5 shrink-0 items-center justify-center rounded-full after:absolute after:-inset-1"
        aria-label={label}
        data-testid="calendar-habits"
        data-share={Math.round(share * 100)}
        {...tip(label)}
        onclick={(e: MouseEvent) => e.stopPropagation()}
      >
        <!-- A segment per habit that counts that day, in its colour once kept (half once partly),
             the rest a grey track: one arc read as a loading spinner. -->
        {@const gap = counted.length > 1 ? 7 : 0}
        {@const seg = 100 / Math.max(1, counted.length)}
        <svg viewBox="0 0 20 20" class="size-4 -rotate-90" aria-hidden="true">
          {#each counted as { h, s }, j (h.id)}
            <circle
              cx="10"
              cy="10"
              r="7"
              fill="none"
              stroke="currentColor"
              stroke-width="3"
              pathLength="100"
              stroke-dasharray="{seg - gap} {100 - seg + gap}"
              stroke-dashoffset={-j * seg}
              class={cn(
                s === 'done' || s === 'partial'
                  ? cn('tint-mark', colorText(h.color) || colorText('blue'))
                  : 'text-border',
                s === 'partial' && 'opacity-45',
              )}
            />
          {/each}
        </svg>
      </Popover.Trigger>
      <Popover.Content class="w-64 p-1.5" align="end">
        <p class="text-muted-foreground px-2 pt-1 pb-1.5 text-xs font-medium">
          {dayLabel(day, cal.today)}
        </p>
        {#each states as { h, s } (h.id)}
          <button
            type="button"
            class="hover:bg-accent flex min-h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-sm"
            aria-pressed={s === 'done'}
            data-testid="calendar-habit"
            onclick={() => {
              // Amounts (pages, min) open the day's Add sheet; counts are done whole; a chore
              // today asks who did it on someone else's turn, as its ring does
              if (h.routine.kind === 'chore' && day === cal.today) cal.habitUi.tap(h as Habit, day);
              else if (h.routine.amount.unit !== 'times')
                cal.habitUi.ask = { kind: 'add', id: h.id, date: day };
              else cal.habitUi.checkin(h.id, day, cycleDay(h as Habit, day));
            }}
          >
            <ListIcon list={habitIcon(h)} class="size-4" />
            <span class="min-w-0 flex-1 truncate">{h.name || m.untitled()}</span>
            <span
              class={cn(
                'tint-mark flex size-4 shrink-0 items-center justify-center rounded-full',
                colorText(h.color) || colorText('blue'),
                s === 'done'
                  ? 'bg-current'
                  : s === 'partial'
                    ? 'bg-current/40'
                    : s === 'none' || s === 'off' || s === 'skipped'
                      ? 'ring-border ring-1 ring-inset'
                      : 'ring-[1.5px] ring-current ring-inset',
              )}
            >
              {#if s === 'done'}<Check class="text-background size-3" strokeWidth={3.5} />{/if}
            </span>
          </button>
        {/each}
      </Popover.Content>
    </Popover.Root>
  {/if}
{/snippet}

{#snippet untimedChip(u: Untimed, size: 'sm' | 'md' = 'sm')}
  {@const t = u.task}
  {#if u.kind === 'deadline'}
    <!-- Red once it's due (today or missed), as in the lists' rows (TaskRow); a coming one is
         quiet: six red flags in a week read as alarm (JzEIUm07). -->
    {@const due = !t.completedAt && !!t.deadline && t.deadline.date <= cal.today}
    <button
      type="button"
      class={cn(
        'hover:bg-accent flex min-w-0 items-center gap-1.5 rounded-item text-left',
        due ? 'text-destructive' : 'text-muted-foreground',
        size === 'sm' ? `px-1.5 text-xs leading-5 ${ROOMY}` : 'min-h-11 px-3 text-row',
      )}
      data-testid="calendar-deadline"
      data-task-id={t.id}
      data-due={due || undefined}
      onclick={() => cal.sel.open(t.id)}
    >
      <Hourglass class={size === 'sm' ? `size-3 shrink-0 ${ROOMY_ICON}` : 'size-4 shrink-0'} />
      <span class="truncate">{t.title || m.untitled()}</span>
    </button>
  {:else if u.kind === 'ghost'}
    <div
      class={cn(
        'text-subtle-foreground flex min-w-0 items-center gap-1.5 rounded-item border border-dashed',
        size === 'sm'
          ? `px-1.5 text-xs leading-[1.125rem] ${ROOMY} group-data-roomy/allday:leading-[1.375rem]`
          : 'min-h-11 px-3 text-row',
      )}
      title={m.calendar_repeats()}
      data-testid="calendar-repeat"
    >
      <RepeatIcon class={size === 'sm' ? `size-3 shrink-0 ${ROOMY_ICON}` : 'size-4 shrink-0'} />
      <span class="truncate">{t.title || m.untitled()}</span>
    </div>
  {:else}
    <!-- svelte-ignore a11y_no_static_element_interactions (the pointer drags it; keys open the
         task on its title, the button inside) -->
    <div
      class={cn(
        'flex min-w-0 items-center rounded-item select-none pointer-fine:cursor-pointer focus-ring-within',
        size === 'sm' ? `gap-1.5 px-1.5 text-xs leading-5 ${ROOMY}` : 'min-h-11 gap-3 px-3',
        // All day: a bar in its list's colour, as an all-day event's (vIohy5ee)
        cal.taskTint(t),
        t.completedAt && 'opacity-55',
        place.drag?.task.id === t.id && place.drag.moved && 'opacity-30',
      )}
      data-testid="calendar-task"
      data-task-id={t.id}
      onpointerdown={(e) => place.grab(e, t, 'move')}
    >
      {#if cal.checks}<TaskCheckbox
          checked={ticked(t)}
          cancelled={t.cancelled}
          onchange={(c) => void cal.act.toggle(t, c)}
          class={cn(size === 'sm' ? `size-3.5 ${ROOMY_CHECK}` : 'size-5', cal.taskCheck(t))}
          aria-label={t.title}
        />{/if}
      <span
        class={cn(
          'min-w-0 flex-1 truncate outline-none',
          size === 'md' && 'text-row',
          t.completedAt && 'line-through',
        )}
        role="button"
        tabindex="0"
        data-open
        data-focus-in
        onclick={() => cal.phone && cal.sel.open(t.id)}
        onkeydown={onActivate(() => cal.sel.open(t.id))}>{t.title || m.untitled()}</span
      >
      {#if size === 'md' && t.start?.date && t.start.date < cal.today && !t.completedAt}
        <span class="text-destructive shrink-0 text-xs">{dayLabel(t.start.date, cal.today)}</span>
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet dropGhost(title: string, label?: string)}
  <div
    class="border-state bg-selection pointer-events-none flex min-w-0 items-center gap-1.5 rounded-item border border-dashed px-1.5 text-xs leading-[1.125rem] font-medium"
    data-testid="calendar-drop-preview"
  >
    {#if label}<span class="text-muted-foreground shrink-0 tabular-nums">{label}</span>{/if}
    <span class="truncate">{title}</span>
  </div>
{/snippet}

<!-- Where the new task's card points: a day's (the time's is in the time grid) -->
{#snippet newGhost()}
  <div
    class="border-state bg-selection pointer-events-none flex min-w-0 items-center rounded-item border-2 px-1.5 text-xs leading-[1.125rem] font-medium"
    {@attach place.anchorNewCard}
    data-testid="calendar-draft"
  >
    <span class="truncate">{m.calendar_new_task()}</span>
  </div>
{/snippet}

<!-- Where + held over the calendar would put the new task (phones) -->
{#snippet plusGhost()}
  <div
    class="border-state bg-selection pointer-events-none flex min-w-0 items-center rounded-item border-2 border-dashed px-1.5 text-xs leading-4 font-medium"
    data-testid="calendar-plus-spot"
  >
    <span class="truncate">{m.calendar_new_task()}</span>
  </div>
{/snippet}

{#snippet spanBar(s: EventSpan, day: string, cutStart: boolean, cutEnd: boolean, style: string)}
  {#if s.task}
    {@const t = s.task}
    <!-- A task over several days: one bar from its start to its deadline, in its list's colour
         (vIohy5ee) -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (keys
         open it on its title, the button inside) -->
    <div
      class={cn(
        `flex min-w-0 items-center gap-1.5 px-1.5 text-left text-xs leading-5 select-none pointer-fine:cursor-pointer focus-ring-within ${ROOMY}`,
        cal.taskTint(t),
        cutStart ? 'rounded-l-none' : 'rounded-l-item',
        cutEnd ? 'rounded-r-none' : 'rounded-r-item',
        t.completedAt && 'opacity-55',
      )}
      {style}
      data-testid="calendar-span"
      data-task-id={t.id}
      onclick={(e) => {
        if (!(e.target as HTMLElement).closest('[data-slot=checkbox]')) cal.sel.open(t.id);
      }}
    >
      {#if cal.checks}<TaskCheckbox
          checked={ticked(t)}
          onchange={(c) => void cal.act.toggle(t, c)}
          class={cn(`size-3.5 ${ROOMY_CHECK}`, cal.taskCheck(t))}
          aria-label={t.title}
        />{/if}
      <span
        class={cn('truncate outline-none', t.completedAt && 'line-through')}
        role="button"
        tabindex="0"
        data-open
        data-focus-in
        onkeydown={onActivate(() => cal.sel.open(t.id))}>{t.title || m.untitled()}</span
      >
    </div>
  {:else if s.event}
    <EventButton
      event={s.event}
      {day}
      class={cn(
        `flex min-w-0 items-center gap-1.5 px-1.5 text-left text-xs leading-5 ${ROOMY}`,
        eventTint(s.event.calendar.color, s.event.free),
        TINT_HOVER,
        cutStart ? 'rounded-l-none' : 'rounded-l-item',
        cutEnd ? 'rounded-r-none' : 'rounded-r-item',
      )}
      {style}
      testid="calendar-span"
    >
      <span class="truncate">{s.event.title || m.untitled()}</span>
    </EventButton>
  {/if}
{/snippet}

<!-- ============ The page ============ -->

<!-- A task being dragged shows the closed hand wherever it goes (its chips show the pointer:
     a click opens them). -->
<div
  class={cn(
    'relative flex min-h-0 flex-1 flex-col',
    (place.drag?.moved || place.making?.moved) && 'cursor-grabbing [&_*]:cursor-grabbing!',
  )}
  data-testid="calendar-page"
  style:--cal-line="color-mix(in oklab, var(--border) 80%, transparent)"
  bind:this={place.pageEl}
>
  {#if cal.phone}
    <CalendarPhone {cal} {sched} {place} {bits} />
  {:else}
    <CalendarToolbar {cal} {sched} />
    <div class="relative flex min-h-0 flex-1">
      <div class="flex min-h-0 min-w-0 flex-1 flex-col" data-cal-body>
        {#if cal.range === 'schedule'}
          <div class="min-h-0 flex-1 overflow-y-auto px-5">
            <CalendarAgenda {cal} {place} {bits} />
          </div>
        {:else}
          <CalendarPager {cal} page={deskPage} />
        {/if}
      </div>
      <CalendarPlanPanel {cal} {sched} {place} />
    </div>
    <CalendarNewCard />
  {/if}
</div>

{#if cal.phone}
  <BottomSheet
    bind:open={cal.layersSheet}
    label={m.calendar_layers()}
    testid="calendar-layers-sheet"
  >
    <!-- The title and Configure stay at the top; the rows under them scroll (WR5VGfHi). -->
    <div class="flex shrink-0 items-center gap-2 ps-5 pe-3 pb-1">
      <h3 class="min-w-0 flex-1 truncate text-sm font-medium">{m.calendar_layers()}</h3>
      {#if !app.local}
        <!-- Settings › Calendars, as the sidebar's cog on desktop -->
        <Button
          variant="ghost"
          size="lg"
          class="text-muted-foreground gap-1.5"
          aria-haspopup="dialog"
          data-testid="calendar-layers-configure"
          onclick={() => {
            cal.layersSheet = false;
            ui.settingsSection = 'calendars';
            ui.settings = true;
          }}><Cog class="size-4" />{m.calendar_configure()}</Button
        >
      {/if}
    </div>
    <div
      class="flex min-h-0 flex-col overflow-y-auto overscroll-contain px-3 pb-[calc(env(safe-area-inset-bottom)+1.25rem)]"
      data-sheet-scroll
      data-testid="calendar-layers-scroll"
    >
      <CalendarLayersMenu layers={cal.layers} phone onleave={() => (cal.layersSheet = false)} />
    </div>
  </BottomSheet>
  <BottomSheet
    bind:open={
      () => place.planSheet,
      (o) => {
        place.planSheet = o;
        if (!o) place.slot = null;
      }
    }
    label={m.calendar_to_schedule()}
    testid="calendar-plan-sheet"
  >
    <div class="flex flex-col px-3 pt-1 pb-[calc(env(safe-area-inset-bottom)+1.25rem)]">
      <h3 class="px-2 text-sm font-medium">
        {place.slot
          ? `${cal.timeOf(place.slot.start)} · ${dayLabel(place.slot.day, cal.today)}`
          : m.calendar_to_schedule()}
      </h3>
      <p class="text-muted-foreground px-2 pb-2 text-sm">
        {place.slot ? m.calendar_place_slot() : m.calendar_place_any()}
      </p>
      <div class="flex max-h-[55vh] flex-col overflow-y-auto" data-sheet-scroll>
        {#each sched.phonePlan as t (t.id)}
          <button
            type="button"
            class="active:bg-accent flex min-h-12 items-center gap-3 rounded-control px-2 text-left"
            data-testid="tray-task"
            onclick={() => place.pickToPlace(t)}
          >
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="truncate text-row">{t.title || m.untitled()}</span>
              {#if t.start}<span class="text-destructive text-xs"
                  >{dayLabel(t.start.date, cal.today)}</span
                >{/if}
            </span>
            {#if t.duration}<span class="text-muted-foreground text-xs tabular-nums"
                >{cal.hoursText(t.duration)}</span
              >{/if}
          </button>
        {:else}
          <p class="text-muted-foreground py-6 text-center text-sm">{m.calendar_plan_nothing()}</p>
        {/each}
      </div>
    </div>
  </BottomSheet>
{/if}
