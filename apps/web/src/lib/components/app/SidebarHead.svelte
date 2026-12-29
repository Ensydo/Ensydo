<script lang="ts">
  import { tick } from 'svelte';
  import * as Sidebar from '#lib/components/ui/sidebar/index.js';
  import { mod, tip } from '#lib/tip.js';
  import { m } from '#lib/i18n.js';
  import Bell from '@lucide/svelte/icons/bell';
  import Search from '@lucide/svelte/icons/search';
  import { askFlag, assistantFlag } from '#lib/dev-flags.svelte.js';
  import { part } from '#lib/lazy.svelte.js';
  import * as SearchWell from '#lib/components/ui/search-well/index.js';
  import { inApp } from '#lib/link.js';
  import { ToolFolded } from '#lib/components/ui/tool-segment/index.js';
  import { toolIcons } from '#lib/tool-segments.js';
  import type { Tool } from '#lib/workspace/navigation.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import NavUser from './NavUser.svelte';
  import ToolSwitcher from './ToolSwitcher.svelte';

  /**
   * Desktop: the sidebar's head, what the tool rail had (graphite lab): the account (picture and
   * name, also without one) and the bell on the first row, then search as a field and Tasks ·
   * Habits · Calendar as a segmented control, the two alike (RDDu4kBq). The Assistant (or Ask),
   * behind its flag, is the bot at the field's end.
   * Folded to the icon strip, search is its icon (one click, pozF2KcF), and the switcher fades for
   * the current tool's icon in its place, raised in a track of its own (FOuGMSLj), which brings the
   * sidebar out with the switcher.
   */
  let {
    folded,
    onout,
  }: {
    /** Folded to the strip, not out over the page */
    folded: boolean;
    /** Bring the sidebar out over the page */
    onout: () => void;
  } = $props();
  const { nav, reminders } = getWorkspace();
  /** The bell counts only missed reminders not seen on any device (ahGdoORs) */
  const missed = $derived(reminders.unseen.length);

  /** The bot at the search field's end: the Assistant, else Ask (both behind their flags) */
  const bot = $derived(assistantFlag.on() ? 'assistant' : askFlag.on() ? 'ask' : null);
  const sidebarBot = part(() => import('#lib/assistant/SidebarBot.svelte'));
  /** The current tool's icon and name, for the strip */
  const Current = $derived(toolIcons[nav.tool]);
  const TOOL_NAMES: Record<Tool, () => string> = {
    tasks: m.tool_lists,
    habits: m.view_habits,
    calendar: m.tool_calendar,
    updates: m.tool_updates,
    history: m.tool_history,
  };
  const currentName = $derived(TOOL_NAMES[nav.tool]());

  let toolsEl = $state<HTMLElement>();
  /** The strip's icon: the sidebar out, and the focus on the switcher, so its other tools are next */
  async function toTools() {
    onout();
    await tick();
    const links = toolsEl?.querySelector('[data-testid=tools]');
    const to =
      links?.querySelector<HTMLElement>('[aria-current]') ??
      links?.querySelector<HTMLElement>('[data-tool-link]');
    to?.focus({ preventScroll: true });
  }
  /** Folded again with the focus still in the switcher (Escape): on the strip's icon, not nowhere */
  $effect(() => {
    if (!folded || !toolsEl?.contains(document.activeElement)) return;
    toolsEl.querySelector<HTMLElement>('[data-testid=tools-strip]')?.focus({ preventScroll: true });
  });
</script>

<div class="flex flex-col gap-[10px] px-[12px] pt-[12px] pb-[4px]" data-testid="sidebar-head">
  <div class="flex h-[36px] items-center gap-0.5">
    <NavUser head />
    <span class="flex-1"></span>
    <!-- Updates' bell, in every tool (Archive is at the foot) -->
    <Sidebar.IconButton
      size="head"
      href={nav.href(nav.toolView('updates'))}
      draggable={false}
      onclick={inApp(() => nav.selectTool('updates'))}
      aria-label={missed ? `${m.tool_updates()} (${missed})` : m.tool_updates()}
      aria-current={nav.tool === 'updates' ? 'page' : undefined}
      {...tip(m.tool_updates(), undefined, 'bottom')}
      data-tool-link
      data-testid="sidebar-updates"
    >
      <Bell class="size-4" />
      {#if missed}
        <span
          class="bg-state text-state-foreground rounded-pill absolute -top-0.5 -right-0.5 min-w-4 px-1 text-center text-tiny leading-4 font-semibold tabular-nums"
          data-testid="sidebar-updates-count">{missed > 99 ? '99+' : missed}</span
        >
      {/if}
    </Sidebar.IconButton>
  </div>
  <!-- Search as a field, as tall and coloured as the switcher under it (redesign.css: the
       track's colour); the bot at its end opens the Assistant (Ctrl/⌘+J) or Ask -->
  <SearchWell.Root data-testid="sidebar-search-field">
    <SearchWell.Field
      {...tip(m.view_search(), [mod, 'K'], folded ? 'right' : 'bottom')}
      aria-label={bot ? m.search_or_ask() : m.view_search()}
      data-testid="sidebar-search"
      onclick={() => (nav.searching = true)}
    >
      <Search />
      <span class="truncate">{bot ? m.search_or_ask() : m.view_search()}</span>
    </SearchWell.Field>
    {#if bot}
      {#await sidebarBot.load() then SidebarBot}<SidebarBot kind={bot} />{/await}
    {/if}
  </SearchWell.Root>
  <!-- The tools: a segmented control, the current one raised; folded to the strip, only the
       current one's icon, under the picture (redesign.css shows it, and keeps it on top for a
       moment as the sidebar comes out: a click aimed at it mustn't reach the switcher's Lists) -->
  <div class="relative" bind:this={toolsEl}>
    <ToolSwitcher />
    <ToolFolded
      class="absolute inset-y-0 start-0"
      tabindex={folded ? 0 : -1}
      aria-label={currentName}
      aria-expanded={folded ? false : undefined}
      {...folded ? tip(currentName, undefined, 'right') : {}}
      data-testid="tools-strip"
      onclick={toTools}
    >
      <Current />
    </ToolFolded>
  </div>
</div>
