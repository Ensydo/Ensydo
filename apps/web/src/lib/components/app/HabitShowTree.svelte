<script lang="ts">
  import { DEFAULT_AREA, SHARED_WITH_YOU } from '@ensydo/kernel';
  import { m } from '#lib/i18n.js';
  import Lock from '@lucide/svelte/icons/lock';
  import Layers from '@lucide/svelte/icons/layers';
  import Users from '@lucide/svelte/icons/users';
  import { isFolded, toggleFold } from '#lib/nav.svelte.js';
  import { sidebarAreas, showsAreas } from '#lib/areas.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import type { HabitKey } from '#lib/workspace/habits.svelte.js';
  import AreaIcon from './AreaIcon.svelte';
  import ListIcon from './ListIcon.svelte';
  import ShowRow from './ShowRow.svelte';
  import ShowStatus from './ShowStatus.svelte';
  import CalendarCheck from '@lucide/svelte/icons/calendar-check';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { cn } from '#lib/utils.js';
  import { ROUTINE_KIND_LOOK } from '#lib/routine-kinds.js';
  import { colorText } from '#lib/colors.js';
  import UserRoundGroup from '@lucide/svelte/icons/user-round-group';
  import UsersRound from '@lucide/svelte/icons/users-round';
  import { SectionIcon } from '#lib/section-icon.js';

  /**
   * Which habits the Habits page shows: Relevant today and a switch per kind first, then the
   * user's categories (none, Shared with me), then the lists: Tasks' tree (Only me, then the areas
   * with their lists, folding as in Tasks) and Shared with people (the lists made for a routine,
   * 2026-12-04), each row a switch (ShowRow); only categories and lists with habits are in it.
   * The sidebar in Habits (HabitsSidebar), Places on phones (`phone`).
   */
  let {
    phone = false,
    status = true,
  }: {
    phone?: boolean;
    /** The "n hidden · Show all" line on top (Places has it at its foot) */
    status?: boolean;
  } = $props();
  const { data, habits: ui } = getWorkspace();
  const withHabits = $derived(new Set(ui.keys));
  const groups = $derived(
    sidebarAreas(data.view.lists.filter((l) => !l.archivedAt))
      .map((g) => ({ ...g, lists: g.lists.filter((x) => withHabits.has(`list:${x.list.id}`)) }))
      .filter((g) => g.lists.length),
  );
  const headings = $derived(showsAreas(groups));
  const keysOf = (g: (typeof groups)[number]) =>
    g.lists.map((x) => `list:${x.list.id}` as HabitKey);
  const showAll = $derived(ui.hiddenCount ? ui.unhideAll : undefined);
  const catLabel = (key: HabitKey) =>
    key === 'cat:'
      ? m.routines_no_category()
      : key === 'cat:shared'
        ? m.routines_shared_with_me()
        : data.view.habitCategories.find((c) => `cat:${c.id}` === key)?.name || m.untitled();
  /** The category rows: none while only "No category" is there (and shown) */
  const catRows = $derived(ui.catKeys.some((k) => k !== 'cat:' || !ui.shown(k)) ? ui.catKeys : []);
  /** Headings over the categories and the lists, once both are there */
  const titled = $derived(catRows.length > 0 && withHabits.size > 0);
</script>

{#snippet title(text: string, testid: string)}
  {#if titled}
    <h3
      class={cn(
        'text-muted-foreground mt-[round(0.75rem,1px)] font-medium',
        phone ? 'px-2.5 py-1 text-sm' : 'px-[round(0.5rem,1px)] py-1 text-xs',
      )}
      data-testid={testid}
    >
      {text}
    </h3>
  {/if}
{/snippet}

<div class="flex flex-col" data-testid="habit-lists">
  {#if status}
    <ShowStatus
      count={ui.hiddenCount}
      onshowall={ui.unhideAll}
      onhideall={ui.hideAll}
      {phone}
      reserve={withHabits.size > 0}
    />
  {/if}
  <!-- Quick filters: only what matters today, and each kind -->
  <label
    class={cn(
      'flex min-w-0 cursor-pointer items-center gap-[round(0.5rem,1px)] rounded-md',
      phone
        ? 'text-row min-h-11 px-2.5 [&>svg]:size-5'
        : 'hover:bg-sidebar-hover/60 min-h-8 px-[round(0.5rem,1px)] text-sm [&>svg]:size-4',
    )}
    data-testid="habits-today-only"
  >
    <CalendarCheck class="text-muted-foreground shrink-0" />
    <span class="min-w-0 flex-1 truncate">{m.routines_today_only()}</span>
    <Switch
      size="sm"
      checked={ui.todayOnly}
      onCheckedChange={(on) => (ui.todayOnly = on)}
      aria-label={m.routines_today_only()}
    />
  </label>
  {#if ui.kinds.length > 1}
    {#each ui.kinds as kind (kind)}
      {@const look = ROUTINE_KIND_LOOK[kind]}
      <ShowRow
        {phone}
        shown={ui.kindShown(kind)}
        label={look.label()}
        ontoggle={() => ui.toggleKind(kind)}
        ononly={() => ui.onlyKind(kind)}
        onshowall={showAll}
        solo={ui.soloed(`kind:${kind}`)}
        onsolo={() => ui.toggleSolo(`kind:${kind}`)}
        testid="habits-kind"
        key="kind:{kind}"
      >
        {#snippet icon()}<look.Icon class={colorText(look.color)} />{/snippet}
      </ShowRow>
    {/each}
  {/if}
  {#if !titled}<div class="h-[round(0.75rem,1px)] shrink-0" aria-hidden="true"></div>{/if}
  {@render title(m.routines_group_categories(), 'habits-categories-title')}
  {#each catRows as key (key)}
    <ShowRow
      {phone}
      shown={ui.shown(key)}
      label={catLabel(key)}
      ontoggle={() => ui.toggle(key)}
      ononly={() => ui.only(key)}
      onshowall={showAll}
      solo={ui.soloed(key)}
      onsolo={() => ui.toggleSolo(key)}
      testid="habit-category"
      {key}
    >
      {#snippet icon()}
        {#if key === 'cat:shared'}<UserRoundGroup
            class="text-muted-foreground"
          />{:else}<SectionIcon class="text-muted-foreground" />{/if}
      {/snippet}
    </ShowRow>
  {/each}
  {@render title(m.routines_group_lists(), 'habits-lists-title')}
  {#if withHabits.has('mine')}
    <ShowRow
      {phone}
      shown={ui.shown('mine')}
      label={m.habit_only_me()}
      ontoggle={() => ui.toggle('mine')}
      ononly={() => ui.only('mine')}
      onshowall={showAll}
      solo={ui.soloed('mine')}
      onsolo={() => ui.toggleSolo('mine')}
      testid="habits-mine"
      key="mine"
    >
      {#snippet icon()}<Lock class="text-muted-foreground" />{/snippet}
    </ShowRow>
  {/if}
  {#each groups as g (g.key)}
    {@const name =
      g.area?.name ||
      (g.key === SHARED_WITH_YOU
        ? m.area_shared_with_you()
        : g.key === DEFAULT_AREA
          ? m.area_default()
          : m.untitled())}
    {@const keys = keysOf(g)}
    {@const anyShown = keys.some(ui.shown)}
    {@const folded = headings && isFolded(g.key)}
    {#if headings}
      <ShowRow
        {phone}
        class="mt-[round(0.75rem,1px)]"
        heading
        shown={anyShown}
        label={name}
        ontoggle={() => ui.setMany(keys.map((k) => [k, !anyShown]))}
        onshowall={showAll}
        solo={keys.every(ui.soloed)}
        onsolo={() => ui.soloMany(keys, !keys.every(ui.soloed))}
        {folded}
        onfold={() => toggleFold(g.key)}
        testid="habit-area"
        key="area:{g.key}"
      >
        {#snippet icon()}
          {#if g.area && !g.legacy}<AreaIcon area={g.area} />{:else if g.area}<ListIcon
              list={g.area}
            />{:else if g.key === SHARED_WITH_YOU}<Users
              class="text-muted-foreground"
            />{:else}<Layers class="text-muted-foreground" />{/if}
        {/snippet}
      </ShowRow>
    {/if}
    {#if !folded}
      {#each g.lists as x (x.list.id)}
        {@const key = `list:${x.list.id}` as HabitKey}
        <ShowRow
          {phone}
          shown={ui.shown(key)}
          label={x.name || m.untitled()}
          depth={headings ? 1 : 0}
          ontoggle={() => ui.toggle(key)}
          ononly={() => ui.only(key)}
          onshowall={showAll}
          solo={ui.soloed(key)}
          onsolo={() => ui.toggleSolo(key)}
          testid="habit-list"
          {key}
        >
          {#snippet icon()}<ListIcon list={x.list} />{/snippet}
        </ShowRow>
      {/each}
    {/if}
  {/each}
  {#if withHabits.has('people')}
    <ShowRow
      {phone}
      shown={ui.shown('people')}
      label={m.routines_shared_with_people()}
      ontoggle={() => ui.toggle('people')}
      ononly={() => ui.only('people')}
      onshowall={showAll}
      solo={ui.soloed('people')}
      onsolo={() => ui.toggleSolo('people')}
      testid="habits-people"
      key="people"
    >
      {#snippet icon()}<UsersRound class="text-muted-foreground" />{/snippet}
    </ShowRow>
  {/if}
</div>
