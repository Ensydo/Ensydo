<script lang="ts">
  import { dayProgress, joinHabit } from '@ensydo/kernel';
  import { app } from '#lib/app.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { habitIcon, type CheckinChange } from '#lib/habits.js';
  import { doneOn, progressText } from '#lib/routine-view.js';
  import { m } from '#lib/i18n.js';
  import { withTaps } from '#lib/habit-taps.svelte.js';
  import { colorText } from '#lib/lists.js';
  import { swipeable } from '#lib/swipe.js';
  import { ROW_TITLE } from '#lib/task-title.js';
  import type { Habit, List } from '#lib/tasks.js';
  import { cn } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import HabitCheck from './HabitCheck.svelte';
  import ListIcon from './ListIcon.svelte';
  import MemberAvatar from './MemberAvatar.svelte';
  import SharedFaces from './SharedFaces.svelte';

  /**
   * A habit's row beside tasks (ListHabits), behaving like a task's (lAvI6WPN): today's check, the
   * name and right after it its details (how far today or this week, who checked in, Today's list),
   * as a task's sit after its title; all of the row opens it. A touch swipe checks it in the way
   * the user's task swipe marks done (right, unless only left is set to that), the other way skips
   * today (again: doesn't skip). A habit has nothing to select or date, and a swipe shouldn't
   * delete one: that throws its history away. An Each-of-us habit the user isn't in shows Join and
   * doesn't swipe.
   */
  let {
    habit: stored,
    today,
    list,
    open,
    onopen,
    card = false,
  }: {
    habit: Habit;
    today: string;
    /** Its list's name and icon after it (Today, where lists mix) */
    list: List | null;
    open: boolean;
    onopen: () => void;
    /**
     * In a board's column (3CA8rO8T): a sideways swipe scrolls the board, as over a task's card,
     * so it doesn't swipe (check in and skip are on the check and in the details).
     */
    card?: boolean;
  } = $props();

  const ws = getWorkspace();
  const { data } = ws;
  const me = $derived(app.personalSpace);
  /** As tapped: a tap or swipe shows in its frame, the write takes its turn (RB30etuU) */
  const h = $derived(withTaps(stored));

  /** "1/2" today, "2/3" this week, "12 / 20 pages"; empty for a once-a-day habit */
  const progress = $derived(progressText(h, today));
  const kind = $derived(h.routine.kind);
  /** A list's Together habit: who checked in today (not for the user's own habits) */
  const by = $derived(
    h.listId && h.mode === 'together'
      ? Object.keys(h.byPerson).filter((id) => (h.byPerson[id]?.[today]?.count ?? 0) > 0)
      : [],
  );

  // (The habit as stored and the day are taken now: the edit's turn may come once the row is
  // gone, n9VRKRnK.)
  const checkin = (c: CheckinChange) => ws.habits.checkin(h.id, today, c);
  /** A tap or the check swipe: what HabitUi.tap does (asks for a slip or who did it) */
  const tap = () => ws.habits.tap(h, today);

  const checkDir = $derived(
    app.synced.swipeLeft.current === 'complete' && app.synced.swipeRight.current !== 'complete'
      ? 'left'
      : 'right',
  );
  const swipe = $state({ dx: 0, active: false, armed: false });
  const day = $derived(h.data.checkins[today]);
  /** What letting go now does, shown under the row */
  const shown = $derived.by(() => {
    if (!swipe.dx) return null;
    const count = day?.count ?? 0;
    const target = dayProgress(h.data, today).need;
    if ((swipe.dx > 0 ? 'right' : 'left') === checkDir)
      return {
        label:
          kind === 'avoid'
            ? m.routine_card_slip_log()
            : count >= target
              ? m.mark_not_done()
              : target > 1 || h.routine.amount.unit !== 'times'
                ? m.habit_swipe_one_more()
                : m.mark_done(),
        bg: kind === 'avoid' ? 'bg-warning' : 'bg-success',
      };
    // Only Do routines skip a day
    if (kind !== 'build') return null;
    return {
      label: day?.skipped ? m.habit_unskip_today() : m.habit_skip_today(),
      // eslint-disable-next-line ensydo-style/tokens -- a neutral swipe action no token names
      bg: 'bg-slate-500',
    };
  });
  function swiped(dir: 'left' | 'right') {
    if (dir === checkDir) tap();
    else if (kind === 'build') checkin({ count: day?.count ?? 0, skipped: !day?.skipped });
  }
</script>

<li
  class={cn(
    'group relative rounded-md',
    !card && 'touch-pan-y',
    'pointer-coarse:select-none pointer-coarse:touch-callout-none',
    shown && 'overflow-hidden',
    colorText(h.color) || 'habit-neutral',
  )}
  data-side-card={card || undefined}
  data-testid="list-habit"
  data-flip="habit:{h.id}"
  data-routine-id={h.id}
  data-done={doneOn(h, today) || undefined}
  data-steps-back
  data-open={open || undefined}
  data-skipped={day?.skipped || undefined}
  {@attach swipeable({
    state: swipe,
    enabled: () => h.takesPart && !card,
    onswipe: swiped,
    // A card open in place has the finger (as on task rows)
    paused: () => ws.cardOpen,
  })}
>
  {#if shown}
    <div
      class={cn(
        'absolute inset-0 flex items-center rounded-md px-4 text-sm font-medium text-white transition-opacity',
        shown.bg,
        swipe.dx > 0 ? 'justify-start' : 'justify-end',
        !swipe.armed && 'opacity-60',
      )}
      data-testid="habit-swipe-action"
      aria-hidden="true"
    >
      {shown.label}
    </div>
  {/if}
  <!-- The name is the row's button for the keyboard; this only widens what a click hits (as a
       task row's). -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class={cn(
      'relative flex items-center gap-2.5 max-md:gap-[0.6875rem] rounded-md px-2 pt-(--task-row-pt) pb-(--task-row-pb) pointer-fine:cursor-pointer',
      open ? 'bg-accent' : shown ? 'bg-background' : 'group-hover:bg-accent/50',
      !swipe.active && 'transition-transform duration-(--motion-move) ease-(--ease-out)',
    )}
    style:transform={swipe.dx ? `translateX(${swipe.dx}px)` : undefined}
    onclick={(e) => {
      if (!(e.target as Element).closest('button, a')) onopen();
    }}
  >
    {#if h.takesPart}
      <!-- A swipe doesn't start on the check (as on a task's checkbox) -->
      <span class="contents" data-no-swipe>
        <HabitCheck
          habit={h}
          {today}
          size="sm"
          ontap={tap}
          onhold={() => (ws.habits.ask = { kind: 'add', id: h.id, date: today })}
        />
      </span>
    {:else}
      <ListIcon list={habitIcon(h)} class="size-4 shrink-0" />
    {/if}
    <button
      type="button"
      class={cn('text-foreground h-(--row-line) min-w-0 truncate text-left', ROW_TITLE)}
      data-testid="list-habit-name"
      onclick={onopen}
    >
      {h.name || m.untitled()}
    </button>
    {#if h.takesPart && progress}
      <span
        class="text-muted-foreground shrink-0 text-xs tabular-nums"
        data-testid="list-habit-progress">{progress}</span
      >
    {/if}
    {#if by.length}
      <span class="flex shrink-0 -space-x-1">
        {#each by.slice(0, 4) as id (id)}
          <MemberAvatar
            userId={id}
            email={app.membersOf(h.listId ?? '').find((p) => p.id === id)?.email ?? null}
            class="ring-background size-4 ring-2"
          />
        {/each}
      </span>
    {/if}
    {#if list}
      <span
        class="text-muted-foreground flex max-w-32 min-w-0 items-center gap-1 text-xs"
        data-testid="list-habit-list"
      >
        <!-- A list made for the routine isn't a list to the user: only its people (2026-12-04) -->
        {#if !list.forRoutine}
          <ListIcon {list} class="size-3 shrink-0" />
          <span class="truncate">{list.name}</span>
        {/if}
        <!-- Who it's shared with, after its list's name (FuAHxeXh) -->
        <SharedFaces listId={list.id} max={2} class="space-x-0.5" avatarClass="size-3.5" />
      </span>
    {/if}
    {#if !h.takesPart && me}
      <!-- An action, not a detail: at the row's end -->
      <Button
        size="sm"
        variant="outline"
        ink
        class="ml-auto"
        data-testid="list-habit-join"
        onclick={() => {
          const id = h.id;
          void data.edit(() => joinHabit(data.engine(), id, true));
        }}
      >
        {m.habit_join()}
      </Button>
    {/if}
  </div>
</li>
