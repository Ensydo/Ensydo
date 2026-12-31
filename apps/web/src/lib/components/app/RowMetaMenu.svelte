<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import { rowMeta, type OpenRowMeta } from '#lib/row-meta.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import AssigneePicker from './AssigneePicker.svelte';
  import DueEditor from './DueEditor.svelte';
  import MoveToMenu from './MoveToMenu.svelte';
  import TagEditor from './TagEditor.svelte';

  /**
   * The editor of the row detail that was clicked (lib/row-meta.svelte.ts), at that detail: When
   * for its start, the same menu on the deadline for that, the tag picker, the assignee menu,
   * Move to for its list or section. Desktop only; on touch a tap on a detail opens the task.
   */
  const { act, data, model } = getWorkspace();

  /** What's open, and still shown while it closes */
  let shown = $state<OpenRowMeta | null>(null);
  $effect(() => {
    if (rowMeta.current) shown = rowMeta.current;
  });
  /** The task as it is now: the menus show each change at once */
  const task = $derived(shown && (data.view.tasks.get(shown.task.id) ?? shown.task));
  const accessors = (part: OpenRowMeta['part']) =>
    [
      () => rowMeta.current?.part === part,
      (open: boolean) => {
        if (!open && rowMeta.current?.part === part) rowMeta.current = null;
      },
    ] as const;
  const [dueGet, dueSet] = accessors('start');
  const [deadlineGet, deadlineSet] = accessors('deadline');
  const [tagsGet, tagsSet] = accessors('tags');
  const [assigneeGet, assigneeSet] = accessors('assignee');
  const [listGet, listSet] = accessors('list');
</script>

{#if shown && task}
  {@const at = shown.at}
  {#if shown.part === 'start' || shown.part === 'deadline'}
    {@const deadline = shown.part === 'deadline'}
    {#key shown}
      <DueEditor
        bind:open={deadline ? deadlineGet : dueGet, deadline ? deadlineSet : dueSet}
        {at}
        focus={deadline ? 'deadline' : 'start'}
        start={task.start}
        someday={task.someday}
        reminders={task.reminders}
        repeat={task.repeat}
        duration={task.duration}
        evening={task.evening}
        deadline={task.deadline}
        deadlineReminders={task.deadlineReminders}
        askEvery={task.askEvery}
        onchange={(c) =>
          void act.change(task.id, {
            ...c,
            // A new schedule replaces a snooze.
            ...(c.start !== undefined ? { snoozedUntil: null } : {}),
          })}
      />
    {/key}
  {:else if shown.part === 'tags'}
    {#key shown}
      <TagEditor
        part="at"
        {at}
        bind:open={tagsGet, tagsSet}
        tags={task.tags}
        suggestions={model.tagNames}
        onchange={(tags) => act.change(task.id, { tags })}
      />
    {/key}
  {:else if shown.part === 'assignee'}
    {#key shown}
      <AssigneePicker
        {at}
        bind:open={assigneeGet, assigneeSet}
        value={task.assignee}
        members={app.membersOf(task.listId)}
        me={app.me?.id}
        onchange={(assignee) => act.change(task.id, { assignee })}
      />
    {/key}
  {:else}
    {#key shown}
      <DropdownMenu.Root bind:open={listGet, listSet}>
        <DropdownMenu.Content
          customAnchor={at}
          align="start"
          class="max-h-menu min-w-48 overflow-y-auto"
          data-testid="row-move-menu"
        >
          <MoveToMenu
            lists={data.view.lists}
            listId={task.listId}
            section={task.section}
            onpick={(listId, section) =>
              listId === task.listId
                ? act.change(task.id, { section })
                : act.move(task, listId, section)}
          />
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {/key}
  {/if}
{/if}
