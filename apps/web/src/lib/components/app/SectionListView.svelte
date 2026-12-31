<script lang="ts">
  import { scrollEdge } from '#lib/scroll-fade.js';
  import AddRow from './AddRow.svelte';
  import ListDescription from './ListDescription.svelte';
  import ShowcaseBanner from './ShowcaseBanner.svelte';
  import ListHabits from './ListHabits.svelte';
  import GetStartedRow from './GetStartedRow.svelte';
  import { getStarted } from '#lib/get-started.svelte.js';
  import TagFilterBar from './TagFilterBar.svelte';
  import { DragDropProvider } from '@dnd-kit/svelte';
  import { PINNED, sortTasks } from '#lib/arrange.js';
  import EmptyList from './EmptyList.svelte';
  import { groupIcon, shoppingPart } from '#lib/shopping-lists.svelte.js';
  import { whenIdle } from '#lib/calm.js';
  import { m } from '#lib/i18n.js';
  import { tips } from '#lib/tips.svelte.js';
  import type { Attachment } from 'svelte/attachments';
  import type { Task } from '#lib/tasks.js';
  import { groupKey, withDone } from '#lib/workspace/drag.js';
  import { reportLeftoverSections } from '#lib/workspace/leftovers.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import DoneSection from './DoneSection.svelte';
  import ShowOlder from './ShowOlder.svelte';
  import TaskRow from './TaskRow.svelte';
  import DragPreview from './DragPreview.svelte';
  import NewTaskCard from './NewTaskCard.svelte';
  import SectionDrop from './SectionDrop.svelte';
  import SectionHeader from './SectionHeader.svelte';
  import SectionOutline from './SectionOutline.svelte';
  import { DONE_SECTION } from '#lib/workspace/views.js';
  import SortableColumn from './SortableColumn.svelte';
  import SortableTaskRow from './SortableTaskRow.svelte';
  import SublistSections from './SublistSections.svelte';
  import SubtaskRows from './SubtaskRows.svelte';
  import TaskGroups from './TaskGroups.svelte';
  import WindowedRows from './WindowedRows.svelte';
  import { screenRows } from '#lib/first-rows.js';

  /**
   * A list grouped by section, sorted any way. In manual order tasks are dragged into place (and
   * into Completed); sorted otherwise, each section's tasks follow the sorting and stay put, like
   * a board's columns. Sections are renamed, dragged and jumped to either way.
   */
  const { data, nav, model, sel, shell, act, lists, drag, addBar, filter } = getWorkspace();
  const list = $derived(nav.list);
  const { sublists, listDone, config, sections } = $derived(model);
  const manual = $derived(config.sort === 'manual');
  const empty = $derived(!!list && !list.open.length && !sublists.length);
  type Group = (typeof drag.orderedGroups)[number];

  // A shopping list's icons and what's often bought (MwduwHc4): after its first frame.
  $effect(() => {
    if (list?.shopping) whenIdle(() => void shoppingPart.ahead().catch(() => {}));
  });
  const OftenBought = $derived(list?.shopping ? shoppingPart.current?.OftenBought : undefined);

  /**
   * "Completed" chosen in the filter bar: the completed tasks show where they were, among the open
   * ones of their section, by their place in it.
   */
  const doneBySection = $derived.by(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built fresh, never mutated after
    const by = new Map<string, Task[]>();
    if (model.doneMode !== 'inline' || !list) return by;
    const known = new Set(list.sections.map((s) => s.id));
    for (const t of listDone) {
      const key = t.section && known.has(t.section) ? t.section : '';
      by.set(key, [...(by.get(key) ?? []), t]);
    }
    return by;
  });
  let root = $state<HTMLElement>();
  /**
   * The sections' outline in the margin (SectionOutline; desktop, where the headings scroll by).
   * Phones draw none, but it still tells the header the section in view (B6UPcQs4).
   */
  const outline = $derived(sections.length >= 1);
  // Another list's sections left on the screen after a switch (seen once): reported.
  $effect(() => {
    const id = list?.id;
    if (!id || !root) return;
    const el = root;
    const timer = setTimeout(() => {
      const shown = new Set(drag.orderedGroups.flatMap((g) => (g.section ? [g.section.id] : [])));
      reportLeftoverSections(el, id, shown);
    }, 2000);
    return () => clearTimeout(timer);
  });

  // Phones, a long list with sections: scrolled through it a lot (three screens and more on one
  // visit), Go to would have jumped there (tips.svelte.ts).
  $effect(() => {
    if (!shell.phone || !root || sections.length < 4) return;
    const el = root;
    // (Not read now: the list was just built, reading it would lay it out before its first frame.)
    let last: number | null = null;
    let moved = 0;
    const onscroll = () => {
      moved += Math.abs(el.scrollTop - (last ?? el.scrollTop));
      last = el.scrollTop;
      if (moved < el.clientHeight * 3) return;
      tips.slow('go-sections');
      el.removeEventListener('scroll', onscroll);
    };
    el.addEventListener('scroll', onscroll, { passive: true });
    return () => el.removeEventListener('scroll', onscroll);
  });

  /**
   * The row the open task is in: its own, or for a subtask its top task's, under which it's drawn
   * (a subtask's link opened its part with only its first rows, the card coming with the rest a
   * moment later, out of sight: VJUoJGYW). A subtask in another section than its parent is a row
   * of its own there.
   */
  const openRow = $derived.by(() => {
    let task = sel.selected;
    while (task?.parent && !model.apartFrom(task)) {
      const up = data.view.tasks.get(task.parent);
      if (!up) break;
      task = up;
    }
    return task?.id;
  });

  /**
   * The open task's part, those above it and those below it down to a screen past its row: built
   * whole from the start. A link to a task far down (`/t/…`) builds its part down to its row and
   * scrolls there; parts above it with only their first rows grew a frame later and pushed it out
   * of sight, its own part's rows below it the parts under it (CLS up to 0.45, 8tOWbDF1). The
   * parts below, in sight under it, had none of the first rows left (handed out from the list's
   * top): a part's heading and Add a task row at the window's edge, pushed out of sight a frame
   * later as its rows came in (ssaw5QPV).
   */
  const toOpen = $derived.by(() => {
    const id = openRow;
    const groups = drag.orderedGroups;
    const at = id
      ? groups.findIndex(
          (g) =>
            g.tasks.some((t) => t.id === id) ||
            doneBySection.get(g.section?.id ?? '')?.some((t) => t.id === id),
        )
      : -1;
    if (at < 0) return new Set<string>();
    const own = rowsOf(groups[at]!);
    let below = own.length - 1 - own.findIndex((t) => t.id === id);
    const screen = screenRows();
    let end = at + 1;
    for (; end < groups.length && below < screen; end++) below += rowsOf(groups[end]!).length;
    return new Set(groups.slice(0, end).map(groupKey));
  });

  /**
   * How many tasks without a section show: during a drag as before it (a part going flat as its
   * last task is dragged out moved the list under the pointer), once dropped as dropped (going
   * by the stored list, the part went flat only once the write was in, and the list moved up a
   * while after the drop had landed: PwNspcTo).
   */
  const looseShown = $derived(
    [
      ...((drag.dragging ? model.groups : drag.orderedGroups).find((g) => !g.section)?.tasks ?? []),
      ...(doneBySection.get('') ?? []),
    ].filter((t) => !filter.hides(t.id)).length,
  );

  /** A part's rows: its open tasks, with its completed ones in their places while shown */
  function rowsOf(group: Group): Task[] {
    const done = doneBySection.get(group.section?.id ?? '') ?? [];
    // While dragging (and until saved), in the dragged order (sorted when it started).
    if (!manual && drag.dragIds) return [...group.tasks, ...done];
    if (!manual)
      return sortTasks(
        [...group.tasks, ...done],
        config.sort,
        config.dir,
        data.view.lists,
        model.heldActivity,
      );
    const stored = model.groups.find((g) => groupKey(g) === groupKey(group))?.tasks ?? [];
    return withDone(
      group.tasks,
      done,
      drag.dragIds && drag.moved ? { id: drag.moved, stored } : null,
    );
  }
</script>

{#snippet body(group: Group, handle?: Attachment<HTMLElement>)}
  {@const key = groupKey(group)}
  {@const foldKey = group.section ? key : `none:${list!.id}`}
  <!-- "No section" has no heading: its tasks sit above the sections, never folded. -->
  {@const folded =
    !!group.section && (drag.sectionDrag || lists.collapsed.current.includes(foldKey))}
  {@const cardHere =
    !!addBar.newCard &&
    !addBar.newCard.floating &&
    !addBar.newCard.beside &&
    !addBar.newCard.pinned &&
    addBar.newCard.section === (group.section?.id ?? null)}
  <!-- The tasks without a section, none shown, above sections: no room at all (no Add a task
       either), so the first heading is the list's top and the outline lines up with it. (As
       they were before a drag: a part going flat as its last task is dragged out moved the list
       under the pointer.) A new task's card written there (T) keeps it so on desktop: its mark
       takes no room, the card floats over the list, and nothing moves until the task is added
       (ufboJ7Fr). On phones a + dragged in keeps the room it made. -->
  <!-- (A shopping list on desktop has its one Add a task there.) -->
  {@const flat =
    !group.section &&
    !!sections.length &&
    !(cardHere && shell.phone) &&
    !looseShown &&
    (shell.phone || !list?.shopping)}
  <!-- A part of the list under the pointer shows its "Add a task" (flow-root: the heading's margin
       is inside it, so there are no gaps between the parts). -->
  <div
    class="flow-root"
    data-add-group
    data-section-of={group.section ? group.section.listId : undefined}
    data-section-id={group.section?.id}
    data-details-group
  >
    {#if group.section}
      {@const section = group.section}
      <SectionHeader
        {section}
        icon={groupIcon(list!, section)}
        iconClass="text-muted-foreground"
        tint={list!.color}
        count={group.tasks.length}
        collapsed={folded}
        bind:renaming={
          () => lists.renamingSection === section.id,
          (v) => (lists.renamingSection = v ? section.id : null)
        }
        {handle}
        tight={!shell.phone}
        unstuck={!shell.phone}
        ontoggle={() => lists.toggleCollapsed(foldKey)}
        onrename={(name) => void data.updateSection(section.id, { name })}
        ondelete={() => void lists.removeSection(section)}
        onmove={(dir) => void lists.moveSection(section, dir)}
        canmove={[sections[0]?.id !== section.id, sections.at(-1)?.id !== section.id]}
      />
    {/if}
    <SectionDrop id={key} active={drag.dragging && !drag.columnIds && shell.phone} {flat}>
      <!-- A new task beside a task (N or + over it) is written there, sorted another way too:
           once added, it goes where the sort puts it; else at the section's end (cardHere). -->
      <WindowedRows
        items={rowsOf(group)}
        keep={[openRow, drag.dragSource, addBar.newCard?.beside?.id]}
        whole={toOpen.has(key) || folded}
        {folded}
      >
        {#snippet row(task)}
          <!-- Completed: rows that stay put. A folded section shows only the task dragged into
               it, so the drag goes on. Sorted another way, a drop sets the section and maybe
               the neighbour's date or priority, not the place (Drag). -->
          {#if task.completedAt}
            {#if !folded}
              {#if addBar.newCard?.beside?.id === task.id && addBar.newCard.beside.before}
                <NewTaskCard />
              {/if}
              <TaskRow
                {task}
                subtasks={task.completedAt ? undefined : act.subtaskInfo(task)}
                dragDisabled={m.drag_reason_completed()}
                selected={sel.isSelected(task.id)}
                onselect={(e) => sel.pick(task.id, e)}
                onhold={() => sel.hold(task.id)}
                onpick={() => sel.swipePick(task.id)}
                ontoggle={(d) => act.toggle(task, d)}
                menu={act.taskMenu(task)}
                tint={model.tintOf(task)}
              />
              {#if !task.completedAt}<SubtaskRows {task} bySection />{/if}
              {#if addBar.newCard?.beside?.id === task.id && !addBar.newCard.beside.before}
                <NewTaskCard />
              {/if}
            {/if}
          {:else if !folded || task.id === drag.dragSource}
            {@const index = group.tasks.indexOf(task)}
            <!-- A new task right above this one (the + dropped on its upper half) or below it. -->
            {#if addBar.newCard?.beside?.id === task.id && addBar.newCard.beside.before}
              <NewTaskCard />
            {/if}
            <SortableTaskRow
              {task}
              {index}
              group={key}
              subtasks={act.subtaskInfo(task)}
              up={model.upOf(task)}
              selected={sel.isSelected(task.id)}
              onselect={(e) => sel.pick(task.id, e)}
              onhold={() => sel.hold(task.id)}
              onpick={() => sel.swipePick(task.id)}
              ontoggle={(d) => act.toggle(task, d)}
              menu={act.taskMenu(task)}
              tint={model.tintOf(task)}
              nest={drag.nestTarget === task.id
                ? 'target'
                : drag.nestTarget && drag.dragging
                  ? 'source'
                  : undefined}
            />
            <SubtaskRows {task} bySection />
            {#if addBar.newCard?.beside?.id === task.id && !addBar.newCard.beside.before}
              <NewTaskCard />
            {/if}
          {/if}
        {/snippet}
      </WindowedRows>
      {#if cardHere}<NewTaskCard />{/if}
      <!-- Desktop: phones add with their +. The card written here takes its place. A folded
             section has it too, and unfolds for the new task. Part of the drop area, so a drag
             needs no extra room (it stays put, hidden, while dragging). An empty list's
             tasks without a section have none: its New task says it (XOwptaez). -->
      <!-- (A new task's card floats over the list and leaves it where it is: nothing below
           moves, L2LOsbUH.) -->
      <!-- (A shopping list has only the one at its top: what's added there finds its group; added
           in a group, it would stay in that one, whatever it is. MwduwHc4) -->
      {#if !shell.phone && (group.section ? !list?.shopping : !empty && !flat)}
        <li class="list-none" data-flip="add:{key}">
          <AddRow
            label={group.section
              ? m.add_to_section({ name: group.section.name || m.untitled() })
              : undefined}
            fallback={!group.section}
            adding={!!addBar.newCard &&
              !addBar.newCard.floating &&
              !addBar.newCard.pinned &&
              addBar.newCard.section === (group.section?.id ?? null)}
            onopen={() => {
              if (folded) lists.toggleCollapsed(foldKey);
              addBar.openNewCard({ section: group.section?.id ?? null });
            }}
          />
        </li>
      {/if}
    </SectionDrop>
  </div>
{/snippet}

<div
  bind:this={root}
  class="flex-1 overflow-y-auto scrollbar-gutter-stable md:scrollbar-gutter-both px-2 pb-6 max-sm:pb-nav-room md:ps-view-rows-start md:pe-view-rows-end"
  {@attach scrollEdge}
  data-add-rows
>
  <!-- Part of the content, not the header: it scrolls away, and shows only at the very top.
       Desktop: the pane keeps half the header's gutter, as rows inset by px-2; so do the
       description and chips: all start on the header's icon. Get started first in the
       Inbox, while steps are open (NDThBpTl, 7PC9CFC9): it scrolls away with the rest (WgBVGppR). -->
  {#if list?.inbox && getStarted.shown}<GetStartedRow class="md:px-2" />{/if}
  {#if list}<div class="mb-2 max-sm:ps-3 md:px-2"><ListDescription {list} /></div>
    <ShowcaseBanner {list} />{/if}
  <!-- The filter bar above the routines: they're part of what it filters (Types, EyelGWYA). -->
  <TagFilterBar inline />
  {#if list}<ListHabits {list} />{/if}
  <DragDropProvider {...drag.dnd}>
    <!-- Pinned: room below it, so the tasks without a section don't read as pinned too
         (kVLYF98x). Dragged into, a task is pinned; out into a section, unpinned (bgjdvmPv). -->
    {#if drag.pinnedShown}
      {@const pinnedFold = `${list?.id}:${model.config.group}:${PINNED}`}
      {@const pinnedCard =
        !!addBar.newCard &&
        !addBar.newCard.floating &&
        !addBar.newCard.beside &&
        !!addBar.newCard.pinned}
      <!-- Like a section: Add a task at its end (desktop), the new task added pinned (7z2xztas). -->
      <div class="mb-4 flow-root" data-testid="pinned-group" data-add-group data-pinned>
        <TaskGroups
          groups={[
            {
              key: PINNED,
              label: m.group_pinned(),
              tasks: drag.shownPinned,
              empty: !drag.shownPinned.length,
            },
          ]}
          showList={false}
          showSection
          nested
          pinnedDrop
        />
        {#if pinnedCard}<NewTaskCard />{/if}
        {#if !shell.phone}
          <div data-flip="add:{PINNED}">
            <AddRow
              label={m.add_to_section({ name: m.group_pinned() })}
              adding={!!addBar.newCard && !addBar.newCard.floating && !!addBar.newCard.pinned}
              onopen={() => {
                if (lists.collapsed.current.includes(pinnedFold)) lists.toggleCollapsed(pinnedFold);
                addBar.openNewCard({ section: null, pinned: true });
              }}
            />
          </div>
        {/if}
      </div>
    {/if}
    <!-- Nothing left to do (completed ones don't count): what to start with, above the completed
         ones, or below the sections when there are some (completed ones then sit in theirs). -->
    {#if empty && !sections.length}<EmptyList />{/if}
    {#if outline && list}<SectionOutline
        sections={model.doneMode === 'section' && listDone.length
          ? [...sections, { id: DONE_SECTION, name: m.view_completed() }]
          : sections}
        tint={list.color}
        scroller={root}
        phone={shell.phone}
      />{/if}
    <!-- Sections are dragged by their heading; meanwhile they all show folded. -->
    {#each drag.orderedGroups as group (groupKey(group))}
      {#if group.section}
        <SortableColumn
          id={group.section.id}
          index={drag.columnOrder.indexOf(group.section.id)}
          button="[data-section-toggle]"
          keyboard={false}
        >
          {#snippet children(handle)}
            {@render body(group, handle)}
          {/snippet}
        </SortableColumn>
      {:else}
        {@render body(group)}
      {/if}
    {/each}
    <!-- An area's page: its lists' tasks, a section each. -->
    <SublistSections />
    {#if empty && sections.length}<EmptyList />{/if}

    <!-- Completed tasks show in their places or in a section here (the filter bar's Completed);
         while a task is dragged, a place to drop it on to check it off. -->
    <DoneSection
      done={model.doneMode === 'section' ? listDone : []}
      showList={false}
      showSection
      drop
      older={model.doneMode === 'section' ? list?.id : undefined}
    />
    {#if model.doneMode === 'inline' && list}<ShowOlder spaceId={list.id} />{/if}
    {#if OftenBought && list && !filter.active}<OftenBought {list} />{/if}
    <DragPreview card={false} />
  </DragDropProvider>
</div>
