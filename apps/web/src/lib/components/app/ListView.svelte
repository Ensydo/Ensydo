<script lang="ts">
  import { DragDropProvider } from '@dnd-kit/svelte';
  import { scrollEdge } from '#lib/scroll-fade.js';
  import DragPreview from './DragPreview.svelte';
  import AddRow from './AddRow.svelte';
  import DoneSection from './DoneSection.svelte';
  import ShowOlder from './ShowOlder.svelte';
  import ListDescription from './ListDescription.svelte';
  import ShowcaseBanner from './ShowcaseBanner.svelte';
  import ListHabits from './ListHabits.svelte';
  import GetStartedRow from './GetStartedRow.svelte';
  import { getStarted } from '#lib/get-started.svelte.js';
  import TagFilterBar from './TagFilterBar.svelte';
  import EmptyList from './EmptyList.svelte';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import SublistSections from './SublistSections.svelte';
  import TaskGroups from './TaskGroups.svelte';

  /** A list grouped by something other than its sections (those: SectionListView). */
  const { nav, model, shell, addBar, drag } = getWorkspace();
  const list = $derived(nav.list);
  const { sublists, listDone } = $derived(model);
  const empty = $derived(!!list && !list.open.length && !sublists.length);
</script>

<div
  class="flex-1 overflow-y-auto [scrollbar-gutter:stable] md:[scrollbar-gutter:stable_both-edges] px-2 pb-6 max-sm:pb-[var(--nav-room,7rem)] md:ps-[max(1.5rem,calc(var(--gs,var(--g,0rem))+0.5rem))] md:pe-[max(1.5rem,calc(var(--ge,var(--g,0rem))+0.5rem))]"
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
  <!-- Desktop: phones add with their +. Completed tasks are among the others or in a section at
       the end, as the filter bar's Completed says (model.doneMode). An empty list has none: its
       New task says it (XOwptaez). -->
  {#if list && !shell.phone && !addBar.cardAtTop && !empty}<AddRow
      fallback
      onopen={() => addBar.openCardAtTop()}
    />{/if}
  <!-- Nothing left to do (completed ones don't count): what to start with, above them. -->
  {#if empty}<EmptyList />{/if}
  <!-- Dropped into a group, a task takes its date, priority or tag (Drag's group mode). -->
  <DragDropProvider {...drag.dnd}>
    <TaskGroups groups={drag.shownTaskGroups} showList={false} showSection nested />
    <DragPreview card={false} showSection />
  </DragDropProvider>
  <!-- An area's page: its lists' tasks, a section each. -->
  <SublistSections />
  {#if model.doneMode === 'section'}<DoneSection
      done={listDone}
      showList={false}
      showSection
      older={list?.id}
    />{:else if model.doneMode === 'inline' && list}<ShowOlder spaceId={list.id} />{/if}
</div>
