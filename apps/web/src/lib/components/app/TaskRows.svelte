<script lang="ts">
  import { m } from '#lib/i18n.js';
  import type { Task } from '#lib/tasks.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import NewTaskCard from './NewTaskCard.svelte';
  import SectionDrop from './SectionDrop.svelte';
  import SortableTaskRow from './SortableTaskRow.svelte';
  import SubtaskRows from './SubtaskRows.svelte';
  import TaskRow from './TaskRow.svelte';
  import WindowedRows from './WindowedRows.svelte';

  /**
   * A list of task rows. nested: subtasks show under their parent (unless folded); reason: why
   * the rows can't be dragged.
   */
  let {
    tasks,
    showList,
    showSection = false,
    reason,
    nested = false,
    group,
    sortable = false,
    flip = true,
    drop,
  }: {
    tasks: Task[];
    showList: boolean;
    /** Each task's section beside its title (any view not grouped by section) */
    showSection?: boolean;
    reason?: string;
    nested?: boolean;
    /** The view's group these rows are (a new task's card is written beside one of them) */
    group?: string;
    /** Dragged within and between the view's groups (Drag's group mode), unless `reason` */
    sortable?: boolean;
    /** Group mode moves the rows making room itself (SortableTaskRow); false: dnd-kit does */
    flip?: boolean;
    /** Tasks can be dropped into it as into a section, empty or not (its drag group) */
    drop?: string;
  } = $props();

  const { model, sel, shell, act, addBar, drag } = getWorkspace();
  /**
   * The day these rows are grouped by, if they are. Its own derived: the parent's groups are new
   * objects after every change of the address, and a row's props read from them made new props
   * for every row (QxXEvNR6).
   */
  const groupDate = $derived(group && /^\d{4}-\d{2}-\d{2}$/.test(group) ? group : undefined);
  /** The same for the rows' sortables (their effect reads it) */
  const groupKey = $derived(group ?? '');
  /** The task a new task's card is written beside, in this group */
  const beside = $derived(
    addBar.newCard && !addBar.newCard.floating && addBar.newCard.group?.key === group
      ? addBar.newCard.beside
      : undefined,
  );
</script>

<!-- Under a heading, tasks line up with its name: on phones its chevron shows only while it's
     folded, after the count; on desktop it hangs to the left. -->
{#if drop}
  <SectionDrop id={drop} active={drag.dragging && !drag.columnIds && shell.phone}>
    {@render rows()}
  </SectionDrop>
{:else}
  <ul role="list">
    {@render rows()}
  </ul>
{/if}

{#snippet rows()}
  <WindowedRows items={tasks} keep={[sel.selected?.id, beside?.id, drag.dragSource]}>
    {#snippet row(task, index)}
      {#if beside?.id === task.id && beside.before}<NewTaskCard />{/if}
      <!-- What a row shows is read value by value: a state read for the props object itself made
           a new one, and redrew every row, whenever the state changed but the values didn't
           (opening or closing a task did, QxXEvNR6). -->
      {@const subtasks = nested ? act.subtaskInfo(task) : undefined}
      {@const list = showList ? model.listsById.get(task.listId) : undefined}
      {@const sectionName = showSection ? model.sectionNameOf(task) : undefined}
      {@const selected = sel.isSelected(task.id)}
      {@const tint = model.tintOf(task)}
      {@const props = {
        task,
        subtasks,
        list,
        sectionName,
        selected,
        onselect: (e?: MouseEvent) => sel.pick(task.id, e),
        onhold: () => sel.hold(task.id),
        onpick: () => sel.swipePick(task.id),
        ontoggle: (d: boolean) => act.toggle(task, d),
        menu: act.taskMenu(task),
        tint,
        groupDate,
      }}
      {#if sortable && !reason && !task.completedAt}
        <SortableTaskRow {...props} {index} group={groupKey} {flip} />
      {:else}
        <TaskRow {...props} dragDisabled={task.completedAt ? m.drag_reason_completed() : reason} />
      {/if}
      {#if nested}<SubtaskRows {task} />{/if}
      {#if beside?.id === task.id && !beside.before}<NewTaskCard />{/if}
    {/snippet}
  </WindowedRows>
{/snippet}
