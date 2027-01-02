<script lang="ts">
  import { OVERDUE, PINNED, headed, type TaskGroup } from '#lib/arrange.js';
  import { groupLook } from '#lib/group-look.js';
  import { foldBlock } from '#lib/motion.svelte.js';
  import { m } from '#lib/i18n.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import AddRow from './AddRow.svelte';
  import NewTaskCard from './NewTaskCard.svelte';
  import GroupDrop from './GroupDrop.svelte';
  import RescheduleButton from './RescheduleButton.svelte';
  import SectionHeader from './SectionHeader.svelte';
  import TaskRows from './TaskRows.svelte';
  import ScheduleDayRows from './ScheduleDayRows.svelte';
  import type { ScheduleDay } from '#lib/workspace/calendars.svelte.js';

  /** A group as shown: Upcoming's days by date carry their calendar events (6zRmgfRH) */
  type Shown = TaskGroup & { empty?: boolean; ghost?: boolean; events?: ScheduleDay };

  let {
    groups,
    showList,
    showSection = false,
    nested = false,
    pinnedDrop = false,
    addRows = false,
  }: {
    groups: Shown[];
    showList: boolean;
    showSection?: boolean;
    nested?: boolean;
    /** A list's sections: Pinned's tasks are dragged like a section's, in and out (bgjdvmPv) */
    pinnedDrop?: boolean;
    /**
     * Desktop, a view of tasks from several lists: Add a task at the end of each group a new task
     * stays in (addBar.takesAdd), as a list's sections have it (UHUnulWx)
     */
    addRows?: boolean;
  } = $props();

  const { data, nav, model, lists, addBar, drag, shell } = getWorkspace();
  const { config, configKind, dragReason } = $derived(model);
  const list = $derived(nav.list);
  /** Overdue names each row's list, unless they're all from one: then it says nothing (RySfNIC7) */
  const manyLists = (g: TaskGroup) => new Set(g.tasks.map((t) => t.listId)).size > 1;
  /** Its Add a task line stands at its end: in Today that's the room before the next heading */
  const endsInLine = (g: TaskGroup) =>
    addRows && addBar.takesAdd(g) && (g.tasks.length > 0 || drag.dragging);
</script>

<!-- Every grouping looks like sections: a bold heading that folds its tasks away. With add rows,
     the group is a part of the view (layout.css [data-add-part]): the pointer over it shows its
     Add a task. -->
{#snippet group(g: Shown, folded: boolean, foldKey: string)}
  <!-- (Kept through a drag, the group emptied or filled by it: its rows aren't mounted again.) -->
  {#if addRows && addBar.takesAdd(g)}
    <div
      class="flow-root"
      data-add-part
      data-line-ends={endsInLine(g) || undefined}
      data-testid="group-part"
      data-group-key={g.key}
    >
      {@render body(g, folded, foldKey)}
      <!-- (A folded group has it too, and unfolds for the new task, as a section does. Hidden
           while dragging, in its room: layout.css.) -->
      {#if endsInLine(g)}<AddRow
          section={g.label ?? undefined}
          place={config.group === 'list' || /^\d{4}-\d\d-\d\d$/.test(g.key)}
          fallback={g.label === null}
          adding={!!addBar.newCard &&
            !addBar.newCard.floating &&
            addBar.newCard.group?.key === g.key}
          onopen={() => {
            if (folded) lists.toggleCollapsed(foldKey);
            addBar.openInGroup(g);
          }}
        />{/if}
    </div>
  {:else}
    {@render body(g, folded, foldKey)}
  {/if}
{/snippet}

{#snippet body(g: Shown, folded: boolean, foldKey: string)}
  {@const groupList =
    config.group === 'list' ? data.view.lists.find((l) => l.id === g.key) : undefined}
  {#if headed(g)}
    {@const look = groupLook(g.key, g.label, nav.today, nav.current)}
    <!-- Phones, a view of tasks from several lists: where the group starts, its heading's margin
         included, for the jump menu (uiGXiAgG; mobile-nav/items jumpTo). The heading sticks, so
         it can't say; Pinned has no GroupDrop round it to say either. -->
    {#if shell.phone && !list}<div data-jump-id={g.key} aria-hidden="true"></div>{/if}
    <SectionHeader
      section={null}
      label={g.label}
      warn={g.warn}
      count={g.tasks.length}
      collapsed={folded}
      ghost={g.ghost}
      ontoggle={() => lists.toggleCollapsed(foldKey)}
      icon={look.icon}
      iconClass={look.iconClass}
      tone={look.tone}
      hint={look.hint}
      list={groupList}
      onopenlist={groupList && !g.empty ? () => nav.show(groupList.id) : undefined}
      action={g.key === OVERDUE && nav.current === 'today' ? reschedule : undefined}
    />
  {/if}
  <!-- Folded, it shows only the task dragged into it, so the drag goes on. -->
  {#if !folded || (drag.dragSource && g.tasks.some((t) => t.id === drag.dragSource))}
    <!-- The day's events, under its heading and above its tasks (Upcoming by date) -->
    {#if g.events && !folded}
      <!-- Folds away with the tasks, as the Schedule did (foldBlock) -->
      <div in:foldBlock out:foldBlock><ScheduleDayRows day={g.events} /></div>
    {/if}
    <!-- A new task written at the group's top (Upcoming's +: the first day in view) -->
    {#if !folded && addBar.newCard && !addBar.newCard.floating && !addBar.newCard.beside && addBar.newCard.group?.key === g.key}
      <NewTaskCard />
    {/if}
    <TaskRows
      group={g.key}
      tasks={folded ? g.tasks.filter((t) => t.id === drag.dragSource) : g.tasks}
      showList={showList || (g.key === OVERDUE && manyLists(g))}
      {showSection}
      reason={g.key === PINNED ? (pinnedDrop ? dragReason : m.drag_reason_pinned()) : dragReason}
      sortable={g.key === PINNED ? pinnedDrop : drag.groupMode}
      flip={g.key !== PINNED || !pinnedDrop}
      drop={g.key === PINNED && pinnedDrop ? PINNED : undefined}
      {nested}
    />
  {/if}
{/snippet}

<!-- Every grouping looks like sections: a bold heading that folds its tasks away. -->
{#each groups as g (g.key)}
  {@const foldKey = `${list?.id ?? configKind}:${config.group}:${g.key}`}
  {@const folded = g.label !== null && lists.collapsed.current.includes(foldKey)}
  {#if drag.groupMode && g.key !== PINNED}
    <GroupDrop
      id={g.key}
      empty={g.empty}
      bare={!g.tasks.some((t) => !t.completedAt)}
      lineEnds={endsInLine(g)}>{@render group(g, folded, foldKey)}</GroupDrop
    >
  {:else}
    {@render group(g, folded, foldKey)}
  {/if}
{/each}

{#snippet reschedule()}
  <RescheduleButton />
{/snippet}
