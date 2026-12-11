<script lang="ts">
  import { mod, tip } from '#lib/tip.js';
  import { m } from '#lib/i18n.js';
  import Bell from '@lucide/svelte/icons/bell';
  import Search from '@lucide/svelte/icons/search';
  import AskIcon from '@lucide/svelte/icons/message-circle-question-mark';
  import { openAsk } from '#lib/ai/ask-ui.svelte.js';
  import { askFlag } from '#lib/dev-flags.svelte.js';
  import { inApp } from '#lib/link.js';
  import { toolIcons, toolSegment, toolTrack } from '#lib/tool-segments.js';
  import { cn } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import NavUser from './NavUser.svelte';
  import ToolSwitcher from './ToolSwitcher.svelte';

  /**
   * Desktop: the sidebar's head, what the tool rail had (graphite lab): the account
   * (picture and name, also without one) and Search on the first row, then Tasks · Habits · Calendar as a segmented control.
   * Folded to the icon strip, the switcher fades and the current tool's icon shows in its place,
   * raised in a track of its own (FOuGMSLj: the strip had a gap there).
   */
  const { nav, reminders } = getWorkspace();
  /** The bell counts only missed reminders not seen on any device (ahGdoORs) */
  const missed = $derived(reminders.unseen.length);

  const icon =
    'text-muted-foreground hover:bg-sidebar-hover hover:text-sidebar-accent-foreground focus-ring aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground relative flex size-7 shrink-0 items-center justify-center rounded-lg';

  /** The current tool's icon, for the strip */
  const Current = $derived(toolIcons[nav.tool]);
</script>

<div class="flex flex-col gap-[10px] px-[12px] pt-[12px] pb-[4px]" data-testid="sidebar-head">
  <div class="flex h-[36px] items-center gap-0.5">
    <NavUser head />
    <span class="flex-1"></span>
    <!-- (brA9mCfX) Search, then Updates' bell -->
    <button
      type="button"
      class={icon}
      aria-label={m.view_search()}
      {...tip(m.view_search(), [mod, 'K'], 'bottom')}
      data-testid="sidebar-search"
      onclick={() => (nav.searching = true)}
    >
      <Search class="size-4" />
    </button>
    {#if askFlag.on()}
      <!-- Ask (cNWkU9Bm), behind Ask's flag -->
      <button
        type="button"
        class={icon}
        aria-label={m.ask_title()}
        {...tip(m.ask_title(), undefined, 'bottom')}
        data-testid="sidebar-ask"
        onclick={() => openAsk()}
      >
        <AskIcon class="size-4" />
      </button>
    {/if}
    <!-- Updates beside Search, in every tool (was at the foot with History) -->
    <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved by nav.href -->
    <a
      class={icon}
      {...{
        href: nav.href(nav.toolView('updates')),
        draggable: false,
        onclick: inApp(() => nav.selectTool('updates')),
      }}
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
    </a>
  </div>
  <!-- The tools: a segmented control, the current one raised; folded to the strip, only the
       current one's icon, under the picture (redesign.css shows it, the strip's hover brings the
       sidebar out, so it's no button) -->
  <div class="relative">
    <ToolSwitcher />
    <span
      class={cn(
        toolTrack,
        'pointer-events-none absolute inset-y-0 start-0 my-auto size-[36px] opacity-0',
      )}
      aria-hidden="true"
      data-tool-track
      data-testid="tools-strip"
    >
      <span class={cn(toolSegment(true), 'size-full')} aria-current="page">
        <Current class="text-primary-text size-3.5" />
      </span>
    </span>
  </div>
</div>
