<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Eye from '@lucide/svelte/icons/eye';
  import EyeOff from '@lucide/svelte/icons/eye-off';
  import Hourglass from '@lucide/svelte/icons/hourglass';
  import Plus from '@lucide/svelte/icons/plus';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import { PersistedState } from 'runed';
  import { app } from '#lib/app.svelte.js';
  import { ui } from '#lib/ui.svelte.js';
  import type { Snippet } from 'svelte';
  import type { Calendar, Habit, List } from '#lib/tasks.js';
  import { timeAgo } from '#lib/devices.js';
  import { loadable } from '#lib/workspace/calendars.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import CalendarConsent from './CalendarConsent.svelte';
  import ListIcon from './ListIcon.svelte';
  import type { CalendarLayers, LayerGroup, LayerKey } from '#lib/calendar-layers.svelte.js';
  import { groupOf } from '#lib/calendar-layers.svelte.js';
  import { colorBg } from '#lib/colors.js';
  import { habitIcon } from '#lib/habits.js';
  import { isFolded as listFolded, toggleFold } from '#lib/nav.svelte.js';
  import { areaName, areaRows } from '#lib/area-rows.js';
  import type { AreaGroup } from '@ensydo/kernel';
  import * as ContextMenu from '#lib/components/ui/context-menu/index.js';
  import ShowRow from './ShowRow.svelte';
  import ShowStatus from './ShowStatus.svelte';
  import AreaIcon from './AreaIcon.svelte';
  import { m } from '#lib/i18n.js';
  import { tip } from '#lib/tip.js';
  import { cn } from '#lib/utils.js';

  /**
   * What the calendar shows (JzEIUm07): the sidebar's own tree, one mark per
   * row, and the row itself is the switch. Shown, a row looks as it does in Tasks; hidden, its mark
   * goes grey, its name quiet and a crossed-out eye stays at its end. The Inbox and Deadlines on
   * top (the rows that aren't in an area), then the areas as in Tasks (their eye: all their lists),
   * then Habits (their emoji) and Calendars (their colour), each with an eye for the group.
   * "Only this": Alt-click, or the row's menu (right-click; a long press on touch). When anything
   * is hidden, one line says how many, with Show all. In the calendar's column on desktop
   * (`sidebar`: its groups fold, as the lists' do), in a popover while that's folded away (L), in a
   * sheet on phones.
   */
  let {
    layers,
    phone = false,
    sidebar = false,
    onleave,
  }: {
    layers: CalendarLayers;
    phone?: boolean;
    sidebar?: boolean;
    /** Settings is opening from the Calendars heading's +: the popover or sheet it's in closes */
    onleave?: () => void;
  } = $props();

  /** Settings › Calendars, to add a calendar or change one (not in local mode: no calendars) */
  function calendarSettings() {
    onleave?.();
    ui.settingsSection = 'calendars';
    ui.settings = true;
  }

  /** The calendars' fetching (T4DvURTL): Refresh fetches all shown ones now */
  const feeds = getWorkspace().calendars;
  const anyLoaded = $derived(layers.calendars.some((c) => !c.hidden && loadable(c)));
  const updated = $derived(
    feeds.refreshing
      ? m.calendars_loading()
      : feeds.updatedAt
        ? m.calendars_updated({ when: timeAgo(new Date(feeds.updatedAt).toISOString()) })
        : null,
  );

  /** The column's groups folded away (this device) */
  const folded = new PersistedState<string[]>('ensydo:calendar-folded', []);
  const isFolded = (g: string) => sidebar && folded.current.includes(g);
  const fold = (g: string) =>
    (folded.current = isFolded(g) ? folded.current.filter((x) => x !== g) : [...folded.current, g]);

  type Mark =
    | { kind: 'list'; list: List }
    | { kind: 'deadlines' }
    | { kind: 'habit'; habit: Habit }
    | { kind: 'calendar'; color: string | null };
  type Row = { key: LayerKey; name: string; mark: Mark; calendar?: Calendar };

  const listRow = (l: List, name = l.name): Row => ({
    key: `list:${l.id}`,
    name: l.inbox ? m.list_inbox() : name || m.untitled(),
    mark: { kind: 'list', list: l },
  });
  const inbox = $derived(layers.lists.filter((l) => l.inbox).map((l) => listRow(l)));
  const deadlines: Row = $derived({
    key: 'deadlines',
    name: m.calendar_deadlines(),
    mark: { kind: 'deadlines' },
  });
  /** The lists as the sidebar has them: each area's heading, then its lists, not a step in (as in
   *  Tasks' sidebar) */
  const tree = $derived(areaRows(layers.areas, listFolded));
  const habits = $derived(
    layers.habits.map((h): Row => ({
      key: `habit:${h.id}`,
      name: h.name || m.untitled(),
      mark: { kind: 'habit', habit: h as Habit },
    })),
  );
  const calendars = $derived(
    layers.calendars.map((c): Row => ({
      key: `calendar:${c.id}`,
      name: c.name,
      mark: { kind: 'calendar', color: c.color },
      calendar: c,
    })),
  );
  const groupTitle = (g: LayerGroup) =>
    g === 'lists'
      ? m.calendar_lists()
      : g === 'habits'
        ? m.calendar_habits()
        : m.calendar_calendars();

  /** An area's lists, by their keys */
  const areaKeys = (g: AreaGroup<List>) => g.lists.map((x) => `list:${x.list.id}` as const);
  const areaHidden = (g: AreaGroup<List>) =>
    g.lists.length > 0 && areaKeys(g).every((k) => !layers.shown(k));

  /** A row's hover: the sidebar's own in the column, the menu's in the popover */
  const rowHover = $derived(phone ? 'active:bg-accent' : sidebar ? undefined : 'hover:bg-accent');
  const markSize = $derived(phone ? 'size-5' : 'size-[round(up,1rem,2px)]');
  const eyeCls = $derived(cn('shrink-0', phone ? 'size-4.5' : 'size-3.5'));
  const headCls = $derived(
    cn(
      'text-muted-foreground flex items-center gap-1 rounded-md font-medium',
      phone ? 'min-h-9 px-2 text-xs' : 'h-8 px-2 text-xs',
    ),
  );
</script>

<!-- A thing's mark: a list's icon, the flag, a habit's emoji, a calendar's colour -->
{#snippet mark(k: Mark)}
  <span class={cn('flex shrink-0 items-center justify-center', markSize)}>
    {#if k.kind === 'list'}
      <ListIcon
        list={k.list}
        class={cn(
          markSize,
          k.list.inbox && !k.list.color && (phone ? 'text-inbox' : 'text-muted-foreground'),
        )}
      />
    {:else if k.kind === 'deadlines'}
      <Hourglass class={cn(markSize, 'text-destructive')} />
    {:else if k.kind === 'habit'}
      <ListIcon list={habitIcon(k.habit)} class={markSize} />
    {:else}
      <span class={cn('size-2.5 rounded-xs', colorBg(k.color) || colorBg('blue'))}></span>
    {/if}
  </span>
{/snippet}

<!-- A row: the switch (ShowRow, shared with Habits). Alt-click shows it alone; its menu has the
     same and the group's all/none. -->
{#snippet layerRow(r: Row, depth = 0)}
  {@const g = groupOf(r.key)}
  <ShowRow
    shown={layers.shown(r.key)}
    label={r.name}
    {depth}
    {phone}
    class={rowHover}
    testid="calendar-layer"
    key={r.key}
    ontoggle={() => layers.toggle(r.key)}
    ononly={() => layers.only(r.key)}
  >
    {#snippet icon()}{@render mark(r.mark)}{/snippet}
    {#snippet menu()}
      <ContextMenu.Item onSelect={() => layers.all(g, true)}
        >{m.calendar_show_all_in({ group: groupTitle(g) })}</ContextMenu.Item
      >
      <ContextMenu.Item onSelect={() => layers.all(g, false)}
        >{m.calendar_hide_all_in({ group: groupTitle(g) })}</ContextMenu.Item
      >
    {/snippet}
  </ShowRow>
{/snippet}

<!-- An eye that hides or shows several at once (an area's lists, a group) -->
{#snippet eyeFor(hidden: boolean, label: string, onclick: () => void, testid: string)}
  <button
    type="button"
    class={cn(
      'text-muted-foreground hover:text-foreground flex shrink-0 items-center justify-center rounded-md',
      phone ? 'size-9' : 'size-6',
      !phone && (sidebar ? 'hover:bg-sidebar-hover' : 'hover:bg-accent'),
      // Shown: on hover with a mouse (always on touch); hidden: always, crossed out.
      !hidden &&
        !phone &&
        'pointer-fine:invisible pointer-fine:group-hover/head:visible pointer-fine:group-focus-within/head:visible',
    )}
    aria-label={label}
    {...tip(label)}
    data-testid={testid}
    {onclick}
  >
    {#if hidden}<EyeOff class={eyeCls} />{:else}<Eye class={eyeCls} />{/if}
  </button>
{/snippet}

<!-- A button in a group's heading (Calendars: add, refresh) -->
{#snippet headButton(
  label: string,
  testid: string,
  onclick: () => void,
  icon: Snippet,
  busy = false,
)}
  <button
    type="button"
    class={cn(
      'hover:text-foreground focus-ring flex shrink-0 items-center justify-center rounded-md aria-disabled:opacity-50',
      phone ? 'size-9' : 'size-6',
      !phone && (sidebar ? 'hover:bg-sidebar-hover' : 'hover:bg-accent'),
    )}
    aria-label={label}
    aria-disabled={busy || undefined}
    {...tip(label)}
    data-testid={testid}
    {onclick}
  >
    {@render icon()}
  </button>
{/snippet}
{#snippet plusIcon()}<Plus class={eyeCls} />{/snippet}
{#snippet refreshIcon()}<RefreshCw
    class={cn(eyeCls, feeds.refreshing && 'animate-spin')}
  />{/snippet}

{#snippet groupHead(id: LayerGroup, title: string)}
  {@const shut = isFolded(id)}
  {@const hidden = layers.allHidden(id)}
  <div class={cn('group/head', headCls)}>
    {#if sidebar}
      <button
        type="button"
        class="hover:text-foreground flex min-w-0 flex-1 items-center gap-1 self-stretch text-left"
        aria-expanded={!shut}
        data-testid="calendar-layers-group"
        onclick={() => fold(id)}
      >
        {title}
        <ChevronRight class={cn('motion-chevron size-3.5 opacity-60', !shut && 'rotate-90')} />
      </button>
    {:else}
      <span class="min-w-0 flex-1 truncate">{title}</span>
    {/if}
    {#if id === 'calendars' && !app.local}
      <!-- Adding and setting up calendars (links, colours, names): Settings › Calendars. -->
      {@render headButton(
        m.calendar_manage(),
        'calendar-settings-link',
        calendarSettings,
        plusIcon,
      )}
      {#if anyLoaded}
        <!-- Fetches every shown calendar now, whatever their time (T4DvURTL); stays focusable
             while it works -->
        {@render headButton(
          m.calendars_refresh_all(),
          'calendar-refresh-all',
          () => void (feeds.refreshing || feeds.reloadAll()),
          refreshIcon,
          feeds.refreshing,
        )}
      {/if}
    {/if}
    {#if layers.keys(id).length}
      {@render eyeFor(
        hidden,
        hidden
          ? m.calendar_show_all_in({ group: title })
          : m.calendar_hide_all_in({ group: title }),
        () => layers.all(id, hidden),
        'calendar-group-eye',
      )}
    {/if}
  </div>
{/snippet}

<div class="flex flex-col" data-testid="calendar-layers">
  <!-- Nothing stays hidden unnoticed -->
  <!-- How many are hidden, Show all, and Hide all (as Routines has them) -->
  <ShowStatus
    count={layers.hiddenCount}
    onshowall={() => layers.showEverything()}
    onhideall={() => layers.hideEverything()}
    {phone}
  />

  <!-- The Inbox and Deadlines: what isn't in an area -->
  {#each inbox as r (r.key)}{@render layerRow(r)}{/each}
  {@render layerRow(deadlines)}

  {#if tree.length}
    <div class="h-[round(0.75rem,1px)]" aria-hidden="true"></div>
  {/if}
  {#each tree as r, i (r.kind === 'area' ? `area:${r.key}` : `list:${r.list.id}`)}
    {#if r.kind === 'area'}
      {@const name = areaName(r.group)}
      <!-- An area's heading, as in Tasks: the switch for all its lists; its chevron folds them
           away (the sidebar's own fold). -->
      <ShowRow
        heading
        shown={!areaHidden(r.group)}
        label={name}
        {phone}
        class={cn(rowHover, i > 0 && 'mt-[round(0.75rem,1px)]')}
        testid="calendar-area"
        key={r.key}
        folded={listFolded(r.key)}
        onfold={() => toggleFold(r.key)}
        ontoggle={() => {
          const hidden = areaHidden(r.group);
          layers.setMany(areaKeys(r.group).map((k) => [k, hidden]));
        }}
      >
        {#snippet icon()}
          {#if r.group.area && !r.group.legacy}<AreaIcon
              area={r.group.area}
            />{:else if r.group.area}<ListIcon list={r.group.area} class={markSize} />{/if}
        {/snippet}
      </ShowRow>
    {:else}
      {@render layerRow(listRow(r.list, r.name))}
    {/if}
  {/each}

  {#if habits.length}
    <div class="h-[round(0.75rem,1px)]" aria-hidden="true"></div>
    {@render groupHead('habits', m.calendar_habits())}
    {#if !isFolded('habits')}{#each habits as r (r.key)}{@render layerRow(r)}{/each}{/if}
  {/if}

  {#if calendars.length || !app.local}
    <div class="h-[round(0.75rem,1px)]" aria-hidden="true"></div>
    {@render groupHead('calendars', m.calendar_calendars())}
    {#if !isFolded('calendars')}
      {#each calendars as r (r.key)}
        {@render layerRow(r)}
        {#if r.calendar && !loadable(r.calendar)}
          <CalendarConsent calendar={r.calendar} class={phone ? 'px-2 pb-3' : 'px-2 pb-2'} />
        {/if}
      {/each}
      {#if anyLoaded && updated}
        <p
          class={cn('text-muted-foreground text-meta px-2', phone ? 'pt-1' : 'pt-0.5')}
          aria-live="polite"
          data-testid="calendar-updated"
        >
          {updated}
        </p>
        {#if !feeds.refreshing && feeds.failed.length}
          <p class="text-destructive text-meta px-2" data-testid="calendar-update-failed">
            {m.calendars_failed({ names: feeds.failed.map((c) => c.name).join(', ') })}
          </p>
        {/if}
      {/if}
    {/if}
  {/if}
</div>
