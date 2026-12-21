<script lang="ts">
  import Flame from '@lucide/svelte/icons/flame';
  import Users from '@lucide/svelte/icons/users';
  import {
    credits,
    habitStats,
    routineDayState,
    shiftDate,
    weekOf,
    type HabitData,
  } from '@ensydo/kernel';
  import { app } from '#lib/app.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { weekStartsOn } from '#lib/format.svelte.js';
  import { routineFill } from '#lib/routine-view.js';
  import { intlLocale, m } from '#lib/i18n.js';
  import type { Habit, List } from '#lib/tasks.js';
  import { cn } from '#lib/utils.js';
  import ListIcon from './ListIcon.svelte';
  import MemberAvatar from './MemberAvatar.svelte';

  /**
   * A shared habit's people, in its details: Together shows who checked in on each of the last
   * days and how much each did; Each of us shows everyone's week side by side, and Join or Leave
   * for the user. A chore (4hmBGNL8) shows each day's people as credited: a check-in logged for
   * someone (`for`) shows them.
   */
  let {
    habit,
    list,
    today,
    onjoin,
  }: {
    habit: Habit;
    list: List;
    today: string;
    onjoin: (on: boolean) => void;
  } = $props();

  const me = $derived(app.personalSpace ?? '');
  /**
   * The list's people (agents and who only watches left out, 6p0xZrPZ), the user first; and
   * anyone with check-ins who left
   */
  const people = $derived.by(() => {
    const members = app.membersOf(list.id).filter((p) => !p.agentOf && p.role !== 'viewer');
    const ids = [me, ...members.map((p) => p.id), ...Object.keys(habit.byPerson)].filter(
      (id, i, all) => id && all.indexOf(id) === i,
    );
    return ids.map((id) => ({ id, email: members.find((p) => p.id === id)?.email ?? null }));
  });
  const name = (p: { id: string; email: string | null }) =>
    p.id === me ? m.habit_you() : app.nameOf(p.id, p.email);
  const days = $derived(Array.from({ length: 7 }, (_, i) => shiftDate(today, -i)));
  const week = $derived(
    Array.from({ length: 7 }, (_, i) => shiftDate(weekOf(today, weekStartsOn()), i)),
  );
  const dayName = (d: string) =>
    d === today
      ? m.day_today()
      : new Date(`${d}T12:00`).toLocaleDateString(intlLocale(), {
          weekday: 'short',
          day: 'numeric',
        });
  const trackOf = (id: string): HabitData => ({
    goal: habit.goal,
    routine: habit.routine,
    startDate: habit.data.startDate,
    checkins: habit.byPerson[id] ?? {},
  });
  const checkinsSince = (id: string, from: string) =>
    Object.entries(habit.byPerson[id] ?? {}).reduce(
      (n, [d, c]) => (d >= from && d <= today ? n + c.count : n),
      0,
    );
  const joined = $derived(habit.joined.includes(me));
  const chore = $derived(habit.routine.kind === 'chore');
  /** A chore's days: who each is credited to, with how much */
  const credited = $derived.by(() => {
    const by: Record<string, Record<string, number>> = {};
    if (!chore) return by;
    for (const c of credits(habit.byPerson, { ...habit.routine.amount, target: 1 })) {
      const day = (by[c.date] ??= {});
      day[c.member] = (day[c.member] ?? 0) + (habit.byPerson[c.by]?.[c.date]?.count ?? 0);
    }
    return by;
  });
  /** Who did a day, and how much each: a chore's as credited, else by whose log it's in */
  const dayPeople = (d: string) =>
    chore
      ? Object.entries(credited[d] ?? {}).map(([id, c]) => ({
          p: people.find((x) => x.id === id) ?? { id, email: null },
          c,
        }))
      : people
          .filter((p) => (habit.byPerson[p.id]?.[d]?.count ?? 0) > 0)
          .map((p) => ({ p, c: habit.byPerson[p.id]![d]!.count }));
</script>

<section class="flex flex-col gap-3" data-testid="habit-people">
  <p class="text-muted-foreground flex items-center gap-1.5 text-xs">
    <!-- A list made for the routine isn't a list to the user: no name (2026-12-04) -->
    {#if !list.forRoutine}
      <ListIcon {list} class="size-3.5" />
      <span class="text-foreground font-medium">{list.name}</span>
    {/if}
    {#if !chore}
      {#if !list.forRoutine}·{/if}
      <Users class="size-3.5" />
      {habit.mode === 'together' ? m.habit_mode_together() : m.habit_mode_each()}
    {/if}
  </p>

  {#if habit.mode === 'together'}
    <div>
      <h3 class="text-foreground mb-2 text-sm font-medium">{m.habit_last_days()}</h3>
      <ul class="flex flex-col gap-1.5">
        {#each days as d (d)}
          {@const n = habit.data.checkins[d]?.count ?? 0}
          <li class="flex items-center gap-2 text-sm">
            <span class="text-muted-foreground w-16 shrink-0 text-xs">{dayName(d)}</span>
            <span class="flex gap-0.5">
              {#each Array.from({ length: Math.min(12, Math.max(habit.goal.per === 'day' ? habit.goal.count : 1, n)) }, (_, i) => i) as i (i)}
                <span class={cn('size-3 rounded-sm', i < n ? 'tint-mark bg-current' : 'bg-muted')}
                ></span>
              {/each}
            </span>
            <span class="ml-auto flex items-center gap-1.5">
              {#each dayPeople(d) as { p, c } (p.id)}
                <span
                  class="text-muted-foreground flex items-center gap-0.5 text-xs"
                  data-testid="habit-day-person"
                  data-member={p.id}
                >
                  <MemberAvatar userId={p.id} email={p.email} class="size-4" />{c > 1
                    ? `×${c}`
                    : ''}
                </span>
              {/each}
            </span>
          </li>
        {/each}
      </ul>
    </div>
    <div>
      <h3 class="text-foreground mb-2 text-sm font-medium">{m.habit_by_person()}</h3>
      <ul class="flex flex-col gap-1">
        {#each people as p (p.id)}
          <li class="flex items-center gap-2 text-sm">
            <MemberAvatar userId={p.id} email={p.email} />
            <span class="text-foreground flex-1 truncate">{name(p)}</span>
            <span class="text-muted-foreground text-xs tabular-nums">
              {m.habit_checkins({ count: checkinsSince(p.id, shiftDate(today, -20)) })}
            </span>
          </li>
        {/each}
      </ul>
    </div>
  {:else}
    <div>
      <h3 class="text-foreground mb-2 text-sm font-medium">{m.stat_this_week()}</h3>
      <ul class="flex flex-col gap-3">
        {#each people.filter((p) => habit.joined.includes(p.id)) as p (p.id)}
          {@const track = trackOf(p.id)}
          {@const streak = habitStats(track, today, weekStartsOn()).streak}
          <li data-testid="habit-person">
            <div class="mb-1 flex items-center gap-2 text-sm">
              <MemberAvatar userId={p.id} email={p.email} />
              <span class="text-foreground flex-1 truncate">{name(p)}</span>
              {#if streak}
                <span class="text-muted-foreground flex items-center gap-0.5 text-xs">
                  <Flame class="size-3" />{streak}
                </span>
              {/if}
            </div>
            <div class="grid grid-cols-7 gap-1">
              {#each week as d (d)}
                <span
                  class={cn(
                    'h-2.5 rounded-sm',
                    routineFill(routineDayState(track, d, today, weekStartsOn())),
                  )}
                ></span>
              {/each}
            </div>
          </li>
        {/each}
        {#each people.filter((p) => !habit.joined.includes(p.id)) as p (p.id)}
          <li class="text-muted-foreground flex items-center gap-2 text-sm">
            <span class="opacity-50"><MemberAvatar userId={p.id} email={p.email} /></span>
            <span class="flex-1 truncate">{name(p)}: {m.habit_not_in()}</span>
            {#if p.id === me}
              <Button size="sm" data-testid="habit-join" onclick={() => onjoin(true)}>
                {m.habit_join()}
              </Button>
            {/if}
          </li>
        {/each}
      </ul>
      {#if joined}
        <button
          type="button"
          class="text-muted-foreground mt-2 text-xs underline"
          data-testid="habit-leave"
          onclick={() => onjoin(false)}
        >
          {m.habit_leave()}
        </button>
      {/if}
    </div>
  {/if}
  <p class="text-muted-foreground text-xs">{m.habit_reminders_yours()}</p>
</section>
