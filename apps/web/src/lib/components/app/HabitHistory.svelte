<script lang="ts">
  import type { Attachment } from 'svelte/attachments';
  import { tip } from '#lib/tip.js';
  import { m } from '#lib/i18n.js';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { credits, shiftDate, weekOf, type RoutineDayState } from '@ensydo/kernel';
  import { app } from '#lib/app.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { dayLabel, dayMonth } from '#lib/dates.js';
  import { weekdayName, type CheckinChange } from '#lib/habits.js';
  import {
    dayOf,
    dayPie,
    dayTap,
    onFill,
    routineFill as fill,
    routineStateLabel,
  } from '#lib/routine-view.js';
  import { weekDays, weekStartsOn } from '#lib/format.svelte.js';
  import { intlLocale } from '#lib/i18n.js';
  import type { Habit } from '#lib/tasks.js';
  import { cn } from '#lib/utils.js';
  import SkipMark from './SkipMark.svelte';
  import SheetDone from './SheetDone.svelte';
  import SheetMenu from './SheetMenu.svelte';
  import MemberAvatar from './MemberAvatar.svelte';
  import RoutineAmount from './RoutineAmount.svelte';
  import { IsMobile } from '#lib/hooks/is-mobile.svelte.js';
  import { yearWeeksFor } from '#lib/routine-view.js';
  import { clientWidth } from '#lib/observed-size.js';
  import { afterFirstFrame } from '#lib/calm.js';
  import { untrack } from 'svelte';

  /**
   * A habit's history: a year grid (a square per day, weeks as columns, the newest on the right),
   * the last 7 days, or a month calendar. Days take the habit's colour (text colour of the
   * parent). With `onday`, past days are buttons: once-a-day habits cycle through done, skipped
   * and nothing (`dayTap`); counts, amounts and Avoid's slips open the day's Add sheet
   * (RoutineAmount). A tap on a day stays with it: a card around it doesn't open its details.
   * Routines (4hmBGNL8): Avoid's kept days fill like done ones, its slips calm orange; a chore in a
   * shared list has a small face of who it's credited to on each done day of the month.
   */
  let {
    habit,
    mode,
    today,
    onday,
    weeks = 53,
    monthNav = true,
    dense = false,
    fitted = false,
    later = false,
  }: {
    habit: Habit;
    mode: 'year' | 'week' | 'month';
    today: string;
    onday?: (date: string, change: CheckinChange) => void;
    /** Year grid: at most how many weeks (fewer where there's no room: whole ones only) */
    weeks?: number;
    /** Month calendar with `onday`: the month's name and buttons to the ones before */
    monthNav?: boolean;
    /** Month: small, for cards side by side (phones' Month, two columns; no day numbers) */
    dense?: boolean;
    /**
     * Year: `weeks` is what fits, worked out by the page from its width (HabitsPage): no grid of
     * its own measuring itself (built at 53 weeks, measured, built again: Year took ~4× as long)
     */
    fitted?: boolean;
    /**
     * Its days built after the tap's first frame, in their place meanwhile only blanks of their
     * size (a habit's sheet: its year and month were ~450 elements built before it moved,
     * eoAHOVCm; docs/development.md#a-tap-does-only-its-first-frame). The sheet is as high either
     * way, and still below the screen in that frame.
     */
    later?: boolean;
  } = $props();
  const deferred = untrack(() => later);
  let built = $state(!deferred);
  if (deferred) void afterFirstFrame(() => (built = true));

  /** Counts and amounts: the day being edited, and its button the editor points at */
  let editing = $state<{ date: string; anchor: HTMLElement } | null>(null);
  const edited = $derived(editing && { date: editing.date });
  /** Whether a day's tap opens its editor (anything but plain once-a-day) */
  const edits = $derived(dayTap(habit, today) === 'edit');
  /** Phones: the editor is a bottom sheet (Vs2rG8qZ), still showing its day while it closes */
  const phone = new IsMobile(640);
  let shownDay = $state<NonNullable<typeof edited> | null>(null);
  $effect(() => {
    if (edited) shownDay = edited;
  });
  function tapDay(date: string, anchor: HTMLElement) {
    const tap = dayTap(habit, date);
    if (tap === 'edit') editing = { date, anchor };
    else onday?.(date, tap);
  }

  const stateOf = (date: string) => dayOf(habit, date, today);
  const label = (date: string, s: RoutineDayState) =>
    m.habit_day({
      name: habit.name,
      date: dayLabel(date, today),
      state: routineStateLabel(habit, date, s),
    });
  /**
   * What a day's button says: in the month its number shows, so "Today" and "Yesterday" say their
   * date too (speech control finds a button by what's on it)
   */
  const said = (date: string, s: RoutineDayState) => {
    const day = dayLabel(date, today);
    const named = mode === 'month' && (date === today || date === shiftDate(today, -1));
    return m.habit_day({
      name: habit.name || m.untitled(),
      date: named ? `${day}, ${dayMonth(date)}` : day,
      state: routineStateLabel(habit, date, s),
    });
  };

  /** A chore in a shared list: who each done day is credited to (the last of the day) */
  const faces = $derived.by(() => {
    if (habit.routine.kind !== 'chore' || !habit.listId) return null;
    const by: Record<string, string> = {};
    for (const c of credits(habit.byPerson, habit.routine.amount)) by[c.date] = c.member;
    return by;
  });
  const emailOf = (id: string) =>
    app.membersOf(habit.listId ?? '').find((p) => p.id === id)?.email ?? null;

  const thisWeek = $derived(weekOf(today, weekStartsOn()));
  /**
   * Year grid: its width, so only whole weeks show (a 10 px square and a 3 px gap each). Until
   * it's measured (after the frame's layout, before its paint), no more than the screen's width
   * holds: built at 53 weeks on a phone, most of them went again in the same frame (gKHkGl2Q).
   * (`screen`, not `innerWidth`: that lays the page out, in the tap that builds it.)
   */
  let yearWidth = $state(0);
  const shownWeeks = $derived(
    fitted ? weeks : Math.max(1, Math.min(weeks, yearWeeksFor(yearWidth || screen.width))),
  );
  /**
   * Year: a day's words for its tooltip, made as the pointer comes to it, not for each of the
   * year's ~370 days as it's built (the dates' formatting was most of Year's time)
   */
  const nameDays: Attachment<HTMLElement> = (el) => {
    el.addEventListener('pointerover', nameDay);
    return () => el.removeEventListener('pointerover', nameDay);
  };
  function nameDay(e: PointerEvent) {
    const el = (e.target as Element | null)?.closest<HTMLElement>('[data-date]');
    if (!el) return;
    // Made again each time: the day may have been checked off since
    const date = el.dataset.date!;
    if (date <= today) el.dataset.tip = label(date, stateOf(date));
  }
  const columns = $derived(
    Array.from({ length: shownWeeks }, (_, i) => shiftDate(thisWeek, -7 * (shownWeeks - 1 - i))),
  );

  /** Month calendar: the month shown (its first day) */
  let month = $state('');
  const shownMonth = $derived(month || `${today.slice(0, 7)}-01`);
  function moveMonth(by: number) {
    const [y, mo] = shownMonth.split('-').map(Number) as [number, number];
    const d = new Date(Date.UTC(y, mo - 1 + by, 1));
    month = d.toISOString().slice(0, 10);
  }
  const monthDays = $derived.by(() => {
    const first = shownMonth;
    const start = weekOf(first, weekStartsOn());
    const days: (string | null)[] = [];
    for (let d = start; d < first; d = shiftDate(d, 1)) days.push(null);
    for (let d = first; d.slice(0, 7) === first.slice(0, 7); d = shiftDate(d, 1)) days.push(d);
    return days;
  });
  const monthName = $derived(
    new Date(`${shownMonth}T12:00`).toLocaleDateString(intlLocale(), {
      month: 'long',
      year: shownMonth.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
    }),
  );
</script>

<!-- The number goes in its own span: the day's background is the habit's colour (currentColor). -->
<!-- `skip`: where a skipped day's mark goes (SkipMark's class), 'tiny' for a line across it. -->
{#snippet day(
  date: string,
  cls: string,
  content?: string,
  contentCls = '',
  skip = 'inset-0 m-auto size-[55%]',
)}
  {@const s = stateOf(date)}
  {#if onday && date <= today}
    <button
      type="button"
      class={cn(
        cls,
        fill(s),
        mode !== 'year' && dayPie(habit, date, s).cls,
        date === today && 'ring-foreground/60 ring-1',
        'cursor-pointer',
      )}
      style={mode !== 'year' ? dayPie(habit, date, s).style : undefined}
      aria-label={said(date, s)}
      data-date={date}
      data-state={s}
      data-today={date === today || undefined}
      data-future={date > today || undefined}
      aria-haspopup={edits ? 'dialog' : undefined}
      onclick={(e) => {
        e.stopPropagation();
        tapDay(date, e.currentTarget);
      }}
      >{#if content}<span class={contentCls}>{content}</span>{/if}{@render mark(
        s,
        skip,
        date,
      )}</button
    >
  {:else}
    <span
      class={cn(
        cls,
        fill(s),
        mode !== 'year' && dayPie(habit, date, s).cls,
        date === today && 'ring-foreground/60 ring-1',
      )}
      style={mode !== 'year' ? dayPie(habit, date, s).style : undefined}
      {...tip(date <= today ? label(date, s) : undefined)}
      data-date={date}
      data-state={s}
      data-today={date === today || undefined}
      data-future={date > today || undefined}
      >{#if content}<span class={contentCls}>{content}</span>{/if}{@render mark(
        s,
        skip,
        date,
      )}</span
    >
  {/if}
{/snippet}

{#snippet mark(s: RoutineDayState, skip: string, date: string)}
  {#if s === 'skipped'}<SkipMark tiny={skip === 'tiny'} class={skip === 'tiny' ? '' : skip} />{/if}
  {@const face = mode === 'month' && s === 'done' ? faces?.[date] : undefined}
  {#if face}
    <!-- Who it's credited to: a small face in the corner -->
    <span
      class="absolute -right-0.5 -bottom-0.5 flex"
      data-testid="habit-day-face"
      data-member={face}
    >
      <MemberAvatar userId={face} email={emailOf(face)} class="ring-card size-3.5 ring-1" />
    </span>
  {/if}
{/snippet}

{#snippet yearDays()}
  {#if !built}
    <!-- (One week's column of blanks: as high as the year) -->
    <div class="flex shrink-0 flex-col gap-[3px]" aria-hidden="true">
      {#each weekDays() as _, i (i)}<span class="size-2.5"></span>{/each}
    </div>
  {:else}
    <div class="flex shrink-0 gap-[3px]">
      {#each columns as monday (monday)}
        <div class="flex flex-col gap-[3px]">
          {#each weekDays() as _, i (i)}
            {@const date = shiftDate(monday, i)}
            {#if date > today}
              <span class="size-2.5"></span>
            {:else}
              <!-- Plain classes, no tooltip words yet (nameDay): a year is ~370 of these a routine -->
              {@const s = stateOf(date)}
              <span
                class="relative block size-2.5 rounded-xs {fill(s)}{date === today
                  ? ' ring-foreground/60 ring-1'
                  : ''}"
                data-date={date}
                data-state={s}
                data-today={date === today || undefined}
                >{#if s === 'skipped'}<SkipMark tiny />{/if}</span
              >
            {/if}
          {/each}
        </div>
      {/each}
    </div>
  {/if}
{/snippet}

{#if mode === 'year'}
  <!-- p-px: room for the ring of today's day, which sits at the edge. -->
  {#if fitted}
    <div class="flex justify-end overflow-hidden p-px" data-testid="habit-year" {@attach nameDays}>
      {@render yearDays()}
    </div>
  {:else}
    <div
      class="flex justify-end overflow-hidden p-px"
      data-testid="habit-year"
      {@attach clientWidth((w) => (yearWidth = w))}
      {@attach nameDays}
    >
      {@render yearDays()}
    </div>
  {/if}
{:else if mode === 'week'}
  <!-- p-px: room for the ring of today's day, which ends the strip. -->
  <div class="flex justify-between gap-1 p-px" data-testid="habit-week">
    {#each Array.from({ length: 7 }, (_, i) => shiftDate(today, i - 6)) as date (date)}
      <div class="flex flex-col items-center gap-1">
        <span class="text-muted-foreground text-micro">
          {weekdayName(new Date(`${date}T12:00`).getDay(), 'narrow')}
        </span>
        {@render day(date, 'relative block size-7 rounded-full')}
      </div>
    {/each}
  </div>
{:else}
  <div class="flex flex-col gap-1.5" data-testid="habit-month">
    {#if onday && monthNav}
      <div class="flex items-center gap-1">
        <span class="flex-1 text-sm font-medium capitalize">{monthName}</span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={m.month_previous()}
          onclick={() => moveMonth(-1)}
        >
          <ChevronLeft />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={m.month_next()}
          disabled={shownMonth.slice(0, 7) >= today.slice(0, 7)}
          onclick={() => moveMonth(1)}
        >
          <ChevronRight />
        </Button>
      </div>
    {/if}
    <!-- p-px: room for the ring of today's day in the first or last column (once cut on CI). -->
    <div
      class={cn('grid grid-cols-7 p-px text-center', dense ? 'gap-0.5' : 'gap-1')}
      data-dense={dense || undefined}
    >
      {#each weekDays() as d (d)}
        <span class="text-muted-foreground text-micro">{weekdayName(d, 'narrow')}</span>
      {/each}
      {#each monthDays as date, i (date ?? `pad${i}`)}
        {#if !date || !built}
          <!-- (A blank of a day's size: no day there, or not built yet) -->
          <span class={date ? 'aspect-square' : undefined}></span>
        {:else}
          {@const s = stateOf(date)}
          {@render day(
            date,
            cn(
              'relative flex aspect-square items-center justify-center rounded-full tabular-nums',
              dense ? 'leading-none' : 'text-xs',
            ),
            dense ? undefined : String(Number(date.slice(8))),
            onFill(s)
              ? 'text-tint-on-text'
              : date > today
                ? 'text-muted-foreground'
                : 'text-foreground',
            // (Beside the day's number, in its corner; without numbers, in the middle, a little
            // larger)
            dense ? 'inset-0 m-auto size-[60%]' : 'top-0.5 right-0.5 size-2.5',
          )}
        {/if}
      {/each}
    </div>
  </div>
{/if}

{#snippet dayEditor(e: NonNullable<typeof edited>)}
  <RoutineAmount {habit} date={e.date} open={!!editing} onchange={(c) => onday?.(e.date, c)} />
{/snippet}

{#if onday && edits}
  {#if phone.current}
    <!-- Phones: the app's bottom sheet (Vs2rG8qZ); it keeps the day it was opened for while it
         closes. -->
    <SheetMenu
      bind:open={() => !!editing, (o) => !o && (editing = null)}
      title={shownDay ? dayLabel(shownDay.date, today) : ''}
      testid="habit-day-editor"
    >
      {#snippet action()}<SheetDone onclick={() => (editing = null)} />{/snippet}
      {#if shownDay}<div class="flex flex-col gap-2 px-3 pb-1">
          {@render dayEditor(shownDay)}
        </div>{/if}
    </SheetMenu>
  {:else}
    <Popover.Root open={!!editing} onOpenChange={(o) => !o && (editing = null)}>
      <Popover.Content
        customAnchor={editing?.anchor}
        side="top"
        class="w-56 gap-2"
        data-testid="habit-day-editor"
      >
        {#if edited}
          <p class="text-muted-foreground text-xs font-medium">{dayLabel(edited.date, today)}</p>
          {@render dayEditor(edited)}
        {/if}
      </Popover.Content>
    </Popover.Root>
  {/if}
{/if}
