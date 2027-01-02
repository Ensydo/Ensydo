<script lang="ts">
  import { columnRoom } from '#lib/column-room.js';
  import { columnFade } from '#lib/scroll-fade.js';
  import { drawnUntilAway } from '#lib/near.js';
  import { DESKTOP_REACH, phoneReach } from '#lib/board-reach.js';
  import type { Attachment } from 'svelte/attachments';
  import { sortTasks } from '#lib/arrange.js';
  import { m } from '#lib/i18n.js';
  import { groupLook } from '#lib/group-look.js';
  import { slowed } from '#lib/animation-speed.js';
  import { CLOSE_MS } from '#lib/motion.svelte.js';
  import type { Section, Task } from '#lib/tasks.js';
  import type { TaskGroup } from '#lib/arrange.js';
  import type { ScheduleDay } from '#lib/workspace/calendars.svelte.js';
  import { groupKey } from '#lib/workspace/drag.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ColumnAdd from './ColumnAdd.svelte';
  import ColumnBelow from './ColumnBelow.svelte';
  import DayEventsDrop from './DayEventsDrop.svelte';
  import NewTaskCard from './NewTaskCard.svelte';
  import SectionDrop from './SectionDrop.svelte';
  import SectionHeader from './SectionHeader.svelte';
  import SortableTaskRow from './SortableTaskRow.svelte';
  import SubtaskRows from './SubtaskRows.svelte';
  import WindowedRows from './WindowedRows.svelte';

  /**
   * A board's column: a section's open tasks (cards), with New task under them (desktop). On a board
   * grouped by date, priority or tag (`grouped`), a group's: dropped in, a task takes its field
   * (Drag's group mode); an empty one shows dashed while a task is dragged.
   */
  let {
    group,
    handle,
    grouped,
  }: {
    group: { section: Section | null; tasks: Task[] };
    /** Drags the column, by its header (the "No section" column can't be) */
    handle?: Attachment<HTMLElement>;
    /** `events`: its day's calendar events, above its tasks */
    grouped?: TaskGroup & { empty?: boolean; events?: ScheduleDay };
  } = $props();

  const { data, nav, model, sel, shell, act, lists, addBar, board: boardUi, drag } = getWorkspace();
  const list = $derived(nav.list);
  const { config, cardShows } = $derived(model);
  const key = $derived(grouped?.key ?? groupKey(group));
  /** "No section" is named after the list while the list has no sections at all (KeJ6rqp6). */
  const name = $derived(
    grouped?.label ??
      (group.section?.name ||
        (list && !list.sections.length ? list.name || m.untitled() : m.no_section())),
  );

  /** A new task is being written in this column (also beside a task open in the side panel) */
  const newHere = $derived(
    !grouped &&
      !!addBar.newCard &&
      !addBar.newCard.floating &&
      addBar.newCard.section === (group.section?.id ?? null),
  );
  /**
   * A new task's card in this column is wider than the column without the column changing its
   * width: its scroller reaches out over the columns beside it, with as much padding, so the other
   * cards stay where they are, and the card spreads over that padding (PlaceCard). On phones to
   * the board's edges (it spans the screen, as in a list); on a desktop a little, for the card's
   * room past its row (`DESKTOP_REACH`). It stays so until the card has folded away. (An open
   * task floats over the board: FloatTaskCard.)
   */
  const open = $derived(newHere);
  let spread = $state(false);
  $effect(() => {
    if (open) {
      spread = true;
      return;
    }
    const timer = setTimeout(() => (spread = false), slowed(CLOSE_MS + 100));
    return () => clearTimeout(timer);
  });
  let reach = $state({ left: 0, right: 0 });
  function reachOut(el: HTMLElement) {
    const board = boardUi.boardEl;
    const column = el.closest<HTMLElement>('[data-board-column]');
    if (!board || !column) return;
    const measure = () => {
      reach = shell.phone
        ? phoneReach(board, column.getBoundingClientRect())
        : { left: DESKTOP_REACH, right: DESKTOP_REACH };
    };
    measure();
    board.addEventListener('scroll', measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(board);
    ro.observe(column);
    return () => {
      board.removeEventListener('scroll', measure);
      ro.disconnect();
    };
  }
</script>

<div
  class={[
    'relative flex min-h-0 flex-col rounded-control p-1',
    spread && 'z-10',
    grouped?.empty && 'border-border border border-dashed',
  ]}
  data-board-column
  data-jump-id={grouped && shell.phone ? grouped.key : undefined}
  data-details-group
  data-testid="column"
  data-column-section={grouped ? undefined : (group.section?.id ?? '')}
  data-group-drop={grouped?.key}
>
  {#if grouped}
    {@const look = groupLook(grouped.key, name, nav.today, nav.current)}
    <SectionHeader
      section={null}
      label={name}
      warn={grouped.warn}
      icon={look.icon}
      iconClass={look.iconClass}
      tone={look.tone}
      hint={look.hint}
      count={group.tasks.length}
      collapsed={false}
      horizontal
    />
  {:else if group.section}
    {@const section = group.section}
    {@const at = list!.sections.findIndex((s) => s.id === section.id)}
    <!-- Dragged by its heading; the section's menu has the same for the keyboard (Move left). -->
    <div {@attach handle} data-column-handle class="cursor-pointer">
      <SectionHeader
        {section}
        count={group.tasks.length}
        collapsed={false}
        bind:renaming={
          () => lists.renamingSection === section.id,
          (v) => (lists.renamingSection = v ? section.id : null)
        }
        onrename={(name) => void data.updateSection(section.id, { name })}
        ondelete={() => void lists.removeSection(section)}
        horizontal
        tint={list!.color}
        onmove={(dir) => void lists.moveSection(section, dir)}
        canmove={[at > 0, at < list!.sections.length - 1]}
        onaddbeside={lists.canAddSection
          ? (dir) => void lists.addSection({ section, dir })
          : undefined}
      />
    </div>
  {:else}
    <!-- "No section" is a column with a heading too (a list's list view has none, KeJ6rqp6). -->
    <SectionHeader
      section={null}
      label={name}
      count={group.tasks.length}
      collapsed={false}
      horizontal
      testid="no-section"
    />
  {/if}
  {#if !grouped && shell.phone}
    <!-- Where + dragged into the column while it's empty opens its room (drop-room) -->
    <div data-add-start={group.section?.id ?? ''}></div>
  {/if}
  <!-- (A board with Cards on pads its columns its own way: layout.css's --column-pad-*/--column-in-*.) -->
  <!-- No scrollbar flashing in while cards move about (dragging, and closing the gap
     after a drop); dnd-kit still scrolls it while dragging. -->
  <!-- Room around the cards inside the scroller, so their focus outline and the open one's
       ring aren't cut off at its edges. Its scrollbar's room is kept while nothing scrolls, so
       the cards' text doesn't rewrap when a new card makes it scroll; never sideways (a card
       shrinking back from its reach flashed a horizontal bar). -->
  <!-- Drawn in full from its first frame, skipped (layout.css) only once out of sight: laid out at
       the skipped one's 60vh in its first frame, the New task under a short column stood near the
       window's bottom and jumped up ~540 px a frame later, on every start on a board (CLS ~0.2,
       5mp0mZGw). -->
  <div
    class={[
      '-mx-1 -mt-1 min-h-0 overflow-x-hidden px-1 pt-1 scrollbar-gutter-stable',
      drag.dragging || drag.settling ? 'overflow-y-hidden' : 'overflow-y-auto',
      // Reaching out on a desktop: the columns beside it, under its padding, can still be used.
      spread && !shell.phone && 'pointer-events-none *:pointer-events-auto',
    ]}
    data-column-scroll
    data-bar-hidden={spread && !shell.phone ? '' : undefined}
    style:margin-left={spread ? `calc(${-reach.left}px - var(--column-pad-l, 4px))` : undefined}
    style:margin-right={spread ? `calc(${-reach.right}px - var(--column-pad-r, 4px))` : undefined}
    style:padding-left={spread ? `calc(${reach.left}px + var(--column-in-l, 4px))` : undefined}
    style:padding-right={spread
      ? `max(0px, calc(${reach.right}px + var(--column-in-r, 4px)))`
      : undefined}
    {@attach columnFade}
    {@attach drawnUntilAway}
    {@attach shell.phone ? columnRoom : undefined}
    {@attach spread ? reachOut : undefined}
  >
    <!-- (A day's events are room enough to drop on: an empty column's, pulled up over what follows,
         would cut them off.) -->
    <SectionDrop
      id={key}
      active={drag.dragging && !grouped?.events}
      class={boardUi.belowColumn === key ? 'bg-selection' : ''}
    >
      {#if grouped?.events}
        <DayEventsDrop id={key} day={grouped.events} />
        {#if shell.phone}
          <!-- Where + dragged into a day without tasks opens its room, as below an empty column's
               heading -->
          <li data-add-start="" data-add-day={grouped.key} aria-hidden="true"></li>
        {/if}
      {/if}
      <!-- Beside a card (N or + over it), a new task is written there, sorted another way too:
           once added, it goes where the sort puts it. -->
      <!-- Sorted, the cards show sorted (while dragging: in the dragged order, sorted when it
           started); a drop sets the column and maybe the neighbour's date or priority (Drag). -->
      <WindowedRows
        items={config.sort === 'manual' || drag.dragIds || grouped
          ? group.tasks
          : sortTasks(group.tasks, config.sort, config.dir, data.view.lists, model.heldActivity)}
        keep={[sel.selected?.id, drag.dragSource, addBar.newCard?.beside?.id]}
        column
      >
        {#snippet row(task, index)}
          <!-- A new task right above this card (+ dropped on its upper half) or below it. -->
          {#if addBar.newCard?.beside?.id === task.id && addBar.newCard.beside.before}
            <NewTaskCard />
          {/if}
          <SortableTaskRow
            {task}
            {index}
            group={key}
            card
            flip={!!grouped}
            shows={cardShows}
            subtasks={act.subtaskInfo(task)}
            up={grouped ? undefined : model.upOf(task)}
            selected={sel.isSelected(task.id)}
            onselect={(e) => sel.pick(task.id, e)}
            onhold={() => sel.hold(task.id)}
            onpick={() => sel.swipePick(task.id)}
            ontoggle={(d) => act.toggle(task, d)}
            menu={act.taskMenu(task)}
            tint={model.tintOf(task)}
          />
          <SubtaskRows {task} card bySection={!grouped} />
          {#if addBar.newCard?.beside?.id === task.id && !addBar.newCard.beside.before}
            <NewTaskCard />
          {/if}
        {/snippet}
      </WindowedRows>
      <!-- Else at the column's end, where it's added (ZxXsCbuv). -->
      {#if newHere && !addBar.newCard?.beside}
        <NewTaskCard />
      {/if}
    </SectionDrop>
  </div>
</div>
<ColumnBelow
  id={key}
  onover={(v) => {
    if (v) boardUi.belowColumn = key;
    else if (boardUi.belowColumn === key) boardUi.belowColumn = null;
  }}
>
  <!-- Desktop: New task under the cards, for a new card at the column's end; under its scroller,
       so it stays in sight below a long column, and where a card dropped goes to its end
       (ASjd9HR9). Phones have none: the bottom bar's + adds to the column in view. -->
  {#if !grouped && !shell.phone}
    <ColumnAdd
      {name}
      empty={!group.tasks.length}
      adding={newHere}
      onopen={() => void addBar.openNewCardNear({ section: group.section?.id ?? null })}
    />
  {/if}
</ColumnBelow>
