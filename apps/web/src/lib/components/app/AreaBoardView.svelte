<script lang="ts">
  import { HeadingButton } from '#lib/components/ui/heading-button/index.js';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { DragDropProvider } from '@dnd-kit/svelte';
  import { sectionGroups } from '@ensydo/kernel';
  import { sortTasks } from '#lib/arrange.js';
  import { m } from '#lib/i18n.js';
  import { opensFirst } from '#lib/board-first.js';
  import { columnRoom } from '#lib/column-room.js';
  import { scrollFade } from '#lib/scroll-fade.js';
  import { boardPan, boardWheel, keepOpenCardInSight } from '#lib/workspace/board.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import BoardScrollbar from './BoardScrollbar.svelte';
  import ListHabits from './ListHabits.svelte';
  import EmptyList from './EmptyList.svelte';
  import ListIcon from './ListIcon.svelte';
  import SubtaskRows from './SubtaskRows.svelte';
  import TaskRow from './TaskRow.svelte';
  import WindowedRows from './WindowedRows.svelte';

  /**
   * An area shown as a board (owXoeCwF): a column per list in it (the
   * sidebar's order), each with that list's sections inside, its cards under their heading. The
   * column's heading opens the list. Cards open as on a list's board; they aren't dragged here
   * (into another column would move a task to another list).
   */
  const { model, sel, act, shell, board: boardUi, drag, nav, data } = getWorkspace();
  const { sublists, cardShows, config } = $derived(model);
  /** (As BoardView's: phones a column and a peek of the next, desktop the board's width.) */
  keepOpenCardInSight(getWorkspace());
  const columnClass = 'flex w-[85vw] shrink-0 snap-center snap-always flex-col sm:w-(--col-w)';
</script>

<div
  class="flex min-h-0 flex-1 snap-x snap-mandatory gap-3 overflow-x-auto px-3 sm:px-[max(0.5rem,calc((100%-var(--col-w))/2))] md:snap-none md:px-4"
  bind:this={boardUi.boardEl}
  {@attach boardWheel}
  {@attach boardPan}
  {@attach opensFirst(nav.lookKey, () => drag.dragging)}
  style:--col-w="{boardUi.columnWidth}px"
  data-testid="board"
  data-area-board
  data-cards={model.boardCards || undefined}
  data-board-scroll={shell.phone ? undefined : ''}
>
  <DragDropProvider {...drag.dnd}>
    <!-- The area's own habits: the board's first column (3CA8rO8T). -->
    {#if nav.list}<ListHabits list={nav.list} column class={columnClass} />{/if}
    {#each sublists as sub (sub.id)}
      {@const name = sub.name || m.untitled()}
      {@const groups = sectionGroups(sub).filter((g) => g.section || g.tasks.length)}
      {@const count = sub.open.filter((t) => !t.parent).length}
      <div class={columnClass}>
        <div
          class="relative flex min-h-0 flex-col rounded-control p-1"
          data-board-column
          data-details-group
          data-testid="area-column"
          data-column-list={sub.id}
        >
          <h2 class="flex h-9 shrink-0 items-center px-1.5">
            <HeadingButton
              class="min-w-0"
              aria-label={m.sublist_open({ name })}
              data-testid="area-column-open"
              onclick={() => nav.show(sub.id)}
            >
              <ListIcon list={sub} />
              <span class="truncate">{name}</span>
              <span class="text-muted-foreground text-xs font-normal">{count || ''}</span>
              <ChevronRight class="text-muted-foreground size-3.5 shrink-0" />
            </HeadingButton>
          </h2>
          {#if !groups.length}<div data-add-start="" data-add-list={sub.id}></div>{/if}
          <!-- Room around the cards inside the scroller, as in BoardColumn, so their outline and
               the open one's ring aren't cut off. -->
          <div
            class="-mx-1 -mt-1 min-h-0 overflow-x-hidden overflow-y-auto px-1 pt-1 scrollbar-gutter-stable"
            data-column-scroll
            {@attach scrollFade}
            {@attach shell.phone ? columnRoom : undefined}
          >
            {#each groups as g (g.section?.id ?? '')}
              <section data-testid="area-column-section" data-section={g.section?.id ?? ''}>
                {#if g.section || sub.sections.length}
                  <h3
                    class="text-muted-foreground flex items-baseline gap-1.5 px-1.5 pt-2 pb-1 text-xs font-semibold"
                  >
                    <span class="truncate">{g.section?.name || m.no_section()}</span>
                    <span class="font-normal">{g.tasks.length || ''}</span>
                  </h3>
                {/if}
                <!-- Where + dragged in opens its room while there's no card (drop-room) -->
                <div data-add-start={g.section?.id ?? ''} data-add-list={sub.id}></div>
                <ul>
                  <WindowedRows
                    items={config.sort === 'manual'
                      ? g.tasks
                      : sortTasks(
                          g.tasks,
                          config.sort,
                          config.dir,
                          data.view.lists,
                          model.heldActivity,
                        )}
                    keep={[sel.selected?.id]}
                    column
                  >
                    {#snippet row(task)}
                      <TaskRow
                        {task}
                        card
                        shows={cardShows}
                        subtasks={act.subtaskInfo(task)}
                        dragDisabled={m.drag_reason_sublist({ name })}
                        selected={sel.isSelected(task.id)}
                        onselect={(e) => sel.pick(task.id, e)}
                        onhold={() => sel.hold(task.id)}
                        onpick={() => sel.swipePick(task.id)}
                        ontoggle={(d) => act.toggle(task, d)}
                        menu={act.taskMenu(task)}
                      />
                      <SubtaskRows {task} card />
                    {/snippet}
                  </WindowedRows>
                </ul>
              </section>
            {/each}
          </div>
        </div>
      </div>
    {:else}
      <!-- No lists yet: the area's New list, as in its list layout -->
      <div class="w-full"><EmptyList /></div>
    {/each}
  </DragDropProvider>
  {#if shell.cardShown}
    <!-- Room to scroll the last column out from under the details card -->
    <div class="shrink-0" style:width="{shell.detailWidth}px" aria-hidden="true"></div>
  {/if}
</div>
{#if !shell.phone}<BoardScrollbar board={boardUi.boardEl} />{/if}
