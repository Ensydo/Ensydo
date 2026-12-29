<script lang="ts">
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import type { Habit } from '#lib/tasks.js';
  import HabitDetail from './HabitDetail.svelte';

  /**
   * The open habit's details, wherever they show (the Habits page's panel, the details card
   * beside a list, a sheet), acting through the workspace (HabitUi).
   */
  let {
    habit,
    panel = false,
    all = false,
  }: {
    habit: Habit;
    /** In a panel: with a close button */
    panel?: boolean;
    /** Outside the Habits page: All habits goes there */
    all?: boolean;
  } = $props();

  const ws = getWorkspace();
  const { habits } = ws;
</script>

{#if habit.watching}
  <!-- (6p0xZrPZ) Someone else's routine this user watches: read only, Stop watching -->
  <HabitDetail
    {habit}
    today={ws.nav.today}
    later={!panel}
    oncheckin={() => {}}
    ontap={() => {}}
    onedit={() => {}}
    onarchive={() => {}}
    ondelete={() => {}}
    onunwatch={() => habits.unwatch(habit)}
    onclose={panel ? () => (habits.openId = null) : undefined}
  />
{:else}
  <HabitDetail
    {habit}
    today={ws.nav.today}
    later={!panel}
    list={habit.listId ? (ws.data.view.lists.find((l) => l.id === habit.listId) ?? null) : null}
    onmove={() => habits.startMove(habit)}
    onshare={() => habits.share(habit)}
    onleave={habits.canLeave(habit) ? () => habits.unwatch(habit) : undefined}
    onjoin={(on) => habits.join(habit.id, on)}
    oncheckin={(date, c) => habits.checkin(habit.id, date, c)}
    ontap={() => habits.tap(habit, ws.nav.today)}
    onadd={() => (habits.ask = { kind: 'add', id: habit.id, date: ws.nav.today })}
    onedit={() => habits.edit(habit)}
    onlook={(c) => habits.restyle(habit.id, c)}
    ondescribe={(description, was) => habits.describe(habit.id, description, was)}
    onarchive={(a) => habits.archive(habit, a)}
    ondelete={() => habits.remove(habit)}
    onclose={panel ? () => (habits.openId = null) : undefined}
    onall={all ? () => habits.showAll(habit) : undefined}
  />
{/if}
