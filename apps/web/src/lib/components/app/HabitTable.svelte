<script lang="ts">
  import { weekStartsOn } from '#lib/format.svelte.js';
  import { dayLabel } from '#lib/dates.js';
  import { m } from '#lib/i18n.js';
  import Check from '@lucide/svelte/icons/check';
  import Flame from '@lucide/svelte/icons/flame';
  import { dayProgress, routineStats, shiftDate } from '@ensydo/kernel';
  import { onActivate } from '#lib/activate.js';
  import { habitIcon, weekdayName, type CheckinChange } from '#lib/habits.js';
  import {
    dayOf,
    dayPie,
    dayTap,
    onFill,
    routineFill,
    routineStateLabel,
    tapChange,
  } from '#lib/routine-view.js';
  import { withTaps } from '#lib/habit-taps.svelte.js';
  import { colorText } from '#lib/lists.js';
  import type { Habit } from '#lib/tasks.js';
  import type { Attachment } from 'svelte/attachments';
  import { cn } from '#lib/utils.js';
  import ListIcon from './ListIcon.svelte';
  import SharedFaces from './SharedFaces.svelte';
  import type { RoutineLabelOf } from '#lib/routine-groups.js';
  import RoutineLabel from './RoutineLabel.svelte';
  import RoutineDescription from './RoutineDescription.svelte';
  import { prefs } from '#lib/prefs.svelte.js';
  import SkipMark from './SkipMark.svelte';
  import SortableHabit from './SortableHabit.svelte';

  /**
   * The Habits page as a table (like Loop): a row per habit, the last days as columns up to today.
   * A tap on a day checks it off: once-a-day habits cycle through done, skipped and nothing (like
   * the calendars), count habits count up and start over after the goal (like today's check). A
   * tap on the habit opens its details; with `group`, rows are dragged to reorder them.
   */
  let {
    habits,
    today,
    days,
    shown = days,
    header = true,
    testid = 'habits-table',
    selectedId = null,
    group,
    source = null,
    onselect,
    oncheckin,
    onadd,
    ontoday,
    labelOf,
  }: {
    /** The days-only header over every group's rows has its own */
    testid?: string;
    habits: Habit[];
    today: string;
    /** How many days, today the last */
    days: number;
    /**
     * How many of them fit (PPEBEJPI): fewer than `days`, the days are a window of that many,
     * today at its right edge, moved sideways by the page (`--days-x` on an ancestor, routines-days.ts)
     */
    shown?: number;
    /** The days' names and dates on top */
    header?: boolean;
    selectedId?: string | null;
    /** Inside the Habits page's drag area: the rows' category ('' for none) */
    group?: string;
    /** The habit being dragged, while one is */
    source?: string | null;
    onselect: (id: string) => void;
    oncheckin: (id: string, date: string, change: CheckinChange) => void;
    /** A day's Add sheet (Avoid's slips: never logged by a stray tap) */
    onadd?: (id: string, date: string) => void;
    /** Today's tap of a chore: as its ring's (HabitUi.tap: who did it on someone else's turn) */
    ontoday?: (h: Habit) => void;
    /** A row's small label (the Routines page: its list or category, RoutineLabel) */
    labelOf?: (h: Habit) => RoutineLabelOf | undefined;
  } = $props();

  const dates = $derived(Array.from({ length: days }, (_, i) => shiftDate(today, i - days + 1)));
  /** Fewer fit than there are: a window onto them, its sides cutting a column in two on purpose */
  const windowed = $derived(shown < days);
  /**
   * The window's width: `shown` columns of 1.75rem, 0.25rem apart, and 0.125rem each side where
   * the edge columns' rings show (pulled back out by as much: the columns stay where they were)
   */
  const windowWidth = $derived(`${shown * 2}rem`);

  /** Counts and amounts count up a step and start over after the goal; Avoid opens the day */
  function tap(h: Habit, date: string) {
    // Someone else's routine this user only watches (6p0xZrPZ): its days are only shown
    if (h.watching) return;
    if (h.routine.kind === 'avoid') {
      onadd?.(h.id, date);
      return;
    }
    if (h.routine.kind === 'chore' && date === today && ontoday) {
      ontoday(h);
      return;
    }
    const cycle = dayTap(h, date);
    oncheckin(h.id, date, cycle === 'edit' ? tapChange(h, date) : cycle);
  }
</script>

<div class="flex flex-col" data-testid={testid}>
  {#if header}
    <div class="text-muted-foreground flex items-end gap-1 pb-1 text-micro" aria-hidden="true">
      <span class="flex-1"></span>
      <div
        class={cn('flex shrink-0 justify-end', windowed && '-mx-0.5 overflow-x-clip px-0.5')}
        style:width={windowed ? windowWidth : undefined}
        data-days-window={windowed || undefined}
        data-clips={windowed || undefined}
      >
        <div class="days-strip flex shrink-0 gap-1">
          {#each dates as d (d)}
            <span class="flex w-7 flex-col items-center leading-tight" data-day={d}>
              <span>{weekdayName(new Date(`${d}T12:00`).getDay(), 'narrow')}</span>
              <span class={cn('tabular-nums', d === today && 'text-foreground font-semibold')}
                >{Number(d.slice(8))}</span
              >
            </span>
          {/each}
        </div>
      </div>
    </div>
  {/if}
  <div class="flex flex-col gap-0.5" data-habit-grid data-routine-group={group}>
    {#each habits as h, i (h.id)}
      {#if group === undefined}
        {@render row(h)}
      {:else}
        <SortableHabit id={h.id} index={i} {group} {source}>
          {#snippet children(drag, dragging)}{@render row(h, drag, dragging)}{/snippet}
        </SortableHabit>
      {/if}
    {/each}
  </div>
</div>

{#snippet row(stored: Habit, drag?: Attachment<HTMLElement>, dragging = false)}
  <!-- As tapped: a tap shows in its frame, the write takes its turn (RB30etuU) -->
  {@const h = withTaps(stored)}
  {@const stats = routineStats(h.data, today, weekStartsOn())}
  {@const described = !!h.description && prefs.routinesDescriptions.current}
  <div
    class={cn(
      'flex items-center gap-1 rounded-md py-0.5',
      dragging && 'opacity-40',
      colorText(h.color) || 'habit-neutral',
    )}
    data-testid="habit"
    data-habit-id={h.id}
    {@attach drag}
  >
    <div
      class={cn(
        'hover:bg-accent focus-ring flex h-9 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2',
        selectedId === h.id && 'bg-accent hover:bg-accent',
      )}
      role="button"
      tabindex="0"
      aria-pressed={selectedId === h.id}
      onclick={() => onselect(h.id)}
      onkeydown={onActivate(() => onselect(h.id))}
    >
      <ListIcon list={habitIcon(h)} class="size-4.5 shrink-0" />
      <span
        class={cn(
          'text-foreground min-w-0 truncate text-sm',
          described && 'max-w-[70%] shrink-0',
          // Room for a few letters before a label (it gives way first)
          labelOf?.(h) && 'min-w-14',
        )}
        data-testid="habit-name">{h.name || m.untitled()}</span
      >
      <!-- Its description after the name, when the View options show them (PPEBEJPI) -->
      {#if described}
        <RoutineDescription text={h.description} class="text-xs" />
      {/if}
      <!-- Shared: their faces after the name, as on the cards (FuAHxeXh) -->
      <SharedFaces listId={h.listId} class="shrink-0 space-x-0.5" avatarClass="size-3.5" />
      <!-- The label gives way first where the row is narrow (phones): the name stays readable -->
      {#if labelOf?.(h)}{@const label = labelOf(h)!}<RoutineLabel
          {label}
          class="min-w-9 shrink-[4]"
        />{/if}
      {#if h.routine.kind === 'build' && stats.streak}
        <span
          class="text-muted-foreground flex shrink-0 items-center gap-0.5 text-xs tabular-nums"
          data-testid="habit-streak"
          ><Flame
            class="text-warning size-3"
            role="img"
            aria-label={m.streak_setting()}
          />{stats.streak}</span
        >
      {/if}
      <span class="flex-1"></span>
    </div>
    <!-- Its days; a window onto them when not all fit (clipped sideways only: rings show) -->
    <div
      class={cn('flex shrink-0 justify-end', windowed && '-mx-0.5 overflow-x-clip px-0.5')}
      style:width={windowed ? windowWidth : undefined}
      data-days-window={windowed || undefined}
      data-clips={windowed || undefined}
    >
      <div class="days-strip flex shrink-0 gap-1">
        {#each dates as d (d)}
          {@const s = dayOf(h, d, today)}
          {@const count = h.data.checkins[d]?.count ?? 0}
          {@const target = dayProgress(h.data, d).need}
          <button
            type="button"
            class={cn(
              'focus-ring relative flex size-7 shrink-0 items-center justify-center rounded-full text-micro font-medium tabular-nums disabled:cursor-default',
              routineFill(s),
              dayPie(h, d, s).cls,
              d === today && 'ring-foreground/60 ring-1',
            )}
            style={dayPie(h, d, s).style}
            aria-label={m.habit_day({
              name: h.name,
              date: dayLabel(d, today),
              state: routineStateLabel(h, d, s),
            })}
            data-date={d}
            data-state={s}
            disabled={h.watching}
            onclick={() => tap(h, d)}
          >
            {#if h.routine.kind !== 'avoid' && count >= target}<Check
                class="size-3.5 text-tint-on"
                strokeWidth={3}
              />{:else if count > 0 && s !== 'partial'}<span
                class={onFill(s) ? 'text-tint-on-text' : 'text-foreground'}>{count}</span
              >{:else if s === 'skipped'}<SkipMark class="inset-0 m-auto size-4" />{/if}
          </button>
        {/each}
      </div>
    </div>
  </div>
{/snippet}

<style>
  /* Moved sideways by the page (HabitsPage: --days-x, 0 with today at the right edge) */
  [data-days-window] {
    touch-action: pan-y;
  }
  [data-days-window] > .days-strip {
    translate: var(--days-x, 0px) 0;
  }
</style>
