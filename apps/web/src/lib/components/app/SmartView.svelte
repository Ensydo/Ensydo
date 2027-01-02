<script lang="ts">
  import TagFilterBar from './TagFilterBar.svelte';
  import { OVERDUE } from '#lib/arrange.js';
  import { DragDropProvider } from '@dnd-kit/svelte';
  import DragPreview from './DragPreview.svelte';
  import { scrollEdge } from '#lib/scroll-fade.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import AddRow from './AddRow.svelte';
  import SmartEmpty from './SmartEmpty.svelte';
  import DoneSection from './DoneSection.svelte';
  import ShowOlder from './ShowOlder.svelte';
  import TodayRoutines from './TodayRoutines.svelte';
  import GetStartedRow from './GetStartedRow.svelte';
  import { getStarted } from '#lib/get-started.svelte.js';
  import NewTaskCard from './NewTaskCard.svelte';
  import ScheduleBlock from './ScheduleBlock.svelte';
  import TaskGroups from './TaskGroups.svelte';
  import ListDescription from './ListDescription.svelte';
  import { reducedMotion } from '#lib/motion.svelte.js';
  import { todayDone } from '@ensydo/kernel';

  /** Today, Upcoming, Anytime, Someday, Assigned and a tag: tasks from several lists. */
  const { nav, model, shell, addBar, drag, data } = getWorkspace();
  const { current } = $derived(nav);
  const { config, smartGroups, viewDone } = $derived(model);

  /**
   * Today's last task was checked off while the view was open: SmartEmpty's "All done" draws its
   * tick once per check-off. Set before the empty state is rendered ($effect.pre) when today's
   * done count rises while Today is empty, and cleared once the animation has played, so a view or
   * filter switch (SmartEmpty mounting again) and a deleted or moved last task don't replay it.
   * Opening a Today that's already done shows the end state, nothing moving.
   */
  const taskCount = $derived(smartGroups.reduce((n, g) => n + g.tasks.length, 0));
  const doneToday = $derived(current === 'today' ? todayDone(data.view, nav.today).length : 0);
  let playDone = $state(false);
  let seen: { view: string | null | undefined; done: number; armed: boolean } | undefined;
  let playTimer: ReturnType<typeof setTimeout> | undefined;
  $effect.pre(() => {
    const view = current;
    const count = taskCount;
    const done = doneToday;
    const same = seen?.view === view;
    // Tasks were there in this view since it opened: only then is an empty Today a check-off.
    const armed = view === 'today' && (count > 0 || (same && seen!.armed));
    if (count > 0 || view !== 'today') {
      playDone = false;
      clearTimeout(playTimer);
    } else if (armed && same && done > seen!.done && !reducedMotion()) {
      playDone = true;
      clearTimeout(playTimer);
      playTimer = setTimeout(() => (playDone = false), 1200);
    }
    seen = { view, done, armed };
  });

  /** Today with its Overdue group at the top (above the habits, pinned tasks even above it) */
  const overdueFirst = $derived(current === 'today' && config.overdue === 'top');
  const split = $derived(drag.shownSmartGroups.findIndex((g) => g.key === OVERDUE) + 1);
  // (Without an Overdue group split is 0: the habits first, as ever.)
  const aboveHabits = $derived(drag.shownSmartGroups.slice(0, split));
  const belowHabits = $derived(drag.shownSmartGroups.slice(split));
  /**
   * Upcoming's week of events: grouped by date under each day's heading (drag.shownSmartGroups),
   * grouped otherwise in the Schedule after the groups, which come first (6zRmgfRH, JYUtw1eS)
   */
  const scheduleAfter = $derived(current === 'upcoming' && config.group !== 'due');
  /** Desktop: Add a task ends the view, no group having one of its own (UHUnulWx) */
  const endAdd = $derived(!shell.phone && taskCount > 0 && !addBar.groupAdds);
</script>

<!-- Laid out as a list's (ListView, SectionListView; BOuZt1bm): the pane keeps half the header's
     gutter, the rows inset by px-2, and the filter bar in the scroller, scrolling away with the
     tasks. -->
<div
  class="flex-1 overflow-y-auto scrollbar-gutter-stable md:scrollbar-gutter-both px-2 pb-6 max-sm:pb-nav-room md:ps-view-rows-start md:pe-view-rows-end"
  {@attach scrollEdge}
  data-testid="smart-view"
  data-add-rows
  data-even-headings={current === 'today' || undefined}
>
  <!-- A saved filter's description, as a list's (ListView; GiCPzQ4c) -->
  {#if nav.savedFilter}<div class="mb-2 max-sm:ps-3 md:px-2">
      <ListDescription filter={nav.savedFilter} />
    </div>{/if}
  <!-- Get started atop Today (and the Inbox) while steps are open (7PC9CFC9); it scrolls away with
       the tasks (WgBVGppR). -->
  {#if getStarted.shown && current === 'today'}<GetStartedRow class="md:px-2" />{/if}
  <TagFilterBar inline />
  {#if current === 'today'}<ScheduleBlock days={1} />{/if}
  <!-- Today's Overdue group may go above the habits (View: Overdue, Top). -->
  {#if current === 'today' && !overdueFirst}<TodayRoutines />{/if}
  <!-- T (desktop) or + with no task in view (phones): the new task is written in a card right
       here; its row then shows where the view sorts it. (One opened by the Add a task ending the
       view goes here once that row has gone: a group took its own.) -->
  {#if addBar.cardAtTop || (addBar.newCard?.atEnd && !addBar.newCard.floating && endAdd === false)}<NewTaskCard
    />{/if}
  <!-- Dropped into a group, a task takes its date, priority, tag or list (Drag's group mode). -->
  <DragDropProvider {...drag.dnd}>
    <!-- Each row says where it lives: its list (unless the group heading names it) and section. -->
    {#if overdueFirst}
      <TaskGroups
        groups={aboveHabits}
        showList={config.group !== 'list'}
        showSection
        addRows={!shell.phone}
      />
      <TodayRoutines />
      <TaskGroups
        groups={belowHabits}
        showList={config.group !== 'list'}
        showSection
        addRows={!shell.phone}
      />
    {:else}
      <TaskGroups
        groups={drag.shownSmartGroups}
        showList={config.group !== 'list'}
        showSection
        addRows={!shell.phone}
      />
    {/if}
    <DragPreview card={false} showList={config.group !== 'list'} showSection />
  </DragDropProvider>
  <!-- Desktop: groups a new task wouldn't stay in (Overdue, by priority or tag) have no Add a
       task of their own (TaskGroups); with none that has one, Add a task ends the view (UHUnulWx).
       Empty, SmartEmpty's New task says it. -->
  {#if endAdd}
    {@const here = !!addBar.newCard?.atEnd && !addBar.newCard.floating}
    {#if here}<NewTaskCard />{/if}
    <AddRow fallback adding={here} onopen={addBar.openAtEnd} />
  {/if}
  {#if scheduleAfter}<ScheduleBlock days={7} />{/if}
  {#if !taskCount}<SmartEmpty {playDone} />{/if}
  <!-- Its completed tasks in a section at the end, as the filter bar's Completed says (inline,
       they're among the others; model.smartShown). Anytime's are all of them: older ones too. -->
  {#if viewDone && model.doneMode === 'section'}<DoneSection
      done={viewDone}
      showList
      showSection
      older={current === 'anytime' ? '' : undefined}
      marked={current === 'today'}
    />{:else if viewDone && model.doneMode === 'inline' && current === 'anytime'}<div class="mt-3">
      <ShowOlder />
    </div>{/if}
</div>
