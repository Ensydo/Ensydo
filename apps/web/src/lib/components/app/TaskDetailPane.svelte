<script lang="ts">
  import { updateChecklist } from '@ensydo/kernel';
  import { prefs } from '#lib/prefs.svelte.js';
  import { taskNow, type Task } from '#lib/tasks.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import type { TaskPeek } from '#lib/task-peek.js';
  import TaskDetail from './TaskDetail.svelte';

  /**
   * A task's details, wired to the workspace. inSheet: the phone's bottom sheet; card: a board's
   * floating card; inline: open in place in the list; warm: built ahead, unseen (WarmCard).
   * float: /dev/open's floating card (FloatTaskCard), whose enlarge button makes it full screen;
   * `panel`: enlarged into the desktop's side panel, where it's the task panel's exactly (its
   * minimize makes it the card again; O9icEPVO). peek: a card shown for the mouse resting on a
   * link to the task (TaskLinkPeek): closing it and its ⤢ close the peek and open the task.
   */
  let {
    task,
    inSheet,
    card = false,
    inline = false,
    warm = false,
    float,
    peek,
  }: {
    task: Task;
    inSheet: boolean;
    card?: boolean;
    inline?: boolean;
    warm?: boolean;
    float?: { expanded: boolean; toggle: () => void; panel?: boolean };
    peek?: TaskPeek;
  } = $props();
  const asPanel = $derived(!!float?.panel);

  const { data, nav, model, sel, shell, act, lists } = getWorkspace();
</script>

<TaskDetail
  {task}
  readonly={task.lookOnly}
  lists={data.view.lists}
  tags={model.tagNames}
  onchange={(id, c, was) => act.change(id, c, was)}
  ontoggle={(d) => act.toggle(task, d)}
  ondelete={() => act.remove(task)}
  onrestore={() => lists.restoreTask(task.id)}
  onmove={(listId, section) => act.move(task, listId, section)}
  ondone={inSheet ? () => (sel.selectedId = null) : undefined}
  subtasks={data.view.subtasks.get(task.id) ?? []}
  parentTask={task.parent ? (data.view.tasks.get(task.parent) ?? null) : null}
  onaddsubtask={(text, id = task.id) => {
    // The parent as it is now (moved meanwhile, here or on another device: its subtask goes where
    // it went, wfgdxuBA); gone: nothing.
    const parent = taskNow(data.view.tasks, id) ?? (id === task.id ? task : undefined);
    if (parent) act.addSubtask(parent, text);
  }}
  onopen={(id) => (sel.selectedId = id)}
  ontogglesubtask={(t, d) => act.toggle(t, d)}
  onchecklist={(id, c) => data.edit(() => updateChecklist(data.engine(), id, c))}
  onchecklistchange={(id, c) => data.changeChecklist(id, c)}
  onchecklistmode={(id, mode, text) => data.setChecklistMode(id, mode, text)}
  onpin={() => act.pin(task)}
  onskip={() => act.skip(task)}
  onclose={peek
    ? peek.close
    : () => {
        sel.selectedId = null;
        if (!inSheet) shell.expandedId = null;
      }}
  focusTitle={sel.titleFocus === task.id}
  selectTitle={sel.titleSelect === task.id}
  ontitleselected={() => (sel.titleSelect = null)}
  inline={(inline && !asPanel) || card}
  rowTitle={inline && !asPanel}
  {warm}
  touch={shell.phone}
  expanded={asPanel ? undefined : float?.expanded}
  onexpand={peek
    ? peek.open
    : asPanel
      ? undefined
      : float
        ? float.toggle
        : inline || card
          ? () => {
              // The calendar: its setting goes to the side panel (minimize goes back).
              if (nav.current === 'calendar' && card) prefs.calendarDetails.current = 'panel';
              else shell.expandedId = task.id;
            }
          : undefined}
  backToCard={nav.board || nav.current === 'calendar'}
  onlocate={nav.list?.id !== task.listId && data.view.lists.some((l) => l.id === task.listId)
    ? () => nav.openFound(task)
    : undefined}
  oninline={asPanel
    ? float!.toggle
    : // (Not in a notebook: its notes always open in the panel, so minimize did nothing there;
      // IBFfyGAR)
      !inSheet &&
        !card &&
        !inline &&
        !shell.notebook &&
        (!nav.board || shell.expandedId === task.id)
      ? () => {
          shell.expandedId = null;
          // Back into the board's floating card; the calendar's setting goes to the floating card;
          // elsewhere, the setting goes to Inline.
          if (nav.current === 'calendar') prefs.calendarDetails.current = 'card';
          else if (!nav.board) prefs.taskDetails.current = 'inline';
        }
      : undefined}
/>
