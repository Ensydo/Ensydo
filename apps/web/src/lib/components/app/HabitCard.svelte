<script lang="ts">
  import { weekStartsOn } from '#lib/format.svelte.js';
  import { onActivate } from '#lib/activate.js';
  import { tip } from '#lib/tip.js';
  import { m } from '#lib/i18n.js';
  import Flame from '@lucide/svelte/icons/flame';
  import { habitStats, routineStats } from '@ensydo/kernel';
  import { habitIcon, type CheckinChange } from '#lib/habits.js';
  import {
    choreDue,
    lastText,
    oftenLabel,
    progressText,
    listPeople,
    turnFor,
    turnText,
  } from '#lib/routine-view.js';
  import { withTaps } from '#lib/habit-taps.svelte.js';
  import { colorText } from '#lib/lists.js';
  import type { Habit } from '#lib/tasks.js';
  import type { RoutineLabelOf } from '#lib/routine-groups.js';
  import RoutineLabel from './RoutineLabel.svelte';
  import type { Attachment } from 'svelte/attachments';
  import { cn } from '#lib/utils.js';
  import HabitCheck from './HabitCheck.svelte';
  import HabitHistory from './HabitHistory.svelte';
  import ListIcon from './ListIcon.svelte';
  import RoutineKindMark from './RoutineKindMark.svelte';
  import MemberAvatar from './MemberAvatar.svelte';
  import SharedFaces from './SharedFaces.svelte';
  import RoutineDescription from './RoutineDescription.svelte';
  import { prefs } from '#lib/prefs.svelte.js';
  import { app } from '#lib/app.svelte.js';

  /**
   * A habit on the Habits page: name, goal, streak, today's check, and its history (week and
   * month: a tap on a day checks it off). Compact: one line with how often it was done instead of
   * the history. Routines (4hmBGNL8): Do shows its amount ("12 / 20 pages") and streak, Avoid
   * its days without ("9 days without") and slips against a limit ("1 / 2"), a chore when it's
   * due ("Due in 3 days", "2 days overdue"), who did it last and whose turn it is.
   */
  let {
    habit: stored,
    today,
    mode,
    dense = false,
    yearWeeks,
    selected = false,
    drag,
    placeholder = false,
    onselect,
    oncheckin,
    ontap,
    onadd,
    label,
  }: {
    habit: Habit;
    today: string;
    mode: 'year' | 'week' | 'month' | 'compact';
    /** Phones' Month: two cards side by side, smaller */
    dense?: boolean;
    /**
     * Year: the weeks that fit, worked out by the page (0: not known yet, the grid waits; unset:
     * the grid measures itself, as the drag's copy does)
     */
    yearWeeks?: number;
    selected?: boolean;
    /** Makes it draggable (SortableHabit) */
    drag?: Attachment<HTMLElement>;
    /** It's being dragged: what stays in its place, faded */
    placeholder?: boolean;
    /** Opens the details; none: the card is only shown (a watched routine, 6p0xZrPZ) */
    onselect?: () => void;
    oncheckin: (date: string, change: CheckinChange) => void;
    /** A tap on today's ring (HabitUi.tap); false when it only asked */
    ontap: () => boolean | void;
    /** A long press on the ring: today's Add sheet */
    onadd?: () => void;
    /**
     * A small chip in the details (the Routines page, 2026-12-04): the real list it's in, grouped
     * by category, or its category, grouped by list
     */
    label?: RoutineLabelOf;
  } = $props();

  /** As tapped: a tap shows in its frame, the write takes its turn (RB30etuU) */
  const habit = $derived(withTaps(stored));
  const kind = $derived(habit.routine.kind);
  const stats = $derived(routineStats(habit.data, today, weekStartsOn()));
  /** Compact's rate: Do's share of days or weeks done (habits.ts's stats) */
  const rate = $derived(
    kind === 'build' && habit.routine.often.type === 'times' && habit.routine.often.per !== 'month'
      ? habitStats(habit.data, today, weekStartsOn())
      : null,
  );
  /** How far today ("4/6", "12 / 20 pages") or this week ("2/3"); empty for once a day */
  const progress = $derived(progressText(habit, today));
  const me = $derived(app.personalSpace);
  const nameOf = (id: string) =>
    app.nameOf(id, app.membersOf(habit.listId ?? '').find((p) => p.id === id)?.email ?? null);
  /** A chore: when it's due, who did it last, whose turn it is */
  const due = $derived(kind === 'chore' ? choreDue(habit, today) : null);
  const last = $derived(kind === 'chore' ? lastText(habit, today, me, nameOf) : null);
  const turn = $derived.by(() => {
    if (kind !== 'chore' || !habit.listId) return null;
    const id = turnFor(habit, listPeople(app.membersOf(habit.listId), me));
    return id ? turnText(id, me, nameOf) : null;
  });
  /** (6p0xZrPZ) Someone else's routine this user watches: whose it is (the list's owner) */
  const owner = $derived.by(() => {
    if (!habit.watching) return null;
    const id = app.spaces.find((s) => s.id === habit.listId)?.owner;
    return id ? nameOf(id) : null;
  });
  /** A Together habit: the others who checked in today */
  const together = $derived(
    habit.listId && habit.mode === 'together'
      ? Object.keys(habit.byPerson).filter(
          (id) => id !== app.personalSpace && (habit.byPerson[id]?.[today]?.count ?? 0) > 0,
        )
      : [],
  );
</script>

<!-- The whole card opens the details; the check and the days (buttons inside) only check off. For
     the keyboard and screen readers its icon and text are that button: the others are beside it, not
     in it. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<div
  class={cn(
    'flex min-w-0 flex-col rounded-surface transition-colors',
    onselect && 'focus-ring-within cursor-pointer',
    dense ? 'gap-2 p-2' : 'gap-3 p-3',
    // A faint wash of the habit's own colour, no outline
    // Fainter on the light page, where full tints read loud
    selected
      ? 'bg-current/10 dark:bg-current/15'
      : onselect
        ? 'bg-current/4 hover:bg-current/8 dark:bg-current/7 dark:hover:bg-current/12'
        : 'bg-current/4 dark:bg-current/7',
    placeholder && 'opacity-40',
    // Year: a card out of sight isn't laid out or painted until it's scrolled to (its ~370 days)
    mode === 'year' && '[content-visibility:auto] [contain-intrinsic-size:auto_10rem]',
    colorText(habit.color) || 'habit-neutral',
  )}
  {@attach drag}
  role="group"
  aria-label={habit.name || m.untitled()}
  data-testid="habit"
  data-habit-id={habit.id}
  data-selected={(onselect && selected) || undefined}
  data-watching={habit.watching || undefined}
  onclick={onselect}
>
  <div class={cn('flex items-center', dense ? 'gap-2' : 'gap-3')}>
    <!-- (A click on it is the card's) -->
    <div
      class={cn('flex min-w-0 flex-1 items-center outline-none', dense ? 'gap-2' : 'gap-3')}
      {...onselect && {
        role: 'button',
        tabindex: 0,
        'aria-pressed': selected,
        'data-focus-in': '',
        onkeydown: onActivate(onselect),
      }}
    >
      <span
        class={cn(
          'tint-mark relative flex shrink-0 items-center justify-center rounded-control bg-current/8 dark:bg-current/12',
          dense ? 'size-8 max-[359px]:hidden' : 'size-8',
        )}
        data-routine-icon
      >
        <ListIcon list={habitIcon(habit)} class="size-4.5 text-base" />
      </span>
      <div class="min-w-0 flex-1">
        <!-- In a list someone else is in: their faces after the name, so shared routines stand out
           from the user's own (FuAHxeXh) -->
        <div class="flex min-w-0 items-center gap-1.5">
          <div class="text-foreground truncate text-sm font-medium" data-testid="habit-name">
            {habit.name || m.untitled()}
          </div>
          <SharedFaces listId={habit.listId} class="space-x-0.5" avatarClass="size-3.5" />
        </div>
        <!-- Its description, when the View options show them (PPEBEJPI) -->
        {#if habit.description && prefs.routinesDescriptions.current}
          <RoutineDescription text={habit.description} class="text-micro block" />
        {/if}
        {#if dense}
          <!-- Side by side on a phone: one thing under the name (fewer
             details), what tells most about now: when a chore is due, Avoid's days without, how
             far today, else the streak -->
          <div class="text-muted-foreground text-micro flex items-center gap-1 tabular-nums">
            {#if due}
              <span
                class={cn('truncate', due.days < 0 && 'text-warning font-medium')}
                data-testid="habit-due">{due.text}</span
              >
            {:else if kind === 'avoid'}
              <span class="text-foreground truncate" data-testid="habit-without"
                >{m.routine_card_days_without({ count: stats.streak ?? 0 })}</span
              >
            {:else if progress}
              <span class="text-foreground truncate" data-testid="habit-card-progress"
                >{progress}</span
              >
            {:else if stats.streak}
              <span class="text-foreground flex items-center gap-0.5" data-testid="habit-streak">
                <Flame
                  class="size-3 text-warning"
                  role="img"
                  aria-label={m.streak_setting()}
                />{stats.streak}
              </span>
            {:else}
              <span class="truncate">{oftenLabel(habit.routine)}</span>
            {/if}
          </div>
        {:else}
          <div class="text-muted-foreground flex items-center gap-2 text-xs">
            <RoutineKindMark {kind} />
            {#if owner}
              <span class="max-w-1/2 shrink-0 truncate" data-testid="habit-watched-owner"
                >{owner}</span
              >
            {/if}
            {#if due}
              <span
                class={cn('truncate', due.days < 0 && 'text-warning font-medium')}
                data-testid="habit-due">{due.text}</span
              >
            {:else if kind === 'avoid'}
              <span class="text-foreground truncate" data-testid="habit-without"
                >{m.routine_card_days_without({ count: stats.streak ?? 0 })}</span
              >
            {:else}
              <span class="truncate">{oftenLabel(habit.routine)}</span>
            {/if}
            {#if progress}
              <span class="text-foreground shrink-0 tabular-nums" data-testid="habit-card-progress"
                >{progress}</span
              >
            {/if}
            {#if kind === 'build' && stats.streak}
              <span class="text-foreground flex items-center gap-0.5" data-testid="habit-streak">
                <Flame
                  class="size-3 text-warning"
                  role="img"
                  aria-label={m.streak_setting()}
                />{stats.streak}
              </span>
            {/if}
            {#if label}<RoutineLabel {label} />{/if}
            {#if mode === 'compact' && rate && rate.rate !== null}
              <span
                {...tip(rate.unit === 'week' ? m.stat_rate_weeks() : m.stat_rate_days())}
                data-testid="habit-card-rate">{Math.round(rate.rate * 100)}%</span
              >
            {/if}
          </div>
          {#if last || turn}
            <div class="text-muted-foreground flex items-center gap-2 text-xs">
              {#if turn}<span class="text-foreground shrink-0" data-testid="habit-turn">{turn}</span
                >{/if}
              {#if last}<span class="truncate" data-testid="habit-last">{last}</span>{/if}
            </div>
          {/if}
        {/if}
      </div>
    </div>
    {#if together.length}
      <span class="flex -space-x-1" data-testid="habit-together-today">
        {#each together.slice(0, 3) as id (id)}
          <MemberAvatar userId={id} email={null} class="ring-card size-4 ring-2" />
        {/each}
      </span>
    {/if}
    {#if habit.takesPart}
      <HabitCheck {habit} {today} {ontap} onhold={onadd} />
    {/if}
  </div>
  {#if !habit.takesPart && !habit.watching}
    <p class="text-muted-foreground text-xs" data-testid="habit-not-joined">
      {m.habit_not_joined()}
    </p>
  {:else if mode === 'year' && yearWeeks === 0}
    <!-- (The page's width not read yet: the grid's room, for the frame before it is) -->
    <div class="h-[90px]"></div>
  {:else if mode !== 'compact'}
    <!-- Week and month take taps like the details' calendar; the year's squares are too small. -->
    <HabitHistory
      {habit}
      {mode}
      {today}
      weeks={mode === 'year' ? (yearWeeks ?? 53) : 7}
      fitted={mode === 'year' && !!yearWeeks}
      {dense}
      onday={mode === 'year' || habit.watching ? undefined : oncheckin}
      monthNav={false}
    />
  {/if}
</div>
