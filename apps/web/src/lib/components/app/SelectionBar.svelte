<script lang="ts">
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import BatchBar from './BatchBar.svelte';

  /**
   * The batch bar for the tasks picked now: on desktops over the list pane (MainPane), on phones
   * inside the bottom bar's pill (MobileNav, PMaHQbbZ), which is its surface there (`inPill`).
   */
  let { inPill = false }: { inPill?: boolean } = $props();
  const { data, model, sel, batch } = getWorkspace();
</script>

<BatchBar
  {inPill}
  count={sel.picked.size}
  lists={data.view.lists}
  listId={new Set(sel.pickedTasks.map((t) => t.listId)).size === 1
    ? sel.pickedTasks[0]!.listId
    : null}
  tags={model.tagNames}
  tagged={sel.pickedTasks.map((t) => t.tags)}
  members={sel.pickedMembers}
  pinned={sel.pickedTasks.every((t) => t.pinnedAt)}
  kinds={{
    note: sel.pickedTasks.some((t) => t.kind === 'task' && !t.completedAt),
    task: sel.pickedTasks.some((t) => t.kind === 'note'),
  }}
  {...batch.actions}
/>
