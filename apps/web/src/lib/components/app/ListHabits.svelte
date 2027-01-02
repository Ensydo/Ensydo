<script lang="ts">
  import { Button } from '#lib/components/ui/button/index.js';
  import { todayRoutines } from '#lib/routine-view.js';
  import { app } from '#lib/app.svelte.js';
  import { takesRoutine } from '#lib/areas.svelte.js';
  import { m } from '#lib/i18n.js';
  import type { Habit, List } from '#lib/tasks.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { foldBlock } from '#lib/motion.svelte.js';
  import { columnRoom } from '#lib/column-room.js';
  import { scrollFade } from '#lib/scroll-fade.js';
  import { drawnUntilAway } from '#lib/near.js';
  import Plus from '@lucide/svelte/icons/plus';
  import Repeat from '@lucide/svelte/icons/repeat';
  import AddRow from './AddRow.svelte';
  import ListHabitRow from './ListHabitRow.svelte';
  import SectionHeader from './SectionHeader.svelte';

  /**
   * A list's habits, as a block of rows above its tasks: today's check, who checked in today
   * (Together) and how far it is. An Each-of-us habit the user isn't in shows Join instead of the
   * check. A name opens its details in place, like a task's (a sheet on phones, beside the list on
   * desktop: HabitUi); + beside the heading makes a new one here.
   * Without habits, or with routines hidden in the filter bar's Types, the block isn't shown (New habit is in the list's ⋯ menu then).
   * Without a list: Today's habits in its board's column, the ones still to do first, each list's
   * with its name; + makes one of the user's own (above Today's tasks they're circles:
   * TodayRoutines). The rows behave like a task's (ListHabitRow).
   * On a board (`column`): the board's first column, built as its other columns are (BoardColumn),
   * before the tasks' (3CA8rO8T); `class` is then the column's slot.
   */
  let {
    list = null,
    column = false,
    class: className = '',
  }: { list?: List | null; column?: boolean; class?: string } = $props();

  const { data, lists, habits: ui, nav, filter, shell } = getWorkspace();
  const foldKey = $derived(`habits:${list?.id ?? 'today'}`);
  const folded = $derived(lists.collapsed.current.includes(foldKey));
  /** The workspace's clock: a row mounted yesterday checks in for today after midnight */
  const today = $derived(nav.today);
  // Hidden in the filter bar's Types: the block goes as a section with no rows does.
  const habits = $derived(
    list
      ? filter.hiddenKinds.has('habit')
        ? []
        : data.view.habits.filter((h) => h.listId === list.id)
      : todayRoutines(
          data.view.habits.filter((h) => h.takesPart),
          today,
          app.personalSpace,
          ui.people,
        ).map((x) => x.habit),
  );
  const listOf = (h: Habit) =>
    list ? null : (data.view.lists.find((l) => l.id === h.listId) ?? null);
  /**
   * A new one can go here: with + beside the heading, the row at the end, or + dragged over the
   * block on a phone (never right in an area, takesRoutine; those there already stay)
   */
  const takesNew = $derived(!list || takesRoutine(list));
  const add = () => ui.create(list?.id ?? null);
  /** A click on the open one closes it again */
  const open = (h: Habit) => (ui.openId === h.id ? (ui.openId = null) : ui.show(h.id));
</script>

{#if habits.length && column}
  <div class={className} data-testid="habits-column">
    <section
      class="relative flex min-h-0 flex-col rounded-control p-1"
      data-board-column
      data-testid={list ? 'list-habits' : 'today-habits'}
      data-flip="habits:{list?.id ?? 'today'}"
      data-add-drop={takesNew ? 'habits' : undefined}
      data-list-id={list?.id}
    >
      <!-- A column's heading, as a section's: a board's columns don't fold. -->
      <SectionHeader
        section={null}
        label={m.list_habits()}
        count={habits.length}
        collapsed={false}
        horizontal
        action={takesNew ? addButton : undefined}
        icon={Repeat}
        iconClass="text-muted-foreground"
        testid="habits-heading"
      />
      <!-- Room around the rows inside the scroller, as in BoardColumn; drawn in full from its first
           frame, as there. -->
      <div
        class="-mx-1 -mt-1 min-h-0 overflow-x-hidden overflow-y-auto px-1 pt-1 scrollbar-gutter-stable"
        data-column-scroll
        {@attach scrollFade}
        {@attach drawnUntilAway}
        {@attach shell.phone ? columnRoom : undefined}
      >
        <ul>
          {#each habits as h (h.id)}
            {@render row(h, true)}
          {/each}
        </ul>
      </div>
    </section>
  </div>
{:else if habits.length}
  <!-- A part of the view, as a list's section: the pointer over it shows its Add a routine
       (layout.css [data-add-part]). -->
  <section
    class={[className, 'flow-root']}
    data-add-part
    data-testid={list ? 'list-habits' : 'today-habits'}
    data-flip="habits:{list?.id ?? 'today'}"
    data-add-drop={takesNew ? 'habits' : undefined}
    data-list-id={list?.id}
  >
    <!-- The same heading as the tasks' groups below it, and the same rows: Today reads as one
         view, not a block of its own (RySfNIC7). -->
    <SectionHeader
      section={null}
      label={m.list_habits()}
      count={habits.length}
      collapsed={folded}
      ontoggle={() => lists.toggleCollapsed(foldKey)}
      action={takesNew ? addButton : undefined}
      icon={Repeat}
      iconClass="text-muted-foreground"
      testid="habits-heading"
    />
    {#if !folded}
      <ul in:foldBlock out:foldBlock>
        {#each habits as h (h.id)}
          {@render row(h, false)}
        {/each}
      </ul>
    {/if}
    <!-- Desktop: Add a routine at its end, not a task's Add a task (UHUnulWx); folded, it unfolds
         for the new one, as a section does. -->
    {#if takesNew && !shell.phone}<AddRow
        roomy
        text={m.habit_add_row()}
        label={list ? m.habit_add_to_list({ name: list.name }) : undefined}
        testid="habit-add-row"
        onopen={() => {
          if (folded) lists.toggleCollapsed(foldKey);
          add();
        }}
      />{/if}
  </section>
{/if}

{#snippet row(h: Habit, card: boolean)}
  <ListHabitRow
    habit={h}
    {today}
    list={listOf(h)}
    open={ui.openId === h.id}
    onopen={() => open(h)}
    {card}
  />
{/snippet}

{#snippet addButton()}
  <Button
    variant="muted"
    size="icon-xs"
    aria-label={list ? m.habit_add_to_list({ name: list.name }) : m.habit_new()}
    data-testid="list-habits-add"
    onclick={add}
  >
    <Plus class="size-section-mark" />
  </Button>
{/snippet}
