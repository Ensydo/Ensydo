<script module lang="ts">
  import { part } from '#lib/lazy.svelte.js';

  // Views the first screen rarely is: loaded when first shown, or once the browser is idle.
  const forYouViewPart = part(() => import('./ForYouView.svelte'));
  const activityViewPart = part(() => import('./ActivityView.svelte'));
  const draftsViewPart = part(() => import('./DraftsView.svelte'));
  const completedViewPart = part(() => import('./CompletedView.svelte'));
  const calendarPagePart = part(() => import('./CalendarPage.svelte'));
  const remindersPagePart = part(() => import('./RemindersPage.svelte'));
  const habitsPagePart = part(() => import('./HabitsPage.svelte'));
  const archiveViewPart = part(() => import('./ArchiveView.svelte'));
  const trashViewPart = part(() => import('./TrashView.svelte'));
  // Keys pressed while a view loads are its own: pressed again once it's there (agiJHkae).
  const VIEW_KEYS = { replay: true };
</script>

<script lang="ts">
  import { segmentGlide } from '#lib/segment-glide.js';
  import FolderArchive from '@lucide/svelte/icons/folder-archive';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import CircleSlash from '@lucide/svelte/icons/circle-slash';
  import FilePen from '@lucide/svelte/icons/file-pen';
  import Activity from '@lucide/svelte/icons/activity';
  import Bell from '@lucide/svelte/icons/bell';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import * as Tabs from '#lib/components/ui/tabs/index.js';
  import { m } from '#lib/i18n.js';
  import { afterPaint } from '#lib/gradually.svelte.js';
  import { barIn, barOut } from '#lib/motion.svelte.js';
  import { motionIn, motionOut } from '#lib/motion/runtime/transitions.js';
  import { isTab } from '#lib/routes.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import SelectionBar from './SelectionBar.svelte';
  import BoardView from './BoardView.svelte';
  import AreaBoardView from './AreaBoardView.svelte';
  import ListHabits from './ListHabits.svelte';
  import ScheduleBlock from './ScheduleBlock.svelte';
  import SmartEmpty from './SmartEmpty.svelte';
  import ListView from './ListView.svelte';
  import SectionListView from './SectionListView.svelte';
  import SmartView from './SmartView.svelte';
  import GetStartedRow from './GetStartedRow.svelte';
  import InvitationBanner from './InvitationBanner.svelte';
  import ShareRequests from './ShareRequests.svelte';
  import { app } from '#lib/app.svelte.js';
  import { getStarted } from '#lib/get-started.svelte.js';
  import Lazy from './Lazy.svelte';
  import FirstSync from './FirstSync.svelte';

  /** The view shown below the page header, and the batch bar over it while tasks are selected. */
  const { data, nav, model, sel, shell, lists, drag, addBar, reminders, drafts } = getWorkspace();
  const { current, today, list } = $derived(nav);
  const { configurable, bySection } = $derived(model);
  /** This device's first sync is still coming in: nothing of it in the view yet, or part of it */
  const firstSync = $derived(app.firstSync && !app.syncedOnce && data.loaded);
  const nothingYet = $derived(firstSync && !data.view.lists.length);

  /**
   * The tab tapped lights up on the next frame, and its view is built after that
   * frame (building the Completed tab's rows took ~400 ms on a phone-speed CPU, the tab waiting).
   */
  let tab = $state<string | null>(null);
  /** The task open when the pane was last pressed (its click beside the tasks closes that one) */
  let pressedOn: string | null = null;
  /** The press began in /dev/open's floating card */
  let pressedInCard = false;
  const tool = $derived(nav.tool);
  const hasWontDo = $derived(
    tool === 'history' && data.view.lists.some((l) => l.done.some((t) => t.cancelled)),
  );
  const tabs = $derived(
    tool === 'updates'
      ? [
          // The bell's number, on the tab that lists those reminders (klOFEV7b).
          {
            id: 'updates',
            label: m.updates_for_you(),
            icon: Sparkles,
            count: reminders.unseen.length,
          },
          { id: 'reminders', label: m.tool_reminders(), icon: Bell },
          // What others did (moved from History, RDDu4kBq)
          { id: 'activity', label: m.history_tab(), icon: Activity },
        ]
      : tool === 'history'
        ? [
            // Once this device kept changes with nowhere to go (W1W0v2AG)
            ...(drafts.list.length || current === 'drafts'
              ? [{ id: 'drafts', label: m.drafts_tab(), icon: FilePen }]
              : []),
            { id: 'completed', label: m.view_completed(), icon: CircleCheck },
            // Once there is a won't-do task (mOU9siuA)
            ...(hasWontDo || current === 'wontdo'
              ? [{ id: 'wontdo', label: m.wontdo_name(), icon: CircleSlash }]
              : []),
            { id: 'archive', label: m.view_archive(), icon: FolderArchive },
            { id: 'trash', label: m.view_trash(), icon: Trash2 },
          ]
        : null,
  );
  async function showTab(v: string) {
    if (!isTab(v)) return;
    tab = v;
    await afterPaint();
    // (Another tab tapped meanwhile: that one shows instead.)
    if (tab !== v) return;
    nav.show(v);
    tab = null;
  }

  /**
   * The tabs' labels don't fit across (German, five tabs on a phone: 6eVKxjJx): every tab but the
   * one shown is its icon only. Measured with the labels in, in any language; what still doesn't
   * fit scrolls, the tab shown scrolled into view.
   */
  let tabList = $state<HTMLElement | null>(null);
  /** The tabs as they'd be with every label in (hidden), to measure against the room there is */
  let tabMeasure = $state<HTMLElement | null>(null);
  let compact = $state(false);
  const shown = $derived(tab ?? current);
  $effect(() => {
    const el = tabList;
    const full = tabMeasure;
    if (!el || !full) return;
    const root = el.parentElement!;
    const fit = () => {
      const cs = getComputedStyle(root);
      const room = root.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      // The list's padding (3px a side) on top of the triggers.
      compact = full.scrollWidth + 6 > room;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(root);
    ro.observe(full);
    return () => ro.disconnect();
  });
  $effect(() => {
    void compact;
    const el = tabList;
    const on = el?.querySelector<HTMLElement>(`[data-value="${shown}"]`);
    if (!el || !on || el.scrollWidth <= el.clientWidth) return;
    // Its own scroller only (scrollIntoView would move the page's too).
    const l = on.offsetLeft - el.offsetLeft;
    if (l < el.scrollLeft) el.scrollLeft = l - 3;
    else if (l + on.offsetWidth > el.scrollLeft + el.clientWidth)
      el.scrollLeft = l + on.offsetWidth - el.clientWidth + 3;
  });

  // Phones: a new task's card in the list stands out from the list behind it, and a task open in
  // place the same way, the same look and timing (NpyqZe4r): one veil over the list (`.row-veil`,
  // layout.css), the page's colour a little darker, under the header's pill and the card. A new
  // task's card that added its task waits for its row, already closing: the list comes back from
  // the Enter, and from the moment a card in place starts to close.
  const standsOut = $derived(
    shell.phone &&
      ((!!addBar.newCard &&
        !addBar.newCard.floating &&
        addBar.newCard.key !== addBar.newCardAdded) ||
        // (Not a board's: its card rises over the page, under PageRecede's shade, FloatCards.)
        (shell.floatCard && !shell.besideCard && !!sel.selected && !nav.board)),
  );
  /**
   * `standsOut` on the page: the veil fades in from the frame after the tap (the tap's own task
   * builds the card, JSixEdrs) and goes from the moment it ends. One element on a layer of its
   * own, not each row in sight fading on a layer of its own: those layers, made in the card's first
   * frame, left strips of the list unpainted on a phone for a frame or two (the rows "dimming
   * twice", QMapSEmm) and dropped frames of the card's opening (4yqDa6nV).
   */
  let dimmed = $state(false);
  $effect(() => {
    if (!standsOut) {
      dimmed = false;
      return;
    }
    const f = requestAnimationFrame(() => (dimmed = true));
    return () => cancelAnimationFrame(f);
  });
</script>

<!-- A click beside the tasks folds a task open in place back into its row. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<main
  class="relative flex min-h-0 min-w-0 flex-1 flex-col"
  data-dim-rows={dimmed || undefined}
  onpointerdowncapture={(e) => {
    pressedOn = sel.selectedId;
    pressedInCard = e.target instanceof Element && !!e.target.closest('[data-float-card]');
  }}
  onclick={(e) => {
    // Only the task open when it was pressed: one that opened meanwhile (a task's link in the
    // card, followed on mousedown) stays, though the click lands beside it.
    if (!shell.floatCard || !sel.selectedId || sel.selectedId !== pressedOn) return;
    // Pressed in the floating card (it's in the list's or the board's scroller): let go beside
    // what was pressed, the click lands on the scroller, still no click beside it.
    if (pressedInCard) return;
    // Along the path the click took: what was clicked may be gone by now (a button whose icon
    // changed as it was clicked, the floating card's ⤢). The card on a desktop board is in the
    // board's scroller: what's pressed in it stays.
    const on = e
      .composedPath()
      .some(
        (n) =>
          n instanceof Element &&
          n.matches(
            'li,button,input,textarea,a,label,form,[role=dialog],[role=menu],[data-float-card]',
          ),
      );
    if (!on) sel.selectedId = null;
  }}
>
  {#if tabs}
    <!-- Updates and History: each tab keeps its own URL. -->
    <!-- Scrolled, the header's pill takes them in (islands.ts tabsInPill); phones: 16 px in, 4 px
         inside its edges (TABS_INSET). -->
    <Tabs.Root
      value={shown}
      onValueChange={(v) => void showTab(v)}
      data-islands-tabs
      data-probe="view-tabs"
      class="relative shrink-0 px-2 pb-3 max-md:px-4 md:ps-[calc(var(--gs,var(--g,0rem))+1rem+var(--sb,0px))] md:pe-[calc(var(--ge,var(--g,0rem))+1rem+var(--sb,0px))]"
    >
      <!-- Phones: across the screen and thumb-sized, always with their icons (7MaZbgXO); where the labels are too long
           for that, as icons with the shown tab's label (6eVKxjJx). -->
      <Tabs.List
        bind:ref={tabList}
        class="max-w-full justify-start overflow-x-auto [scrollbar-width:none] max-sm:w-full"
        data-testid="{tool}-tabs"
        {@attach segmentGlide}
        data-compact={compact || undefined}
      >
        {#each tabs as t (t.id)}
          <Tabs.Trigger
            value={t.id}
            class="pointer-coarse:text-row"
            title={compact && t.id !== shown ? t.label : undefined}
            data-testid="{tool}-tab-{t.id}"
          >
            <t.icon /><span class={compact && t.id !== shown ? 'sr-only' : undefined}
              >{t.label}</span
            >
            {#if 'count' in t && t.count}
              <span
                class="bg-state text-state-foreground min-w-4 rounded-pill px-1 text-center text-tiny leading-4 font-semibold tabular-nums"
                data-testid="{tool}-tab-{t.id}-count">{t.count > 99 ? '99+' : t.count}</span
              >
            {/if}
          </Tabs.Trigger>
        {/each}
      </Tabs.List>
      <div
        class="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden"
        aria-hidden="true"
      >
        <div bind:this={tabMeasure} class="flex w-max">
          {#each tabs as t (t.id)}
            <span
              class="inline-flex items-center gap-1 px-1.5 text-meta font-medium whitespace-nowrap max-sm:text-row [&_svg]:size-3.5"
              ><t.icon />{t.label}{#if 'count' in t && t.count}<span class="min-w-4 px-1 text-tiny"
                  >99+</span
                >{/if}</span
            >
          {/each}
        </div>
      </div>
    </Tabs.Root>
  {/if}
  <!-- Invitations on top of every view until they're answered (vC9O7W9Q). -->
  {#if app.invitations.length && data.loaded}
    <InvitationBanner
      class="px-2 md:ps-[calc(var(--gs,var(--g,0rem))+1rem+var(--sb,0px))] md:pe-[calc(var(--ge,var(--g,0rem))+1rem+var(--sb,0px))]"
    />
  {/if}
  <!-- Share requests (no user discovery): asked in a sheet, then "Joining…" until the list comes. -->
  {#if app.shareRequests.length && data.loaded}
    <ShareRequests
      class="px-2 md:ps-[calc(var(--gs,var(--g,0rem))+1rem+var(--sb,0px))] md:pe-[calc(var(--ge,var(--g,0rem))+1rem+var(--sb,0px))]"
    />
  {/if}
  <!-- Get started atop the Inbox or Today as a board while steps are open; the other views have it in
       their scrolled content (WgBVGppR). -->
  {#if getStarted.shown && (list?.inbox || current === 'today') && nav.board && data.loaded}
    <GetStartedRow
      class="px-2 md:ps-[calc(var(--gs,var(--g,0rem))+1rem+var(--sb,0px))] md:pe-[calc(var(--ge,var(--g,0rem))+1rem+var(--sb,0px))]"
    />
  {/if}
  {#if !data.loaded}
    <!-- Nothing until the local data is read: no empty state flashing before the tasks. -->
  {:else if firstSync}
    <!-- A new device's first sync: what's coming, not a view with part of it (an empty Inbox). -->
    <FirstSync still={!nothingYet} />
  {:else if current === 'updates'}
    <Lazy part={forYouViewPart} keys={VIEW_KEYS}>
      {#snippet children(ForYouView)}
        <ForYouView />
      {/snippet}
    </Lazy>
  {:else if current === 'activity'}
    <Lazy part={activityViewPart} keys={VIEW_KEYS}>
      {#snippet children(ActivityView)}
        <ActivityView />
      {/snippet}
    </Lazy>
  {:else if current === 'drafts'}
    <Lazy part={draftsViewPart} keys={VIEW_KEYS}>
      {#snippet children(DraftsView)}
        <DraftsView />
      {/snippet}
    </Lazy>
  {:else if current === 'completed' || current === 'wontdo'}
    <Lazy part={completedViewPart} keys={VIEW_KEYS}>
      {#snippet children(CompletedView)}
        <CompletedView />
      {/snippet}
    </Lazy>
  {:else if current === 'calendar'}
    <Lazy part={calendarPagePart} keys={VIEW_KEYS}>
      {#snippet children(CalendarPage)}
        <CalendarPage />
      {/snippet}
    </Lazy>
  {:else if current === 'reminders'}
    <Lazy part={remindersPagePart} keys={VIEW_KEYS}>
      {#snippet children(RemindersPage)}
        <RemindersPage />
      {/snippet}
    </Lazy>
  {:else if current === 'habits'}
    <Lazy part={habitsPagePart} keys={VIEW_KEYS}>
      {#snippet children(HabitsPage)}
        <HabitsPage
          habits={data.view.habits}
          archived={data.view.archivedHabits}
          categories={data.view.habitCategories}
          {today}
          phone={shell.phone}
          mode={shell.habitsMode}
          run={(fn) => data.edit(() => fn(data.engine()))}
        />
      {/snippet}
    </Lazy>
  {:else if current === 'archive'}
    <Lazy part={archiveViewPart} keys={VIEW_KEYS}>
      {#snippet children(ArchiveView)}
        <ArchiveView />
      {/snippet}
    </Lazy>
  {:else if current === 'trash'}
    <div
      class="flex-1 overflow-y-auto [scrollbar-gutter:stable] md:[scrollbar-gutter:stable_both-edges] px-2 pb-6 max-sm:pb-[var(--nav-room,7rem)] md:ps-[calc(var(--gs,var(--g,0rem))+1rem)] md:pe-[calc(var(--ge,var(--g,0rem))+1rem)]"
    >
      <Lazy part={trashViewPart} keys={VIEW_KEYS}>
        {#snippet children(TrashView)}
          <TrashView
            view={lists.trash}
            onrestoretask={(t) => data.updateItem(t.id, { deletedAt: null })}
            onrestorelist={(l) => data.updateList(l.id, { deletedAt: null })}
            onpurgetask={(t) => lists.purge(m.toast_task_purged(), [t.id], [])}
            onpurgelist={(l) => lists.purge(m.toast_list_purged(), [], [l.id])}
            onleavelist={lists.leaveTrashed}
            ownsList={lists.ownsList}
            canPurgeTask={lists.canPurgeTask}
          />
        {/snippet}
      </Lazy>
    </div>
  {:else}
    {#if configurable && !list && nav.board}
      <!-- A smart view's board: a column per group (Sk7dTdLv). Above the columns what its list
           layout has above its groups: the day's events (folding, scrolling past a few lines)
           and its words while it's empty. Today's habits are the board's first column (3CA8rO8T),
           above its words while it has no tasks. -->
      {#if current === 'today' || current === 'upcoming'}
        <div
          class="max-h-[30vh] shrink-0 overflow-y-auto px-2 md:ps-[calc(var(--gs,var(--g,0rem))+1rem)] md:pe-[calc(var(--ge,var(--g,0rem))+1rem)]"
        >
          <ScheduleBlock days={current === 'today' ? 1 : 7} />
        </div>
      {/if}
      {#if model.smartGroups.some((g) => g.tasks.length) || drag.dragging}
        <BoardView />
      {:else}
        {#if current === 'today'}<ListHabits class="shrink-0 px-2 pt-2 md:px-4" />{/if}
        <div class="flex-1 overflow-y-auto px-2"><SmartEmpty /></div>
      {/if}
    {:else if configurable && !list}
      <SmartView />
    {:else if list?.kind === 'area' && nav.board}
      <!-- An area's board: a column per list, its sections inside (owXoeCwF); its habits first -->
      <AreaBoardView />
    {:else if list && nav.board}
      <!-- Boards: the list's habits in the first column (3CA8rO8T). -->
      <BoardView />
    {:else if !bySection}
      <ListView />
    {:else}
      <SectionListView />
    {/if}
  {/if}
  <!-- Desktops: the batch bar while tasks are picked (phones: the bottom bar turns into it,
       MobileNav). -->
  {#if sel.picked.size && !shell.phone}
    <div
      data-batch-bar
      in:motionIn={barIn()}
      out:motionOut={barOut()}
      class={[
        '@container pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center px-4 transition-opacity',
        drag.dragging && drag.touch && 'opacity-0',
      ]}
    >
      <SelectionBar />
    </div>
  {/if}
  <!-- (Last: over the rows and their headings, under the header's pill and the card.) -->
  <div
    aria-hidden="true"
    class="row-veil"
    data-on={dimmed || undefined}
    data-testid="row-veil"
  ></div>
</main>
