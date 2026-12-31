<script lang="ts">
  import { mod, tip } from '#lib/tip.js';
  import { m } from '#lib/i18n.js';
  import { actionLabel } from '#lib/telemetry-span.js';
  import Pin from '@lucide/svelte/icons/pin';
  import X from '@lucide/svelte/icons/x';
  import NavUser from './NavUser.svelte';
  import * as Sidebar from '#lib/components/ui/sidebar/index.js';
  import { type List, type SavedFilter, type View } from '#lib/tasks.js';
  import { app } from '#lib/app.svelte.js';
  import { cn } from '#lib/utils.js';
  import { afterPaint } from '#lib/gradually.svelte.js';
  import { untrack } from 'svelte';
  import { slowed } from '#lib/animation-speed.js';
  import Archive from '@lucide/svelte/icons/archive';
  import Cog from '@lucide/svelte/icons/settings';
  import { ui } from '#lib/ui.svelte.js';
  import { inApp } from '#lib/link.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import PanelLeftClose from '@lucide/svelte/icons/panel-left-close';
  import SidebarHead from './SidebarHead.svelte';
  import SidebarColumn from './SidebarColumn.svelte';
  import SidebarSupport from './SidebarSupport.svelte';
  import { sidebarHeld } from '#lib/sidebar-held.js';
  import { STRIP } from '#lib/redesign-shell.svelte.js';

  let {
    view,
    current,
    onselect,
    oncreate,
    onedit,
    ondelete,
    onshare,
    onarchive,
    onnewarea,
    onmovearea,
    onnewfilter,
    oneditfilter,
    ondeletefilter,
    calendar = false,
  }: {
    view: View;
    /** A list ID, a smart view or 'trash' */
    current: string;
    onselect: (id: string) => void;
    /** Opens the dialog for a new list */
    oncreate: () => void;
    onedit: (list: List) => void;
    ondelete: (list: List) => void;
    onshare: (list: List) => void;
    onarchive: (list: List, archived: boolean) => void;
    /** Opens the dialog for a new area */
    onnewarea: () => void;
    /** A list dragged into an area (or DEFAULT_AREA / SHARED_WITH_YOU), at `index` among `lists` there */
    onmovearea: (list: List, place: string, lists: List[], index: number) => void;
    /** Opens the dialog for a new saved filter */
    onnewfilter: () => void;
    oneditfilter: (filter: SavedFilter) => void;
    ondeletefilter: (filter: SavedFilter) => void;
    /** Desktop, the calendar: its small month and what it shows instead of the lists */
    calendar?: boolean;
  } = $props();

  const sidebar = Sidebar.useSidebar();
  /**
   * Desktop (the sidebar beside the list, not the phone's drawer): the head with the account,
   * search, Updates and the tools at the top (the tool rail's), New task, grey smart
   * views, the fold at the foot. It stays in every tool: Habits has its own, Updates and Archive
   * the Tasks tool's lists.
   */
  const desktop = $derived(!sidebar.isMobile);
  /**
   * Phones: the drawer (out of sight until opened) is built while it's open and as it slides away,
   * not kept. Kept, it followed every read while closed: 17–27 ms of each at 4× CPU, 11.5 ms of a
   * new task's save (05hJMaCc). Since the phone bar (Places has the lists) only the header's button
   * on a phone on its side (640–767 px) opens it; the Android app's Back at the start leaves the
   * app (j1GfkxSY: it opened the drawer full screen).
   */
  let leaving = $state(false);
  $effect(() => {
    if (sidebar.openMobile) return void (leaving = true);
    // (Its slide away: --motion-sheet-out, 220 ms, stretched by the debug animation speed)
    const timer = setTimeout(() => (leaving = false), slowed(400));
    return () => clearTimeout(timer);
  });
  const built = $derived(!sidebar.isMobile || sidebar.openMobile || leaving);
  // A notification asked to show something: the drawer would hide it.
  $effect(() => {
    if (app.nativeView || app.focus) {
      untrack(() => sidebar.setOpenMobile(false));
    }
  });
  const sidebarKeys = [mod, '\\'];
  const { nav } = getWorkspace();
  /**
   * Folded away on desktop, the sidebar peeks out over the page while the pointer is at the
   * window's left edge and slides back once it moves well past it; the pin keeps it open. Menus
   * opened from it (a list's ⋯, the account's) hold it out.
   */
  let peek = $state(false);
  // (Search too, over the page: a tap on its icon in the strip left the sidebar out behind it)
  $effect(() => {
    if (sidebar.open || nav.searching) peek = false;
  });
  $effect(() => {
    if (!peek) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const move = (e: PointerEvent) => {
      const right =
        document
          .querySelector('[data-slot=sidebar-container][data-probe=sidebar]')
          ?.getBoundingClientRect().right ?? 0;
      const away =
        e.clientX > right + 24 &&
        !document.querySelector(
          '[data-slot=dropdown-menu-content], [data-slot=context-menu-content]',
        );
      if (away) timer ??= setTimeout(() => (peek = false), 250);
      else {
        clearTimeout(timer);
        timer = undefined;
      }
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') peek = false;
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('keydown', key);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('keydown', key);
    };
  });

  /**
   * The pointer over the strip brings the sidebar out. (On the sidebar itself, not a zone over it: a
   * tap on one of the strip's icons brings it out and is that icon's all the same. Only over the
   * strip: as it folds, the rest of it is still there for a moment.)
   */
  const toStrip = (e: PointerEvent) => {
    if (!sidebar.open && !peek && !nav.searching && e.clientX <= STRIP) peek = true;
  };

  /** Brought out by the keyboard, it goes back once the focus has left it (not into its menus) */
  const focusLeft = (e: FocusEvent & { currentTarget: HTMLElement }) => {
    const to = e.relatedTarget;
    if (!peek || !(to instanceof Element) || e.currentTarget.contains(to)) return;
    if (e.currentTarget.hasAttribute('data-hover')) return;
    if (to.closest('[data-slot=dropdown-menu-content], [data-slot=context-menu-content]')) return;
    peek = false;
  };

  function select(id: string) {
    actionLabel('sidebar-list');
    const drawer = sidebar.isMobile && sidebar.openMobile;
    sidebar.setOpenMobile(false);
    peek = false;
    // The phone's drawer: the view once the drawer is on its way out, so the tap answers at once
    // (building the view held up that frame, ~250 ms for a board; mobile-nav/menu's lightThen). The
    // drawer slides on the compositor, so the build doesn't stop it.
    if (drawer) void afterPaint().then(() => onselect(id));
    else onselect(id);
  }
</script>

<!-- Desktop: the sidebar at the window's left, its head (the account, search, Updates and the
     tools) above what the tool shows; phones: the Tasks tool's lists as a drawer, the account at
     its bottom, Settings behind the switcher button and the sync state in the header. -->
<!-- Folded away on desktop, it slides out to the window's left edge. What's in it doesn't slide
     along: it stays where it is and the moving edge uncovers it, as if the page slid off it, so
     its names show from the first frame (ucjhF5wm). -->
<Sidebar.Root
  variant="sidebar"
  class={cn(
    'group-data-[side=left]:border-e-0',
    // In place, slid by a transform; its inside slid back as far, with the same timing.
    'md:start-0! md:transition-[translate]! md:ease-in-out! md:overflow-hidden',
    'md:*:data-[slot=sidebar-inner]:transition-[translate] md:*:data-[slot=sidebar-inner]:duration-(--motion-panel) md:*:data-[slot=sidebar-inner]:ease-in-out',
    !(sidebar.open || peek) &&
      'md:-translate-x-(--sidebar-width) md:*:data-[slot=sidebar-inner]:translate-x-(--sidebar-width)',
    peek && 'md:z-30 md:overflow-hidden md:rounded-r-xl',
  )}
  data-peek={peek || undefined}
  data-probe="sidebar"
  {...desktop ? { role: 'navigation', 'aria-label': m.settings_section_sidebar() } : {}}
  {@attach sidebarHeld}
  onpointerenter={toStrip}
  onpointermove={toStrip}
  onfocusout={focusLeft}
>
  {#if built}
    <!-- Phones: the drawer takes the whole width, so nothing beside it to tap away; × closes it
         (Back does too). -->
    <Sidebar.Header class="flex-row items-center justify-between md:hidden">
      <h2 class="px-2 pt-2 pb-1 text-row font-semibold max-md:text-lg">{m.tool_tasks()}</h2>
      <Sidebar.IconButton
        size="close"
        aria-label={m.close_menu()}
        data-testid="drawer-close"
        onclick={() => sidebar.setOpenMobile(false)}
      >
        <X class="size-5" />
      </Sidebar.IconButton>
    </Sidebar.Header>
    <SidebarColumn
      variant={desktop ? 'desktop' : 'drawer'}
      {view}
      {current}
      onselect={select}
      onclose={() => sidebar.setOpenMobile(false)}
      {oncreate}
      {onedit}
      {ondelete}
      {onshare}
      {onarchive}
      {onnewarea}
      {onmovearea}
      {onnewfilter}
      {oneditfilter}
      {ondeletefilter}
      {calendar}
    >
      {#snippet head()}{#if desktop}<SidebarHead
            folded={!sidebar.open && !peek}
            onout={() => (peek = !sidebar.open)}
          />{/if}{/snippet}
      {#snippet foot()}
        {#if desktop}
          <!-- The sidebar folds from its foot (Ctrl/⌘+\\ too); folded, the way back is
               a round button at the window's bottom left (MainApp). Peeking out, it pins it open again. -->
          <!-- (brA9mCfX) Archive, then the fold at the far end (Updates is in the head, beside
               Search); in the calendar first its cog, to Settings › Calendars (calendars, RRPX7eYf,
               vIohy5ee; and the planning hours, so this device's data has it too) -->
          {#if calendar}
            <Sidebar.IconButton
              aria-label={m.calendar_configure()}
              aria-haspopup="dialog"
              {...tip(m.calendar_configure(), undefined, 'top')}
              data-testid="sidebar-calendar-configure"
              onclick={() => {
                ui.settingsSection = 'calendars';
                ui.settings = true;
              }}
            >
              <Cog class="size-4" />
            </Sidebar.IconButton>
          {/if}
          <!-- Archive (the History tool, renamed with Activity moved to the bell, RDDu4kBq),
               beside the fold: Completed, Won't do, Archived lists and Trash are its tabs. -->
          <Sidebar.IconButton
            href={nav.href(nav.toolView('history'))}
            draggable={false}
            onclick={inApp(() => nav.selectTool('history'))}
            aria-label={m.tool_history()}
            aria-current={nav.tool === 'history' ? 'page' : undefined}
            {...tip(m.tool_history())}
            data-tool-link
            data-testid="sidebar-history"
          >
            <Archive class="size-4" />
          </Sidebar.IconButton>
          <!-- (The calendar has no New before them to take the room: UgFUVoOw) -->
          {#if calendar}<span class="flex-1"></span>{/if}
          <Sidebar.IconButton
            aria-label={peek ? m.sidebar_pin() : m.sidebar_hide()}
            {...tip(peek ? m.sidebar_pin() : m.sidebar_hide(), sidebarKeys)}
            data-testid={peek ? 'sidebar-pin' : 'sidebar-close'}
            onclick={() => sidebar.setOpen(peek)}
          >
            {#if peek}<Pin class="size-4" />{:else}<PanelLeftClose class="size-4" />{/if}
          </Sidebar.IconButton>
        {/if}
      {/snippet}
    </SidebarColumn>
    <!-- Support Ensydo at the very bottom (servers without billing); phones: the account under
         it (on desktop it's in the head). -->
    {#if desktop}
      <Sidebar.Footer class="pt-0 empty:hidden"><SidebarSupport /></Sidebar.Footer>
    {:else}
      <Sidebar.Footer><SidebarSupport /><NavUser /></Sidebar.Footer>
    {/if}
  {/if}
</Sidebar.Root>

<!-- Folded away: the strip at the window's left edge brings the sidebar out (under its icons, which
     do so themselves: toStrip). -->
{#if !sidebar.open && !peek}
  <div
    class="fixed inset-y-0 left-0 z-5 hidden w-2 md:block"
    aria-hidden="true"
    data-testid="sidebar-peek-zone"
    onpointerenter={() => (peek = true)}
  ></div>
{/if}
