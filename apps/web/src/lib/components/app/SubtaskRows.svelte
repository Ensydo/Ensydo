<script lang="ts">
  import type { Task } from '#lib/tasks.js';
  import { m } from '#lib/i18n.js';
  import { rowLineMotion } from '#lib/motion.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import SortableTaskRow from './SortableTaskRow.svelte';
  import TaskRow from './TaskRow.svelte';

  /**
   * The subtasks shown under a task (and theirs), unless folded; as cards on a board. Where they
   * can be dragged out of it (Drag.canDragOut), each is sortable in a group of its own: dragged,
   * it goes among the tasks at the top (and isn't shown here meanwhile).
   *
   * `bySection`: in a list by its sections (or a board's columns), only those in the task's
   * section; the others are rows of their own in theirs, and a line under these says where
   * ("1 in Doing · 1 in Review"; 3sjHeZGe, option D).
   *
   * Completed subtasks show only while the filter bar's Completed shows completed tasks (on a
   * board, its Completed column unfolded), as the top-level ones do (w09tM9XK); the count on
   * the parent's row still counts them.
   */
  let {
    task,
    card = false,
    bySection = false,
  }: { task: Task; card?: boolean; bySection?: boolean } = $props();

  const { data, model, sel, act, drag } = getWorkspace();
  const { cardShows } = $derived(model);
  /** The same one for every task without subtasks: a new one each time redrew them all (TvcCSzE8) */
  const NONE: readonly Task[] = [];
</script>

{@render kids(task)}

{#snippet kids(task: Task)}
  {@const all = data.subtasks.get(task.id) ?? NONE}
  {@const children = all.length
    ? (bySection ? model.subtasksHere(task, all) : all).filter(
        (c) => !drag.placed.has(c.id) && (!c.completedAt || model.doneSubtasksShown),
      )
    : NONE}
  {@const away = bySection && all.length ? model.subtasksAway(task) : []}
  {#if (children.length || away.length) && !act.foldedSubtasks.current.includes(task.id)}
    <li class="list-none">
      {#if children.length}
        <ul role="list" class={card ? 'ml-4' : 'ml-6'} data-testid="subtasks">
          {#each children as child (child.id)}
            <!-- Value by value, as in TaskRows (QxXEvNR6) -->
            {@const subtasks = act.subtaskInfo(child)}
            {@const selected = sel.isSelected(child.id)}
            {@const tint = model.tintOf(child)}
            {@const props = {
              task: child,
              card,
              shows: cardShows,
              subtasks,
              selected,
              onselect: (e?: MouseEvent) => sel.pick(child.id, e),
              onhold: () => sel.hold(child.id),
              onpick: () => sel.swipePick(child.id),
              ontoggle: (d: boolean) => act.toggle(child, d),
              menu: act.taskMenu(child),
              tint,
            }}
            {#if drag.canDragOut(child)}
              <SortableTaskRow {...props} index={0} group={`sub:${child.id}`} />
            {:else}
              <TaskRow {...props} dragDisabled={m.drag_reason_subtask()} />
            {/if}
            {@render kids(child)}
          {/each}
        </ul>
      {/if}
      {#if away.length}
        <!-- Quiet, as far in as the subtasks' titles: the ones in other sections, by section. -->
        <p
          class={[
            'text-muted-foreground text-row-meta md:text-xs pt-0.5 pb-1.5',
            card ? 'ml-4 ps-3' : 'ml-6 ps-9 pointer-coarse:ps-10',
          ]}
          data-testid="subtasks-away"
          in:rowLineMotion|global={task.id}
          out:rowLineMotion|global={task.id}
        >
          {#each away as a, i (a.section?.id ?? '')}
            {#if i}<span aria-hidden="true"> · </span>{/if}
            <span
              ><b class="text-foreground font-medium tabular-nums">{a.count}</b>
              {a.section
                ? m.subtasks_away_in({ section: a.section.name || m.untitled() })
                : m.subtasks_away_loose()}</span
            >
          {/each}
        </p>
      {/if}
    </li>
  {/if}
{/snippet}
