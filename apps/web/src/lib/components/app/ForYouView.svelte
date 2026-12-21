<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { markLooked, markSeen } from '@ensydo/kernel';
  import type { HistoryEvent } from '@ensydo/kernel';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { app } from '#lib/app.svelte.js';
  import { BACKGROUND_NEWS_DAYS, noteOwnMarks } from '#lib/activity.js';
  import { allEvents, tasksToRead, withoutAreasMade } from '#lib/history.js';
  import { m } from '#lib/i18n.js';
  import { scrollFade } from '#lib/scroll-fade.js';
  import { isNative } from '#lib/native/platform.js';
  import {
    Look,
    eventSeen,
    lookedMarks,
    seenSnapshot,
    type SeenSnapshot,
  } from '#lib/updates-seen.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ActivityCards from './ActivityCards.svelte';
  import EmptyState from './EmptyState.svelte';
  import MissedReminders from './MissedReminders.svelte';

  /**
   * Updates › For you (9Q4KQsu6; one feed since vdCQhbAj): what
   * others did in shared lists over the last week as cards, one per task and day, newest first,
   * and the missed reminders that still wait above them, each saying when it reminded and why
   * it's still there. The order never changes with
   * what's been seen: new lines carry a dot and a line marks where the seen cards start, so
   * nothing jumps between visits. What's seen is taken when For you opens (and when the app comes
   * back to the front), so lines don't change while they're read. What's new counts as seen a few
   * seconds after it's in view, or when it's left (PBzt9wJM): its news moves the looked marks,
   * and the seen marks with them, so cards and notifications elsewhere go at the same moment.
   * Reminders dealt with leave (they're in the Reminders tab). The whole feed is History.
   */
  const ws = getWorkspace();
  const { data, nav, reminders } = ws;
  const view = $derived(data.view);
  // Tasks done before the cold cutoff aren't in the view: read the ones named here (ZnGKmo13).
  const asked = new Set<string>();
  $effect(() => {
    const ids = tasksToRead(fromOthers, (id) => view.tasks.has(id), asked);
    if (ids.length) void data.include(ids);
  });

  const DAY = 86_400_000;
  const me = $derived(app.me?.id ?? '');
  const shared = $derived(Object.keys(app.members).filter((id) => app.members[id]?.length));

  const take = () => ({ events: seenSnapshot(data.records, data.view.looked) });
  let snap = $state.raw<{ events: SeenSnapshot }>(take());
  const look = new Look(() => void lookNow());
  // Nothing counts as seen until the history and old tasks' comments read after the first screen
  // are in (data.complete, ZnGKmo13): the marks cover every event of a list, shown or not. Then
  // what's seen is taken again, with them.
  let mounted = $state(false);
  const shown = () => document.visibilityState === 'visible';
  onMount(() => {
    const back = () => {
      if (shown()) {
        snap = take();
        if (data.complete) look.show();
      } else look.hide();
    };
    mounted = true;
    if (shown() && data.complete) look.show();
    document.addEventListener('visibilitychange', back);
    window.addEventListener('pagehide', look.hide);
    return () => {
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('pagehide', look.hide);
      look.hide();
    };
  });
  let wasComplete = data.complete;
  $effect(() => {
    if (!mounted || !data.complete || wasComplete) return;
    wasComplete = true;
    untrack(() => {
      snap = take();
      if (shown()) look.show();
    });
  });

  /** What New shows of others' news is seen now, on every device (looked and seen marks). */
  async function lookNow() {
    const engine = data.reader();
    const user = app.me?.id;
    // (What shows now: read before anything waits, it may be on its way out.)
    const news = freshNews;
    const byId = snap.events.byId;
    if (!engine || !user || !news.length) return;
    const marks = lookedMarks(news, byId, await engine.cursors());
    // As lib/seen.ts: the phone's own marks don't take its other notices away.
    if (isNative) noteOwnMarks(user, marks);
    await data.edit(async () => {
      await markLooked(data.engine(), marks);
      await markSeen(data.engine(), marks);
    });
  }

  const isFresh = (e: HistoryEvent) => !eventSeen(e, snap.events);

  /** Others' events of the last week, newest first */
  const fromOthers = $derived.by(() => {
    if (!me || !shared.length) return [];
    const since = reminders.now - BACKGROUND_NEWS_DAYS * DAY;
    const out: HistoryEvent[] = [];
    // (Newest first: only up to the first one older than that.)
    const areas = new Set(data.view.lists.filter((l) => l.kind === 'area').map((l) => l.id));
    for (const e of withoutAreasMade(allEvents(data, me, shared), (id) => areas.has(id))) {
      if (e.at < since) break;
      if (e.by && e.by !== me) out.push(e);
    }
    return out;
  });
  const freshNews = $derived(fromOthers.filter(isFresh));

  function openList(listId: string) {
    nav.show(view.trashedLists.some((l) => l.id === listId) ? 'trash' : listId);
  }
</script>

<div
  class="flex-1 overflow-y-auto [scrollbar-gutter:stable] md:[scrollbar-gutter:stable_both-edges] px-2 pb-6 max-sm:pb-[var(--nav-room,7rem)] md:ps-[calc(var(--gs,var(--g,0rem))+1rem)] md:pe-[calc(var(--ge,var(--g,0rem))+1rem)]"
  {@attach scrollFade}
  data-testid="for-you-view"
>
  <div class="flex flex-col gap-6 pt-1 max-sm:px-2">
    <!-- One line on what's new, then what waits for the user, then the feed: its order never
         changes with what's been seen (vdCQhbAj); new lines carry a dot, a line marks the rest. -->
    {#if freshNews.length}
      <p class="text-sm" data-testid="for-you-summary">
        {m.updates_summary({ count: freshNews.length })}
      </p>
    {:else if fromOthers.length && data.complete}
      <p class="text-muted-foreground text-sm" data-testid="for-you-nothing-new">
        {m.updates_nothing_new()}
      </p>
    {/if}
    {#if reminders.missed.length}
      <MissedReminders rows={reminders.missed} heading={m.updates_missed_reminders()} explain />
    {/if}
    {#if fromOthers.length}
      <div class="flex flex-col" data-testid="for-you-others">
        <ActivityCards
          events={fromOthers}
          {view}
          fresh={isFresh}
          seenLine
          step={40}
          onopenlist={openList}
        />
      </div>
      <Button
        variant="ghost"
        size="sm"
        class="text-muted-foreground -ms-2 -mt-4 self-start"
        data-testid="for-you-all-activity"
        onclick={() => nav.show('activity')}
      >
        {m.updates_all_activity()}<ChevronRight />
      </Button>
    {/if}
    <!-- (Not before the history read after the first screen is in: data.complete) -->
    {#if !fromOthers.length && !reminders.missed.length && data.complete}
      <EmptyState text={m.updates_empty()} />
    {/if}
  </div>
</div>
