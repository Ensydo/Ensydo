<script lang="ts">
  import Guard from './Guard.svelte';
  import { DragOverlay } from '@dnd-kit/svelte';
  import { m } from '#lib/i18n.js';
  import { landOnRow, liftCopy } from '#lib/drag-motion.svelte.js';
  import { colorHeading } from '#lib/lists.js';
  import { groupKey, overlaySource } from '#lib/workspace/drag.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import DropPreview from './DropPreview.svelte';
  import TaskRow from './TaskRow.svelte';

  /** showList, showSection: the copy shows what the rows show beside their title (TaskRows) */
  let {
    card,
    showList = false,
    showSection = false,
  }: { card: boolean; showList?: boolean; showSection?: boolean } = $props();

  const { data, nav, sel, drag, model } = getWorkspace();
  const idOf = overlaySource();

  const lift = liftCopy;
</script>

<!-- What follows the pointer while dragging a task: a copy. The row itself stays in the list as
     a placeholder; as the feedback, Svelte moving it (dragging down) took it out of the top layer
     and it vanished. Dropped, it lands on its row. -->
<!-- A copy that fails goes away on its own; the drag and the list carry on (lib/crash.svelte.ts). -->
<Guard where="drag">
  <DragOverlay dropAnimation={landOnRow}>
    {#snippet children(source)}
      {@const id = idOf(source)}
      {@const task = data.view.tasks.get(String(id))}
      {@const column = nav.list?.sections.find((s) => s.id === id)}
      {#if column && !card}
        <!-- A list's section: its heading, and how many tasks go with it. -->
        {@const count = drag.shownGroups.find((g) => groupKey(g) === column.id)?.tasks.length ?? 0}
        <div
          class="drag-lift bg-background flex w-[min(28rem,80vw)] items-baseline gap-2 rounded-md px-3 py-2 shadow-md"
          data-testid="drag-section"
        >
          <span
            class={[
              'truncate text-base font-semibold',
              nav.list?.color ? colorHeading(nav.list.color) : 'text-foreground',
            ]}>{column.name || m.untitled()}</span
          >
          <span class="text-muted-foreground shrink-0 text-xs">{m.drag_tasks({ count })}</span>
        </div>
      {:else if column}
        <div
          class="bg-muted flex h-11 w-[85vw] items-center rounded-lg px-4 text-sm font-semibold shadow-md sm:w-(--col-w)"
        >
          {column.name || m.untitled()}
        </div>
      {:else if task && drag.many}
        <!-- Several selected tasks: one stack of them, how many (they hide in the list meanwhile);
           the text where a title starts. -->
        <div
          class="drag-lift bg-background relative rounded-md px-2 pt-(--task-row-pt) pb-(--task-row-pb) text-sm font-semibold shadow-[0_3px_0_-1px_var(--background),0_4px_0_-1px_var(--border),var(--shadow-float)] [--line:var(--row-line)]"
          data-testid="drag-many"
        >
          <span class="flex h-(--line) items-center ps-6.5">
            {m.drag_tasks({ count: sel.picked.size })}
          </span>
          <DropPreview chips={drag.dropPreview} />
        </div>
      {:else if task}
        <!-- (The shadow on ::after: landing, it fades out.) Over Quick edit it shrinks out of the
           way, above the finger. -->
        <div
          class={[
            'relative origin-bottom transition-[scale,translate,opacity] duration-(--motion-move)',
            drag.quick !== 'off' && '-translate-y-16 scale-50 opacity-80',
          ]}
        >
          <ul
            {@attach lift}
            class={[
              'drag-lift relative',
              card
                ? ''
                : 'bg-background after:pointer-events-none after:absolute after:inset-0 after:rounded-md after:shadow-md rounded-md',
            ]}
          >
            <TaskRow
              {task}
              {card}
              still
              list={showList ? model.listsById.get(task.listId) : undefined}
              sectionName={showSection ? model.sectionNameOf(task) : undefined}
              selected={false}
              onselect={() => {}}
              ontoggle={() => {}}
            />
          </ul>
          <DropPreview chips={drag.dropPreview} />
        </div>
      {/if}
    {/snippet}
  </DragOverlay>
</Guard>
