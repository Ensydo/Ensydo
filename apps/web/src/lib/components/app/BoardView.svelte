<script lang="ts">
  import { HeadingButton } from '#lib/components/ui/heading-button/index.js';
  import { opensFirst } from '#lib/board-first.js';
  import { columnRoom } from '#lib/column-room.js';
  import { scrollFade } from '#lib/scroll-fade.js';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Plus from '@lucide/svelte/icons/plus';
  import { DragDropProvider } from '@dnd-kit/svelte';
  import { m } from '#lib/i18n.js';
  import { foldBlock } from '#lib/motion.svelte.js';
  import { boardPan, boardWheel, keepOpenCardInSight } from '#lib/workspace/board.svelte.js';
  import { COMPLETE, DONE, groupKey } from '#lib/workspace/drag.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import BoardColumn from './BoardColumn.svelte';
  import BoardScrollbar from './BoardScrollbar.svelte';
  import ListHabits from './ListHabits.svelte';
  import CompleteDrop from './CompleteDrop.svelte';
  import DragPreview from './DragPreview.svelte';
  import ScheduleColumn from './ScheduleColumn.svelte';
  import ShowOlder from './ShowOlder.svelte';
  import SortableColumn from './SortableColumn.svelte';
  import SortableTaskRow from './SortableTaskRow.svelte';
  import TaskRow from './TaskRow.svelte';
  import WindowedRows from './WindowedRows.svelte';

  /**
   * A list shown as a board: a column per section (or per group of a date, priority or tag:
   * Drag's group mode, with the empty groups as columns while a task is dragged), and a Completed
   * column.
   */
  const { model, sel, act, lists, shell, board: boardUi, drag, nav, data } = getWorkspace();
  const { config, cardShows, listDone, doneOpen } = $derived(model);
  /** Completed more than 7 days ago, not read yet (cold): offered at the column's end */
  const older = $derived(nav.list ? (data.olderCount(nav.list.id) ?? 0) : 0);
  /** (A card open in a column is wider than it, over the columns beside it: see BoardColumn.) */
  const columnClass = 'flex w-[85vw] shrink-0 snap-center snap-always flex-col sm:w-(--col-w)';

  keepOpenCardInSight(getWorkspace());
</script>

<!-- Phones: columns snap to the middle, the first one to the board's start (the screen's width
     but for a peek of the next column, KeJ6rqp6) and the last one to its end. A swipe turns one
     column, however fast (snap-always, XGaGiSrD). -->
<!-- Desktop: no room under the columns for the board's scrollbar, a thin one lies over their
     bottom edge (BoardScrollbar), so they run down to the window's bottom (crtxoBjt). -->
<div
  class="flex min-h-0 flex-1 snap-x snap-mandatory gap-3 overflow-x-auto px-3 sm:px-[max(0.5rem,calc((100%-var(--col-w))/2))] md:snap-none md:px-4"
  bind:this={boardUi.boardEl}
  {@attach boardWheel}
  {@attach boardPan}
  {@attach opensFirst(nav.lookKey, () => drag.dragging)}
  style:--col-w="{boardUi.columnWidth}px"
  data-testid="board"
  data-cards={model.boardCards || undefined}
  data-board-scroll={shell.phone ? undefined : ''}
>
  <DragDropProvider {...drag.dnd}>
    <!-- Before the tasks' columns: the events, unless they're in their days' (aANPPMy5), and the
         list's habits, or Today's (3CA8rO8T). -->
    {#if drag.schedule.length}<ScheduleColumn days={drag.schedule} class={columnClass} />{/if}
    {#if nav.list || nav.current === 'today'}<ListHabits
        list={nav.list}
        column
        class={columnClass}
      />{/if}
    <!-- Each column, and below it the empty space down to the board's bottom, which cards
           can be dropped into too. Sections' columns are dragged by their header. -->
    {#if drag.groupMode}
      {#each nav.list ? drag.shownTaskGroups : drag.shownSmartGroups as g (g.key)}
        <div class={columnClass}>
          <BoardColumn group={{ section: null, tasks: g.tasks }} grouped={g} />
        </div>
      {/each}
    {:else}
      {#each drag.orderedBoardGroups as group (groupKey(group))}
        {#if group.section}
          <SortableColumn
            id={group.section.id}
            index={drag.columnOrder.indexOf(group.section.id)}
            class={columnClass}
          >
            {#snippet children(handle)}
              <BoardColumn {group} {handle} />
            {/snippet}
          </SortableColumn>
        {:else}
          <div class={columnClass}>
            <BoardColumn {group} />
          </div>
        {/if}
      {/each}
    {/if}
    {@const addSection = lists.canAddSection && !drag.groupMode}
    {@const doneColumn =
      (listDone.length || older) &&
      ((config.done ?? 'column') === 'column' || doneOpen.current) &&
      (doneOpen.current || !shell.phone)}
    {#if addSection || doneColumn}
      <!-- The board's last column: + Add section on top, Completed under it (Z1jttm3e); hidden in
           View options, only while the filter bar's Completed is on (Nd78SGCk). -->
      <div
        class="flex max-h-full w-[85vw] shrink-0 snap-center snap-always flex-col gap-2 self-start sm:w-(--col-w)"
        data-testid="board-end"
      >
        {#if addSection}
          <button
            type="button"
            class="text-subtle-foreground hover:text-muted-foreground focus-ring flex h-9 shrink-0 items-center gap-1.5 rounded-control px-2 text-sm"
            onclick={() => void lists.addSection()}
          >
            <Plus class="size-4" />
            {m.board_add_section()}
          </button>
        {/if}
        {#if doneColumn}
          <!-- An open card dropped here is checked off. On phones only while completed tasks are
           shown (the filter bar's chip): folded, it took a whole column's swipe (KeJ6rqp6). -->
          <CompleteDrop
            id={COMPLETE}
            class="flex min-h-0 flex-col rounded-control p-1"
            data-board-column
            data-testid="completed-column"
          >
            <HeadingButton
              quiet
              aria-expanded={doneOpen.current}
              onclick={() => (doneOpen.current = !doneOpen.current)}
            >
              <ChevronRight class="size-3.5 motion-chevron {doneOpen.current ? 'rotate-90' : ''}" />
              {m.view_completed()}
              <span class="text-xs font-normal">{listDone.length}</span>
            </HeadingButton>
            {#if doneOpen.current}
              <!-- Room around the cards, so the open one's edge isn't cut off (as in BoardColumn). -->
              <ul
                class="-mx-1 -mt-1 min-h-0 overflow-y-auto px-1 pt-1"
                data-testid="completed-list"
                data-column-scroll
                {@attach scrollFade}
                {@attach shell.phone ? columnRoom : undefined}
                in:foldBlock
                out:foldBlock
              >
                <!-- Dragged into a section, a card is open again. Only the cards near the screen are
                 built (WindowedRows): a list's Completed can hold hundreds. -->
                {#if config.sort === 'manual'}
                  <WindowedRows
                    items={drag.shownDone}
                    keep={[sel.selected?.id, drag.dragSource]}
                    column
                  >
                    {#snippet row(task, index)}
                      <SortableTaskRow
                        {task}
                        {index}
                        group={DONE}
                        card
                        shows={cardShows}
                        selected={sel.isSelected(task.id)}
                        onselect={(e) => sel.pick(task.id, e)}
                        onhold={() => sel.hold(task.id)}
                        onpick={() => sel.swipePick(task.id)}
                        ontoggle={(d) => act.toggle(task, d)}
                        menu={act.taskMenu(task)}
                      />
                    {/snippet}
                  </WindowedRows>
                {:else}
                  <WindowedRows items={listDone} keep={[sel.selected?.id]}>
                    {#snippet row(task)}
                      <TaskRow
                        {task}
                        card
                        shows={cardShows}
                        dragDisabled={m.drag_reason_completed()}
                        selected={sel.isSelected(task.id)}
                        onselect={(e) => sel.pick(task.id, e)}
                        onhold={() => sel.hold(task.id)}
                        onpick={() => sel.swipePick(task.id)}
                        ontoggle={(d) => act.toggle(task, d)}
                        menu={act.taskMenu(task)}
                      />
                    {/snippet}
                  </WindowedRows>
                {/if}
                {#if nav.list}<li class="list-none"><ShowOlder spaceId={nav.list.id} /></li>{/if}
              </ul>
            {/if}
          </CompleteDrop>
        {/if}
      </div>
    {/if}
    <DragPreview card />
  </DragDropProvider>
  {#if shell.cardShown}
    <!-- Room to scroll the last column out from under the details card -->
    <div class="shrink-0" style:width="{shell.detailWidth}px" aria-hidden="true"></div>
  {/if}
</div>
<!-- (Over the board's bottom: the list pane, <main>, is its positioned box and ends with it.) -->
{#if !shell.phone}<BoardScrollbar board={boardUi.boardEl} />{/if}
