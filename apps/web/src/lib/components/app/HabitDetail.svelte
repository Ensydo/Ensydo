<script lang="ts">
  import { tip } from '#lib/tip.js';
  import { sharedWith } from '#lib/shared-with.js';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import SharedFaces from './SharedFaces.svelte';
  import { touchOnly } from '#lib/pointer.js';
  import { weekStartsOn } from '#lib/format.svelte.js';
  import { m } from '#lib/i18n.js';
  import Archive from '@lucide/svelte/icons/archive';
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import ArchiveRestore from '@lucide/svelte/icons/archive-restore';
  import Bell from '@lucide/svelte/icons/bell';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Flame from '@lucide/svelte/icons/flame';
  import Minus from '@lucide/svelte/icons/minus';
  import Plus from '@lucide/svelte/icons/plus';
  import Pencil from '@lucide/svelte/icons/pencil';
  import TextIcon from '@lucide/svelte/icons/text';
  import Repeat from '@lucide/svelte/icons/repeat';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import EyeOff from '@lucide/svelte/icons/eye-off';
  import LogOut from '@lucide/svelte/icons/log-out';
  import X from '@lucide/svelte/icons/x';
  import { dayProgress, habitStats, periodProgress, routineStats, shiftDate } from '@ensydo/kernel';
  import { app } from '#lib/app.svelte.js';
  import { ROUTINE_KIND_LOOK } from '#lib/routine-kinds.js';
  import {
    amountText,
    choreDue,
    dayOf,
    dayTap,
    doneOn,
    lastText,
    oftenLabel,
    listPeople,
    turnFor,
    turnText,
  } from '#lib/routine-view.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import { timeLabel } from '#lib/dates.js';
  import { habitIcon, type CheckinChange } from '#lib/habits.js';
  import { withTaps } from '#lib/habit-taps.svelte.js';
  import { colorText } from '#lib/lists.js';
  import type { Habit, List } from '#lib/tasks.js';
  import ListMove from '@lucide/svelte/icons/folder-input';
  import HabitPeople from './HabitPeople.svelte';
  import Lazy from './Lazy.svelte';
  import { routineDescriptionPart } from './routine-parts.js';
  import { cn } from '#lib/utils.js';
  import HabitCheck from './HabitCheck.svelte';
  import HabitHistory from './HabitHistory.svelte';
  import ListIcon from './ListIcon.svelte';
  import RoutineKindMark from './RoutineKindMark.svelte';
  import ColorSwatches from './ColorSwatches.svelte';
  import IconChooser from './IconChooser.svelte';
  import SheetMenu from './SheetMenu.svelte';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { MenuSheet, menuParts, type MenuKind } from './menu-sheet/index.js';
  import { IsMobile } from '#lib/hooks/is-mobile.svelte.js';

  /**
   * A habit's details: streak, today's check, its year and month, statistics, and its menu.
   * Routines (4hmBGNL8): Do as before, with amounts ("12 / 20 pages") and an Add button for any
   * amount; Avoid its days without and slips; a chore when it's due, who did it last and whose
   * turn it is. Every routine names its kind (its icon and colour) under the name. Do's and
   * Avoid's count is labelled Streak (so it's clear what it's about).
   */
  let {
    habit: stored,
    today,
    oncheckin,
    ontap,
    onadd,
    onedit,
    onarchive,
    ondelete,
    onclose,
    later = false,
    list = null,
    onmove,
    onshare,
    onjoin,
    onall,
    onlook,
    ondescribe,
    onunwatch,
    onleave,
  }: {
    habit: Habit;
    today: string;
    oncheckin: (date: string, change: CheckinChange) => void;
    /** A tap on today's ring (HabitUi.tap); false when it only asked */
    ontap: () => boolean | void;
    /** Today's Add sheet: any amount */
    onadd?: () => void;
    onedit: () => void;
    /** The list it's in */
    list?: List | null;
    /** Opens Move to a list */
    onmove?: () => void;
    /** Opens Share: who sees it (the same sheet as Move to a list, FuAHxeXh) */
    onshare?: () => void;
    /** Joins (or leaves) an Each-of-us habit */
    onjoin?: (on: boolean) => void;
    onarchive: (archived: boolean) => void;
    ondelete: () => void;
    /** Desktop: the panel's close button */
    onclose?: () => void;
    /** In a phone's sheet: its history's days built after the tap's first frame (HabitHistory) */
    later?: boolean;
    /** Opened outside the Habits page: All habits goes to the overview */
    onall?: () => void;
    /** The icon or colour picked in the header (a tap on the icon) */
    onlook?: (c: { icon?: string | null; color?: string | null }) => void;
    /** Its description, typed in place (PPEBEJPI) */
    ondescribe?: (text: string) => void;
    /** (6p0xZrPZ) Someone else's routine this user watches: Stop watching (leaves its list) */
    onunwatch?: () => void;
    /** Someone else's routine in a list made for it: leave that list (it isn't in the sidebar) */
    onleave?: () => void;
  } = $props();
  /** The routine whose description is being typed (the ⋯ menu's Add description starts it) */
  let describing = $state<string | null>(null);
  let iconOpen = $state(false);

  /** As tapped: a tap shows in its frame, the write takes its turn (RB30etuU) */
  const habit = $derived(withTaps(stored));
  /** Phones: its ⋯ is a bottom sheet (Vs2rG8qZ) */
  const phone = new IsMobile(640);
  let menuOpen = $state(false);
  const r = $derived(habit.routine);
  const kind = $derived(r.kind);
  const stats = $derived(routineStats(habit.data, today, weekStartsOn()));
  /** The share of days or weeks done: a Do routine of times a day or week (habits.ts's stats) */
  const rate = $derived(
    kind === 'build' && r.often.type === 'times' && r.often.per !== 'month'
      ? habitStats(habit.data, today, weekStartsOn())
      : null,
  );
  const day = $derived(dayProgress(habit.data, today));
  const progress = $derived({ count: day.amount, target: day.need });
  /** Do (times a week or month): this period's times of its goal */
  const period = $derived(
    kind === 'build' && r.often.type === 'times' && r.often.per !== 'day'
      ? periodProgress(habit.data, today, weekStartsOn())
      : null,
  );
  /** This month: days done of those due so far (today counts once done); Avoid: its slips */
  const month = $derived.by(() => {
    let done = 0;
    let due = 0;
    let slips = 0;
    for (let d = `${today.slice(0, 8)}01`; d <= today; d = shiftDate(d, 1)) {
      const s = dayOf(habit, d, today);
      if (s === 'done') done++;
      if (s === 'done' || s === 'missed' || s === 'overdue' || (s === 'partial' && d !== today))
        due++;
      slips += kind === 'avoid' ? (habit.data.checkins[d]?.count ?? 0) : 0;
    }
    return { done, due, slips };
  });
  const skipped = $derived(!!habit.data.checkins[today]?.skipped);
  const percent = (x: number | null) => (x === null ? '–' : `${Math.round(x * 100)} %`);
  const unit = $derived(r.amount.unit);
  /** Plain once-a-day (or a plain chore): no Add, a day's tap cycles */
  const plain = $derived(dayTap(habit, today) !== 'edit');
  /** The Add sheet (any amount): amounts, counts and Avoid; Skip today: Do not done yet */
  const showAdd = $derived(!!onadd && (!plain || kind === 'avoid'));
  const showSkip = $derived(kind === 'build' && progress.count < progress.target);
  const me = $derived(app.personalSpace);
  /** The others in its list: the header's Share shows their faces */
  const others = $derived(habit.listId ? sharedWith(habit.listId) : []);
  const shareLabel = $derived(
    others.length
      ? m.habit_shared_with({ names: others.map((p) => app.nameOf(p.id, p.email)).join(', ') })
      : m.habit_share_button(),
  );
  const nameOf = (id: string) =>
    app.nameOf(id, app.membersOf(habit.listId ?? '').find((p) => p.id === id)?.email ?? null);
  /** (6p0xZrPZ) Only watched: read only, whose it is (the list's owner) */
  const watching = $derived(!!habit.watching);
  const owner = $derived.by(() => {
    if (!watching) return null;
    const id = app.spaces.find((s) => s.id === habit.listId)?.owner;
    return id ? nameOf(id) : null;
  });
  const due = $derived(kind === 'chore' ? choreDue(habit, today) : null);
  const last = $derived(kind === 'chore' ? lastText(habit, today, me, nameOf) : null);
  const turn = $derived.by(() => {
    if (kind !== 'chore' || !habit.listId) return null;
    const id = turnFor(habit, listPeople(app.membersOf(habit.listId), me));
    return id ? turnText(id, me, nameOf) : null;
  });
  const streakLabel = $derived(
    stats.unit === 'week'
      ? m.streak_weeks({ count: stats.streak ?? 0 })
      : stats.unit === 'month'
        ? m.routine_card_streak_months({ count: stats.streak ?? 0 })
        : stats.unit === 'day'
          ? m.streak_days({ count: stats.streak ?? 0 })
          : m.routine_card_streak_times({ count: stats.streak ?? 0 }),
  );
</script>

<div
  class={cn('flex min-w-0 flex-col gap-5', colorText(habit.color) || 'habit-neutral')}
  data-testid="habit-detail"
>
  <div class="flex items-start gap-3">
    {#snippet iconTile(props: Record<string, unknown> = {})}
      <button
        type="button"
        {...props}
        class="tint-mark hover:bg-current/15 focus-ring relative flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-current/8 transition-colors dark:bg-current/12"
        aria-label={m.icon_and_colour()}
        {...tip(m.icon_and_colour())}
        data-testid="habit-detail-icon"
        onclick={(e) => {
          (props.onclick as ((e: MouseEvent) => void) | undefined)?.(e);
          if (phone.current) iconOpen = true;
        }}
      >
        <ListIcon list={habitIcon(habit)} class="size-5 text-xl" />
      </button>
    {/snippet}
    {#snippet chooser()}
      <div class="flex min-h-0 min-w-0 flex-col gap-4">
        <ColorSwatches
          id="habit-detail-colour"
          label={m.colour()}
          spread
          value={habit.color}
          onchange={(c) => onlook?.({ color: c })}
        />
        <IconChooser
          value={habit.icon}
          color={habit.color}
          stacked
          onchange={(i) => onlook?.({ icon: i })}
        />
      </div>
    {/snippet}
    {#if !onlook}
      <span
        class="tint-mark relative flex size-10 shrink-0 items-center justify-center rounded-lg bg-current/8 dark:bg-current/12"
      >
        <ListIcon list={habitIcon(habit)} class="size-5 text-xl" />
      </span>
    {:else if phone.current}
      {@render iconTile()}
      <SheetMenu
        bind:open={iconOpen}
        title={m.icon_and_colour()}
        testid="habit-detail-icon-sheet"
        sheet
      >
        <div class="px-3 pb-2">{@render chooser()}</div>
      </SheetMenu>
    {:else}
      <Popover.Root bind:open={iconOpen}>
        <Popover.Trigger>
          {#snippet child({ props })}{@render iconTile(props)}{/snippet}
        </Popover.Trigger>
        <Popover.Content
          class="max-h-(--bits-floating-available-height) w-[24rem] p-3"
          align="start"
          collisionPadding={8}
          data-testid="habit-detail-icon-popover"
        >
          {@render chooser()}
        </Popover.Content>
      </Popover.Root>
    {/if}
    <div class="min-w-0 flex-1">
      <div class="flex min-w-0 items-center gap-2">
        <h2 class="text-foreground text-base font-semibold break-words" data-testid="habit-title">
          {habit.name || m.untitled()}
        </h2>
      </div>
      <p class="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
        <RoutineKindMark {kind} />
        <span>{oftenLabel(r)}</span>
        {#if habit.reminders.length}
          <span class="flex items-center gap-1">
            <Bell class="size-3" />{habit.reminders.map(timeLabel).join(', ')}
          </span>
        {/if}
        {#if habit.archivedAt}<span>· {m.habit_archived()}</span>{/if}
      </p>
    </div>
    {#if onshare}
      <!-- Share, where it's seen (FuAHxeXh): a person with a + while it's only the user's (or in a
           list nobody else is in), else the faces of the people it's shared with. -->
      <Button
        variant="ghost"
        size={others.length ? 'sm' : 'icon-sm'}
        class={cn('text-muted-foreground', others.length && 'px-1.5')}
        aria-label={shareLabel}
        {...tip(shareLabel)}
        data-testid="habit-share"
        onclick={onshare}
      >
        {#if others.length}
          <SharedFaces
            listId={habit.listId}
            label={false}
            class="space-x-0.5"
            avatarClass="size-5"
          />
        {:else}
          <UserPlus />
        {/if}
      </Button>
    {/if}
    {#snippet menuItems(kind: MenuKind)}
      {@const P = menuParts(kind)}
      {#if watching}
        <P.Item variant="destructive" onSelect={() => onunwatch?.()} data-testid="habit-unwatch">
          <EyeOff />{m.routine_unwatch()}
        </P.Item>
      {:else}
        <P.Item onSelect={onedit}><Pencil />{m.habit_edit()}</P.Item>
        {#if ondescribe && !habit.description}
          <P.Item onSelect={() => (describing = habit.id)} data-testid="habit-description-add">
            <TextIcon />{m.habit_description_add()}
          </P.Item>
        {/if}
        {#if onall}
          <P.Item onSelect={onall} data-testid="habit-all-menu">
            <Repeat />{m.habit_all()}
          </P.Item>
        {/if}
        {#if onmove}
          <P.Item onSelect={onmove} data-testid="habit-move-open">
            <ListMove />{m.habit_move()}
          </P.Item>
        {/if}
        <P.Item onSelect={() => onarchive(!habit.archivedAt)}>
          {#if habit.archivedAt}<ArchiveRestore />{m.habit_unarchive()}{:else}<Archive
            />{m.habit_archive()}{/if}
        </P.Item>
        <P.Separator />
        {#if onleave}
          <P.Item variant="destructive" onSelect={onleave} data-testid="habit-leave-routine">
            <LogOut />{m.routine_leave()}
          </P.Item>
        {/if}
        <P.Item variant="destructive" onSelect={ondelete}>
          <Trash2 />{m.habit_delete()}
        </P.Item>
      {/if}
    {/snippet}
    {#if phone.current}
      <!-- Phones: the app's bottom sheet (Vs2rG8qZ). -->
      <Button
        variant="ghost"
        size="icon-sm"
        class="text-muted-foreground"
        aria-label={m.habit_menu()}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onclick={() => (menuOpen = true)}
      >
        <Ellipsis />
      </Button>
      <MenuSheet bind:open={menuOpen} title={habit.name} testid="habit-menu-sheet">
        {@render menuItems('sheet')}
      </MenuSheet>
    {:else}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <Button
              {...props}
              variant="ghost"
              size="icon-sm"
              class="text-muted-foreground"
              aria-label={m.habit_menu()}
            >
              <Ellipsis />
            </Button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end">
          {@render menuItems('dropdown')}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {/if}
    {#if onclose}
      <Button
        variant="ghost"
        size="icon-sm"
        class="text-muted-foreground"
        aria-label={m.close_details()}
        {...tip(m.close_details())}
        onclick={onclose}
      >
        <X />
      </Button>
    {/if}
  </div>

  <!-- Its description: a line of its own under the head, above the streak (PPEBEJPI) -->
  {#if habit.description || describing === habit.id}
    <Lazy part={routineDescriptionPart}>
      {#snippet children(RoutineDescription)}
        <RoutineDescription
          text={habit.description}
          bind:editing={() => describing === habit.id, (on) => (describing = on ? habit.id : null)}
          onsave={ondescribe}
          class="-mt-2"
        />
      {/snippet}
    </Lazy>
  {/if}

  {#if watching}
    <p class="text-muted-foreground text-sm" data-testid="habit-watch-note">
      {owner ? m.routine_watch_note({ owner }) : m.routine_watch_note_someone()}
    </p>
  {:else if !habit.takesPart}
    <div class="flex items-center gap-3">
      <p class="text-muted-foreground flex-1 text-sm">{m.habit_not_joined()}</p>
      <Button size="sm" data-testid="habit-join-top" onclick={() => onjoin?.(true)}>
        {m.habit_join()}
      </Button>
    </div>
  {/if}

  <div class={cn('flex items-center gap-3', !habit.takesPart && !watching && 'hidden')}>
    {#if kind === 'build'}
      <Flame class="size-7 text-warning" />
      <div class="flex-1">
        <div
          class="text-muted-foreground mb-1 text-xs font-medium"
          data-testid="habit-streak-label"
        >
          {m.routine_streak()}
        </div>
        <div
          class="text-foreground text-2xl leading-none font-semibold tabular-nums"
          data-testid="habit-streak"
        >
          {stats.streak}
        </div>
        <div class="text-muted-foreground mt-1 text-xs tabular-nums">
          {streakLabel} · {m.stat_best()}
          {stats.best}
        </div>
      </div>
    {:else if kind === 'avoid'}
      {@const L = ROUTINE_KIND_LOOK.avoid}
      <L.Icon class={cn('size-7', colorText(L.color))} />
      <div class="min-w-0 flex-1">
        <div
          class="text-muted-foreground mb-1 text-xs font-medium"
          data-testid="habit-streak-label"
        >
          {m.routine_streak()}
        </div>
        <div
          class="text-foreground text-lg leading-tight font-semibold tabular-nums"
          data-testid="habit-without"
        >
          {m.routine_card_days_without({ count: stats.streak ?? 0 })}
        </div>
        <div class="text-muted-foreground mt-1 text-xs tabular-nums">
          {m.routine_card_best_days({ count: stats.best ?? 0 })}
        </div>
      </div>
    {:else}
      {@const L = ROUTINE_KIND_LOOK.chore}
      <L.Icon class={cn('size-7', colorText(L.color))} />
      <div class="min-w-0 flex-1">
        <div
          class={cn(
            'text-lg leading-tight font-semibold',
            due && due.days < 0 ? 'text-warning' : 'text-foreground',
          )}
          data-testid="habit-due"
        >
          {due?.text}
        </div>
        {#if last || turn}
          <div class="text-muted-foreground mt-1 flex flex-wrap gap-x-2 text-xs">
            {#if turn}<span class="text-foreground" data-testid="habit-turn">{turn}</span>{/if}
            {#if last}<span data-testid="habit-last">{last}</span>{/if}
          </div>
        {/if}
      </div>
    {/if}
    {#if kind !== 'avoid' && !plain && !watching}
      <Button
        variant="outline"
        size="icon"
        class="text-foreground rounded-full"
        aria-label={m.habit_remove_one()}
        disabled={progress.count === 0}
        onclick={() =>
          oncheckin(today, {
            count: Math.max(0, progress.count - Math.max(1, r.amount.step)),
            skipped,
          })}
      >
        <Minus />
      </Button>
    {/if}
    {#if !watching}
      <HabitCheck {habit} {today} size="lg" {ontap} onhold={onadd} />
    {/if}
  </div>

  {#if habit.takesPart && (showAdd || showSkip)}
    <div class="-mt-3 flex justify-end gap-1">
      {#if showAdd}
        <Button
          variant="ghost"
          size="sm"
          class="text-muted-foreground"
          data-testid="routine-add-open"
          onclick={onadd}
        >
          <Plus />{m.routine_card_add()}
        </Button>
      {/if}
      {#if showSkip}
        <Button
          variant="ghost"
          size="sm"
          class="text-muted-foreground"
          onclick={() => oncheckin(today, { count: progress.count, skipped: !skipped })}
        >
          {skipped ? m.habit_unskip_today() : m.habit_skip_today()}
        </Button>
      {/if}
    </div>
  {/if}

  {#if list}
    <HabitPeople {habit} {list} {today} onjoin={(on) => onjoin?.(on)} />
  {/if}

  <HabitHistory {habit} mode="year" {today} {later} />

  {#snippet stat(label: string, value: string, testid?: string)}
    <div class="bg-fill-quiet rounded-control p-2">
      <dt class="text-muted-foreground text-micro">{label}</dt>
      <dd class="text-foreground text-sm font-semibold tabular-nums" data-testid={testid}>
        {value}
      </dd>
    </div>
  {/snippet}
  <dl class="grid grid-cols-3 gap-2 text-center">
    {#if kind === 'avoid'}
      {@render stat(m.stat_best(), String(stats.best ?? 0))}
      {@render stat(m.stat_this_month(), amountText(month.slips, unit))}
      {@render stat(m.routine_card_slips(), amountText(stats.total, unit), 'habit-total')}
    {:else if kind === 'chore'}
      {@render stat(
        m.routine_card_on_time(),
        stats.onTime ? `${stats.onTime.count}/${stats.onTime.of}` : '–',
      )}
      {@render stat(m.stat_this_month(), String(month.done))}
      {@render stat(
        m.stat_total(),
        // (On schedule or on weekdays, nothing's late: the days it was done.)
        String(
          stats.onTime?.of ??
            Object.keys(habit.data.checkins).filter((d) => doneOn(habit, d)).length,
        ),
        'habit-total',
      )}
    {:else}
      {#if rate}
        {@render stat(
          rate.unit === 'week' ? m.stat_rate_weeks() : m.stat_rate_days(),
          percent(rate.rate),
          'habit-rate',
        )}
      {:else}
        {@render stat(m.stat_best(), String(stats.best ?? 0))}
      {/if}
      {#if period}
        {@render stat(
          r.often.type === 'times' && r.often.per === 'month'
            ? m.stat_this_month()
            : m.stat_this_week(),
          `${period.times}/${period.need}`,
        )}
      {:else}
        {@render stat(m.stat_this_month(), `${month.done}/${month.due}`)}
      {/if}
      {@render stat(
        m.stat_total(),
        unit === 'times' ? String(stats.total) : amountText(stats.total, unit),
        'habit-total',
      )}
    {/if}
  </dl>

  <!-- Keyed: another habit's details start on this month, not the month the last one showed. -->
  {#key habit.id}
    <HabitHistory
      {habit}
      mode="month"
      {today}
      {later}
      onday={habit.takesPart ? oncheckin : undefined}
    />
  {/key}
  <!-- (Avoid's days aren't skipped or done: no hint) -->
  {#if kind !== 'avoid' && !watching}
    <p class="text-muted-foreground -mt-3 text-xs">
      {!plain
        ? touchOnly()
          ? m.habit_day_hint_count_touch()
          : m.habit_day_hint_count()
        : touchOnly()
          ? m.habit_day_hint_touch()
          : m.habit_day_hint()}
    </p>
  {/if}

  {#if onall}
    <div class="text-foreground flex gap-2">
      <Button variant="outline" size="sm" data-testid="habit-all" onclick={onall}>
        {m.habit_all()}<ArrowRight />
      </Button>
      {#if !watching}
        <Button variant="ghost" size="sm" onclick={onedit}><Pencil />{m.habit_edit()}</Button>
      {/if}
    </div>
  {/if}
</div>
