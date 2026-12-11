<script lang="ts">
  import EmptyState from './EmptyState.svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import Activity from '@lucide/svelte/icons/activity';
  import ListsIcon from '@lucide/svelte/icons/list';
  import Search from '@lucide/svelte/icons/search';
  import UserRound from '@lucide/svelte/icons/user-round';
  import X from '@lucide/svelte/icons/x';
  import { app } from '#lib/app.svelte.js';
  import {
    allEvents,
    FILTER_KINDS,
    filterKind,
    kindLabel,
    tasksToRead,
    withoutAreasMade,
    type FilterKind,
  } from '#lib/history.js';
  import { m } from '#lib/i18n.js';
  import { plainTitle } from '#lib/links.js';
  import { unnamed } from '#lib/people.js';
  import { areaName, areaRows, usedAreaGroups } from '#lib/area-rows.js';
  import { ownsList } from '#lib/areas.svelte.js';
  import AreaIcon from './AreaIcon.svelte';
  import { scrollFade } from '#lib/scroll-fade.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import FilterChipMenu from './FilterChipMenu.svelte';
  import ActivityCards from './ActivityCards.svelte';
  import ListIcon from './ListIcon.svelte';
  import MemberAvatar from './MemberAvatar.svelte';

  /**
   * What happened in this user's lists, by them and the people they share with (activity
   * history, core's history.ts), newest first, as cards per task and day (ActivityCards,
   * vdCQhbAj); filtered by person, list, kind and task title.
   */
  const { data, nav, shell } = getWorkspace();

  const me = $derived(app.me?.id ?? '');
  const shared = $derived(Object.keys(app.members).filter((id) => app.members[id]?.length));
  const areaIds = $derived(
    new Set(
      [...data.view.lists, ...data.view.archivedLists, ...data.view.trashedLists]
        .filter((l) => l.kind === 'area')
        .map((l) => l.id),
    ),
  );
  const events = $derived(
    me ? withoutAreasMade(allEvents(data, me, shared), (id) => areaIds.has(id)) : [],
  );

  const people = new SvelteSet<string>();
  const lists = new SvelteSet<string>();
  const kinds = new SvelteSet<FilterKind>();
  let query = $state('');

  const view = $derived(data.view);
  // Tasks done before the cold cutoff aren't in the view: read the ones named here (ZnGKmo13).
  const asked = new Set<string>();
  $effect(() => {
    const ids = tasksToRead(events, (id) => view.tasks.has(id), asked);
    if (ids.length) void data.include(ids);
  });
  const allLists = $derived([...view.lists, ...view.archivedLists, ...view.trashedLists]);
  /** The people and lists that appear, to filter by (only when there's more than one) */
  const peopleIn = $derived.by(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built fresh, never mutated after
    const ids = new Set<string>();
    for (const e of events) if (e.by) ids.add(e.by);
    return [...ids].sort((a, b) => Number(b === me) - Number(a === me));
  });
  /**
   * The lists that appear in their areas, as the sidebar has them (archived and trashed ones where
   * they'd be back): the Inbox, then each area (`area:<key>`: picks all its lists) with its lists.
   */
  const groups = $derived(
    usedAreaGroups(
      allLists,
      new Set(events.map((e) => e.list)),
      ownsList,
      (id) => (app.spaces.find((s) => s.id === id)?.members ?? 1) > 1,
    ),
  );
  const listsIn = $derived([
    ...allLists
      .filter((l) => l.inbox && events.some((e) => e.list === l.id))
      .map((l) => ({ id: l.id, label: m.list_inbox(), depth: 0 })),
    ...areaRows(groups).map((r) =>
      r.kind === 'area'
        ? { id: `area:${r.key}`, label: areaName(r.group), depth: 0 }
        : { id: r.list.id, label: r.name || m.untitled(), depth: r.depth },
    ),
  ]);
  /** Each list's area (its group's key), and each area's own */
  const areaOf = $derived(
    new Map(
      groups.flatMap((g) => [
        ...(g.area ? [[g.area.id, g.key] as const] : []),
        ...g.lists.map((x) => [x.list.id, g.key] as const),
      ]),
    ),
  );
  /** The chosen lists, and everything in the chosen areas */
  const inChosen = (listId: string) =>
    lists.has(listId) || (areaOf.has(listId) && lists.has(`area:${areaOf.get(listId)}`));
  /** Someone not in any list fetched (no email): "Former member" if gone from where they acted. */
  const personName = (id: string) =>
    id === me
      ? m.comment_you()
      : app.nameOf(id, emailOf(id)) || unnamed(app, events.find((e) => e.by === id)?.list, id);
  const emailOf = (id: string) =>
    id === me
      ? (app.me?.email ?? null)
      : (Object.values(app.members)
          .flat()
          .find((u) => u.id === id)?.email ?? null);

  const filtered = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return events.filter((e) => {
      if (people.size && !(e.by && people.has(e.by))) return false;
      if (lists.size && !inChosen(e.list)) return false;
      if (kinds.size && !kinds.has(filterKind(e.kind))) return false;
      if (q) {
        const task = e.on ? undefined : view.tasks.get(e.item);
        const list = e.on ? allLists.find((l) => l.id === e.item) : undefined;
        const title = task ? plainTitle(task.title) : (list?.name ?? e.title ?? '');
        if (!title.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  });
  const filtering = $derived(!!(people.size || lists.size || kinds.size || query.trim()));

  function clear() {
    people.clear();
    lists.clear();
    kinds.clear();
    query = '';
  }
  function openList(listId: string) {
    nav.show(view.trashedLists.some((l) => l.id === listId) ? 'trash' : listId);
  }
</script>

<div
  class="flex-1 overflow-y-auto [scrollbar-gutter:stable] md:[scrollbar-gutter:stable_both-edges] px-2 pb-6 max-sm:pb-[var(--nav-room,7rem)] md:ps-[calc(var(--gs,var(--g,0rem))+1rem)] md:pe-[calc(var(--ge,var(--g,0rem))+1rem)]"
  {@attach scrollFade}
  data-testid="activity-view"
>
  <!-- pt-1: room for the search field's focus ring at the top of the scroller. -->
  <div class="flex max-w-2xl flex-col gap-4 pt-1">
    {#if events.length}
      <div class="flex flex-col gap-2" data-testid="history-filters">
        <label
          class="border-input bg-background focus-within:ring-ring/50 flex h-9 items-center gap-2 rounded-md border px-2.5 focus-within:ring-2"
        >
          <Search class="text-muted-foreground size-4 shrink-0" />
          <input
            id="history-search"
            class="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-sm outline-none"
            placeholder={m.history_search()}
            bind:value={query}
            data-testid="history-search"
          />
          {#if filtering}
            <button
              type="button"
              class="text-muted-foreground hover:text-foreground flex items-center gap-1 text-xs whitespace-nowrap"
              onclick={clear}
              data-testid="history-clear"
            >
              <X class="size-3.5" />{m.history_clear()}
            </button>
          {/if}
        </label>
        <!-- One chip per filter, each opening its choices (a sheet on phones). A scroller clips
             on both axes: room above and below for a chip's ring (taken back outside). -->
        <div
          class="flex gap-1.5 max-sm:-mx-2 max-sm:-my-1 max-sm:overflow-x-auto max-sm:px-2 max-sm:py-1 [scrollbar-width:none]"
          role="group"
        >
          {#if peopleIn.length > 1}
            <FilterChipMenu
              label={m.history_people()}
              icon={UserRound}
              options={peopleIn.map((id) => ({ id, label: personName(id) }))}
              chosen={people}
              phone={shell.phone}
              testid="history-people"
            >
              {#snippet optionIcon(id)}
                <!-- eslint-disable ensydo-style/tokens -->
                <MemberAvatar
                  userId={id}
                  email={emailOf(id)}
                  class="size-4"
                  fallbackClass="text-[8px]"
                />
                <!-- eslint-enable ensydo-style/tokens -->
              {/snippet}
            </FilterChipMenu>
          {/if}
          {#if listsIn.length > 1}
            <FilterChipMenu
              label={m.history_lists()}
              icon={ListsIcon}
              options={listsIn}
              chosen={lists}
              phone={shell.phone}
              testid="history-lists"
            >
              {#snippet optionIcon(id)}
                {@const l = allLists.find((x) => x.id === id || `area:${x.id}` === id)}
                {#if l?.kind === 'area'}<AreaIcon area={l} />{:else if l}<ListIcon
                    list={l}
                    class="size-3.5"
                  />{/if}
              {/snippet}
            </FilterChipMenu>
          {/if}
          <FilterChipMenu
            label={m.history_kinds()}
            icon={Activity}
            options={FILTER_KINDS.map((k) => ({ id: k, label: kindLabel(k) }))}
            chosen={kinds}
            phone={shell.phone}
            testid="history-kinds"
          />
        </div>
      </div>
    {/if}
    {#if filtered.length}
      {#key filtering ? 'f' : ''}
        <ActivityCards events={filtered} {view} onopenlist={openList} />
      {/key}
    {:else if events.length}
      <EmptyState text={m.history_empty_filtered()} />
    {:else if data.complete}
      <!-- (Not before the history read after the first screen is in, ZnGKmo13) -->
      <EmptyState text={m.history_empty()} />
    {/if}
  </div>
</div>
