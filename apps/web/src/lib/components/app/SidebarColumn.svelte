<script lang="ts">
  import { colorVars } from '#lib/colors.js';
  import { overlaySource } from '#lib/workspace/drag.js';
  import { scrollFade } from '#lib/scroll-fade.js';
  import { foldBlock } from '#lib/motion.svelte.js';
  import { tip } from '#lib/tip.js';
  import { calendarView } from '#lib/calendar-range.svelte.js';
  import { Kbd } from '#lib/components/ui/kbd/index.js';
  import { m } from '#lib/i18n.js';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Plus from '@lucide/svelte/icons/plus';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import ListFilter from '@lucide/svelte/icons/list-filter';
  import CalendarSidebar from './CalendarSidebar.svelte';
  import Invitations from './Invitations.svelte';
  import DueCount from './DueCount.svelte';
  import ListPie from './ListPie.svelte';
  import { FILTERS, isFolded, smartViews, toggleFold, lateNow, type Due } from '#lib/nav.svelte.js';
  import * as ContextMenu from '#lib/components/ui/context-menu/index.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import * as Sidebar from '#lib/components/ui/sidebar/index.js';
  import { type List, type SavedFilter, type View } from '#lib/tasks.js';
  import ListIcon from './ListIcon.svelte';
  import Users from '@lucide/svelte/icons/users';
  import { app } from '#lib/app.svelte.js';
  import FilterMenuItems from './FilterMenuItems.svelte';
  import ListMenuItems from './ListMenuItems.svelte';
  import { cn } from '#lib/utils.js';
  import { inApp } from '#lib/link.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { DragDropProvider, DragOverlay } from '@dnd-kit/svelte';
  import { calmPlugins } from '#lib/dnd.js';
  import type { Component, Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { VIEW_COLOURS } from '#lib/lists.js';
  import { touchOnly } from '#lib/pointer.js';
  import { showsAreas, sidebarAreas } from '#lib/areas.svelte.js';
  import { areaListDrag } from '#lib/area-drag.svelte.js';
  import { DEFAULT_AREA, SHARED_WITH_YOU, type AreaGroup } from '@ensydo/kernel';
  import AreaSortable from './AreaSortable.svelte';
  import AreaDrop from './AreaDrop.svelte';
  import AreaIcon from './AreaIcon.svelte';
  import Layers from '@lucide/svelte/icons/layers';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import TaskCheckbox from './TaskCheckbox.svelte';
  import NoteMark from './NoteMark.svelte';
  import { TASK_CHECKBOX } from '#lib/checkbox.js';
  import Sprout from '@lucide/svelte/icons/sprout';
  import HabitsSidebar from './HabitsSidebar.svelte';
  /** (The dragged one's id, kept after the drop ends: TcKGcpAc) */
  const listSource = overlaySource();
  /** (An area's heading where nothing is dragged) */
  const still: Attachment<HTMLElement> = () => {};

  /**
   * The sidebar's column: the head, then the places and lists (or the calendar's, Habits'), New
   * and the foot; one code for the desktop's sidebar, the phone's drawer (Sidebar.svelte) and the
   * slot bar's Browse (MobileNavMenu, Ovy1Kd6n, "the exact same styling and
   * ideally code from the desktop"). `variant`: 'desktop' has New task on top and the Inbox's +;
   * 'browse' looks the same without them; the drawer keeps the coloured smart views.
   */
  let {
    variant,
    view,
    current,
    onselect,
    onclose,
    oncreate,
    onedit,
    ondelete,
    onshare,
    onarchive,
    onnewarea,
    onmovearea,
    onnewfilter,
    onnew,
    newAt = 'foot',
    oneditfilter,
    ondeletefilter,
    calendar = false,
    head,
    foot,
  }: {
    variant: 'desktop' | 'drawer' | 'browse';
    view: View;
    /** A list ID, a smart view or 'trash' */
    current: string;
    /** Shows a view (the drawer and Browse close on the way) */
    onselect: (id: string) => void;
    /** Closes the drawer or Browse before a dialog opens */
    onclose: () => void;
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
    /** Phones' Browse: New opens this (a sheet with the same three) instead of its dropdown */
    onnew?: () => void;
    /**
     * Where New (and `foot`) go: under what scrolls (the desktop), as the last rows of what scrolls,
     * or nowhere (Browse puts them beside its tools).
     */
    newAt?: 'foot' | 'end';
    oneditfilter: (filter: SavedFilter) => void;
    ondeletefilter: (filter: SavedFilter) => void;
    /** Desktop, the calendar: its small month and what it shows instead of the lists */
    calendar?: boolean;
    /** Above what scrolls (the desktop's account, Updates and tools) */
    head?: Snippet;
    /** Beside New at the bottom (the desktop's fold, Browse's Arrange) */
    foot?: Snippet;
  } = $props();

  const shared = (id: string) => (app.spaces.find((s) => s.id === id)?.members ?? 1) > 1;
  /** The shared icon at a list's end and the gap before it, in rem */
  const SHARED_ICON = 1.25;

  const { nav, addBar, habits: habitsUi, lists: listActions } = getWorkspace();

  // Invitations to groups (gpdH6hma) count too, with an account: their module only then.
  let grouped = $state<typeof import('#lib/groups.svelte.js') | null>(null);
  $effect(() => {
    if (!app.local && !grouped) void import('#lib/groups.svelte.js').then((g) => (grouped = g));
  });
  const groupInvitations = $derived(
    !app.local &&
      !!grouped &&
      grouped.groups.invitations.length + grouped.groups.requests.length > 0,
  );
  /** The desktop's look (grey smart views, the Inbox with them): the desktop and Browse */
  const grey = $derived(variant !== 'drawer');
  /**
   * The desktop's shell (lib/redesign-shell.svelte.ts, SBFg1iKf): an area's lists flush with its
   * heading, areas without icons (their fold chevron at the heading's end), "Shared with you" a
   * heading like an area's. Desktop only.
   */
  const gLook = $derived(variant === 'desktop');
  /** An area's lists flush with its heading and the places above (the desktop; Browse too, qvCM9l7U); the drawer indents them under the heading. */
  const flush = $derived(variant !== 'drawer');
  /**
   * A list's colour for marking it open (redesign.css's stamp and tint); only CSS
   * variables. The Inbox and the smart views have none (views stay
   * uncoloured), so they're marked in ink.
   */
  const VIEW_MARKS: Record<string, string> = {
    today: 'amber',
    upcoming: 'red',
    anytime: 'teal',
    someday: 'gray',
    assigned: 'violet',
    start: 'purple',
    notes: 'sky',
  };
  /** A view's (or the Inbox's) colour for its mark */
  const viewMark = (id: string) => markVars(VIEW_MARKS[id]);
  const markVars = (color: string | null | undefined) =>
    gLook || variant === 'browse' ? colorVars(color) : '';
  /** Desktop, in Habits: its categories and the lists instead of the Tasks tool's */
  const habits = $derived(variant === 'desktop' && nav.tool === 'habits');

  /**
   * The New task row: what the tool's own + (or its key) does. Habits: a new habit (H). The
   * calendar, Updates and History have no + of their own: the Inbox's quick add (I).
   */
  const newRow = $derived(
    habits
      ? { label: m.habit_new(), key: 'H', add: () => habitsUi.create(habitsUi.pageList) }
      : nav.tool === 'calendar' && calendarView.add
        ? // The calendar: on the day it shows, as T there (JzEIUm07; was the Inbox, undated)
          { label: m.new_task(), key: 'T', add: () => calendarView.add?.() }
        : nav.tool !== 'tasks'
          ? { label: m.new_task(), key: 'I', add: addBar.openInInbox }
          : { label: m.new_task(), key: 'T', add: () => addInView() },
  );
  /** New task in the Tasks tool: as the header's + (where it has one), else into the Inbox */
  function addInView(kind?: 'note') {
    if (document.querySelector('[data-testid=header-add]')) addBar.addFromHeader(kind);
    else addBar.withKind(kind, addBar.openInInbox);
  }
  /** (brA9mCfX) New ▾: a menu of what can be made, not only a task */
  const newMenu = $derived(!habits && !calendar);
  /**
   * The foot's New (area, list, filter) everywhere but the desktop calendar (its foot has the cog).
   * Back beside New ▾ on desktop (UgFUVoOw): the guide's "A busy Inbox?" bubble points at it.
   */
  const footNew = $derived(variant !== 'desktop' || !calendar);
  /** Desktop's New ▾ at the top is `sidebar-new`; the foot's then has its own id */
  const footNewId = $derived(variant === 'desktop' && newMenu ? 'sidebar-foot-new' : 'sidebar-new');
  function newNote() {
    if (nav.tool === 'tasks') addInView('note');
    else addBar.withKind('note', addBar.openInInbox);
  }
  /** A routine in the list shown (one that can hold routines), else one of the user's own */
  function newRoutine() {
    const l = nav.tool === 'tasks' && !nav.notebook ? nav.list : null;
    habitsUi.create(l && l.kind !== 'area' && !l.inbox && !l.archivedAt ? l.id : null);
  }
  // Touch screens open a row's menu by a long press: its ⋯ (hidden there) isn't even mounted,
  // which keeps the phone drawer quick to open.
  const touch = $derived(touchOnly());
  /**
   * The list whose ⋯ menu is open: its count and pie make room for the ⋯ meanwhile. (An attribute,
   * not a `group-has` variant: such a `:has()` makes Chrome restyle the whole page on
   * every focus change, docs/decisions.md.)
   */
  let menuOpen = $state<string | null>(null);

  /**
   * An item's link: a plain click shows the view, as it did as a button; a middle click,
   * Ctrl/⌘+click or the right-click menu's Open in new tab opens it in a new tab.
   */
  const linkTo = (id: string) => ({
    href: nav.href(id),
    // (Dragged, the list moves in the column: not the browser's link drag.)
    draggable: false,
    onclick: inApp(() => onselect(id)),
  });

  function createFilter() {
    onclose();
    onnewfilter();
  }

  function create() {
    // On phones the new list opens once it's made, so the drawer gets out of the way.
    onclose();
    oncreate();
  }

  /** The desktop's: the open place brought into sight in it (lib/sidebar-reveal.ts, L2Ar5nwD) */
  let column = $state<HTMLElement>();
  $effect(() => {
    const [el, place] = [column, current];
    void view.lists;
    if (variant === 'desktop' && el)
      void import('#lib/sidebar-reveal.js').then((r) => r.follow(el, place));
  });

  const smart = $derived(smartViews(view, app.me?.id ?? null, current, app.isMember));
  /** The Inbox sits with the smart views; the areas below have the user's own lists. */
  const own = $derived(view.lists.filter((l) => !l.inbox));
  /** Progress pies next to the lists (Settings, off by default) */
  const pies = $derived(app.synced.showProgress.current);

  /**
   * The lists in their areas, an area's heading only once there's more than one place for lists
   * (docs/decisions). Lists move among an area's lists and into another area (dropped
   * among its lists or on its heading); only into "Shared with you" what's someone else's, and
   * someone else's list in a shared area stays in it (its owner moves it out).
   */
  const groups = $derived(sidebarAreas(view.lists));
  const headings = $derived(showsAreas(groups));
  const areaDnd = areaListDrag({
    groups: () => groups,
    lists: () => view.lists,
    onmove: (list, to, before, index) => onmovearea(list, to, before, index),
  });
  const shownIn = (g: AreaGroup<List>) => areaDnd.shownIn(g);
  /** Whether this area holds the open list (or is itself open), for the
   * sidebar colour modes that keep it in its normal colours */
  const holdsOpen = (g: AreaGroup<List>) =>
    !!current && (g.area?.id === current || g.lists.some((x) => x.list.id === current));
  /** Late tasks in an area's lists: shown on its heading while it's folded */
  const lateIn = (g: AreaGroup<List>) => g.lists.reduce((n, x) => n + lateNow(x.list.open).late, 0);
</script>

<!-- Where a list's ⋯ appears on hover; hidden then (and when switched off in Settings). -->
{#snippet count(c: Due, menu: boolean, pie = false)}
  {#if (c.late || c.today) && app.synced.showCounts.current}
    <Sidebar.MenuBadge
      class={cn(
        'text-muted-foreground gap-1.5 font-normal',
        // Left of the progress pie.
        pie && 'right-6',
        menu &&
          // Makes room for the ⋯, which touch screens don't have.
          'pointer-fine:group-focus-within/menu-item:invisible pointer-fine:group-hover/menu-item:invisible pointer-fine:group-data-menu-open/menu-item:invisible',
      )}
    >
      <DueCount count={c} />
    </Sidebar.MenuBadge>
  {/if}
{/snippet}

{#snippet listItem(
  list: List,
  attach?: Attachment<HTMLElement>,
  isDragging = false,
  shownName?: string,
)}
  {@const quickAdd = list.inbox && !touch && variant === 'desktop'}
  {@const due = lateNow(list.open)}
  {@const counted = (due.late || due.today) && app.synced.showCounts.current}
  {@const pie = pies && !list.inbox}
  {@const isShared = shared(list.id)}
  <!-- The name keeps one line (5SmQWt3w): the room at its end is only what's there at rest (the
       count, the pie); the ⋯ (the Inbox's + instead) that comes on hover go over its
       end, which fades out under them, so nothing wraps or jumps. The name fills the row, so the
       fade lies at the row's end: a short name keeps all of it (UH7ZOPQx). The shared icon at
       its end makes room for the ⋯ as the count does, when it's in the ⋯'s way. In rem: -->
  {@const rest = counted && pie ? 3.5 : counted || pie ? 2 : 0.5}
  {@const cover = 1.75}
  {@const sharedHides = isShared && rest < cover}
  {@const cut = Math.max(0, cover - rest - (isShared ? SHARED_ICON : 0))}
  {#snippet row(props: Record<string, unknown>)}
    <Sidebar.MenuItem
      {...props}
      class={cn(isDragging && 'opacity-40', markVars(list.color ?? (list.inbox ? 'blue' : null)))}
      data-testid="list"
      data-inbox={list.inbox || undefined}
      data-list-id={list.id}
      data-menu-open={menuOpen === list.id || undefined}
      {@attach attach}
    >
      <Sidebar.MenuButton
        isActive={current === list.id}
        aria-current={current === list.id ? 'page' : undefined}
        class={cn(colorVars(list.color), !list.color && list.inbox && markVars('blue'))}
        style="padding-right: {rest}rem !important; --cut: {cut}rem"
      >
        {#snippet child({ props })}
          <a {...props} {...linkTo(list.id)} title={shownName || list.name || m.untitled()}>
            <ListIcon
              {list}
              class={list.inbox && !list.color
                ? grey
                  ? 'text-muted-foreground'
                  : 'text-inbox'
                : ''}
            />
            <span
              class={cn(
                'min-w-0 flex-1 truncate',
                cut &&
                  'pointer-fine:group-focus-within/menu-item:[mask-image:linear-gradient(to_left,transparent_var(--cut),#000_calc(var(--cut)+0.75rem))] pointer-fine:group-hover/menu-item:[mask-image:linear-gradient(to_left,transparent_var(--cut),#000_calc(var(--cut)+0.75rem))] pointer-fine:group-data-menu-open/menu-item:[mask-image:linear-gradient(to_left,transparent_var(--cut),#000_calc(var(--cut)+0.75rem))]',
              )}
              data-testid="list-name">{shownName || list.name || m.untitled()}</span
            >
            {#if isShared}<Users
                class={cn(
                  'text-muted-foreground size-3!',
                  sharedHides &&
                    'pointer-fine:group-focus-within/menu-item:invisible pointer-fine:group-hover/menu-item:invisible pointer-fine:group-data-menu-open/menu-item:invisible',
                )}
                aria-label={m.list_shared()}
              />{/if}
          </a>
        {/snippet}
      </Sidebar.MenuButton>
      {@render count(due, true, pie)}
      {#if pies && !list.inbox}<ListPie
          {list}
          class="absolute inset-y-0 right-[round(0.5rem,1px)] my-auto pointer-fine:group-focus-within/menu-item:invisible pointer-fine:group-hover/menu-item:invisible pointer-fine:group-data-menu-open/menu-item:invisible"
        />{/if}
      {#if quickAdd}
        <!-- Desktop: the Inbox's + writes a new task for it, wherever you are (I, CUffTtZF). -->
        <Sidebar.MenuAction
          aria-label={m.shortcut_new_in_inbox()}
          {...tip(m.shortcut_new_in_inbox(), 'I', 'right')}
          class="opacity-0 group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100"
          data-testid="inbox-add"
          onclick={addBar.openInInbox}
        >
          <Plus />
        </Sidebar.MenuAction>
      {/if}
      <!-- Touch screens have no hover: a long press opens the same menu (below). The Inbox has
           neither: like Today and Upcoming it is a fixed row (its menu is the page header's). -->
      {#if !touch && !list.inbox}
        <DropdownMenu.Root
          onOpenChange={(open) => {
            if (open) menuOpen = list.id;
            else if (menuOpen === list.id) menuOpen = null;
          }}
        >
          <DropdownMenu.Trigger>
            {#snippet child({ props })}
              <Sidebar.MenuAction
                aria-label={m.list_menu()}
                class="data-[state=open]:bg-sidebar-accent opacity-0 group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100 data-[state=open]:opacity-100"
                {...props}
              >
                <Ellipsis />
              </Sidebar.MenuAction>
            {/snippet}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content side="right" align="start">
            <ListMenuItems
              {list}
              href={nav.href(list.id)}
              menu="dropdown"
              lists={own}
              {onedit}
              {ondelete}
              {onshare}
              {onarchive}
            />
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      {/if}
    </Sidebar.MenuItem>
  {/snippet}
  {#if list.inbox}
    {@render row({})}
  {:else}
    <ContextMenu.Root>
      <ContextMenu.Trigger>
        {#snippet child({ props })}
          {@render row(props)}
        {/snippet}
      </ContextMenu.Trigger>
      <ContextMenu.Content>
        <ListMenuItems
          {list}
          href={nav.href(list.id)}
          menu="context"
          lists={own}
          {onedit}
          {ondelete}
          {onshare}
          {onarchive}
        />
      </ContextMenu.Content>
    </ContextMenu.Root>
  {/if}
{/snippet}

{#snippet areaHead(g: AreaGroup<List>, attach: Attachment<HTMLElement>, over: boolean)}
  {@const a = g.area}
  {@const folded = isFolded(g.key)}
  {@const late = folded ? lateIn(g) : 0}
  {@const name =
    a?.name ||
    (g.key === SHARED_WITH_YOU
      ? m.area_shared_with_you()
      : g.key === DEFAULT_AREA
        ? m.area_default()
        : m.untitled())}
  <!-- On hover or focus (a mouse or keyboard) the heading's icon turns into the fold chevron in
       place; touch screens have no hover: the icon stays and the chevron sits at the end. -->
  {@const swap = !touch
    ? 'group-focus-within/menu-item:opacity-0 group-hover/menu-item:opacity-0 group-data-menu-open/menu-item:opacity-0'
    : ''}
  <!-- An area's heading: opens its page (its lists' tasks); folds its lists away; a list dropped
       on it goes to its end. "Shared with you" and the first "Personal" have no page. -->
  <div
    class={cn(
      'group/menu-item relative mt-[round(0.75rem,1px)] first:mt-0',
      over && 'ring-sidebar-ring rounded-md ring-2 ring-inset',
    )}
    data-testid="area"
    data-area={g.key}
    data-open-area={holdsOpen(g) || undefined}
    data-area-flush={flush || undefined}
    data-menu-open={menuOpen === g.key || undefined}
    {@attach attach}
  >
    {#if a}
      <Sidebar.MenuButton
        isActive={current === a.id}
        aria-current={current === a.id ? 'page' : undefined}
        class={cn('pr-14! font-semibold', colorVars(a.color))}
      >
        {#snippet child({ props })}
          <a {...props} {...linkTo(a.id)} title={name} data-testid="area-name">
            <!-- (Desktop: no fold swap) -->
            <span
              class={cn('inline-flex shrink-0 transition-opacity', !gLook && swap)}
              data-area-ico={gLook ? 'g' : 'n'}
              >{#if g.legacy}<ListIcon list={a} />{:else}<AreaIcon area={a} />{/if}</span
            >
            <span class="min-w-0 truncate">{name}</span>
            {#if shared(a.id)}<Users
                class="text-muted-foreground size-3!"
                aria-label={m.list_shared()}
              />{/if}
            <span class="flex-1"></span>
            {#if late}<span
                class={cn(
                  'text-destructive text-xs font-semibold',
                  // Makes room for the + and ⋯ (touch screens have neither).
                  !touch &&
                    'group-focus-within/menu-item:invisible group-hover/menu-item:invisible group-data-menu-open/menu-item:invisible',
                )}
                data-testid="area-late">{late}</span
              >{/if}
          </a>
        {/snippet}
      </Sidebar.MenuButton>
    {:else}
      <!-- (Desktop: a heading like an area's, without its icon) -->
      <div
        class={cn(
          'flex h-8 items-center gap-2 px-2 pr-14',
          gLook
            ? 'text-sidebar-foreground text-sm font-semibold'
            : 'text-sidebar-foreground/70 text-xs font-medium',
        )}
      >
        {#if g.key === SHARED_WITH_YOU}<Users
            class={cn('size-4 transition-opacity', !gLook && swap)}
            data-area-ico={gLook ? 'g' : 'n'}
          />{:else}<Layers
            class={cn('size-4 transition-opacity', !gLook && swap)}
            data-area-ico={gLook ? 'g' : 'n'}
          />{/if}
        <span class="truncate whitespace-nowrap">{name}</span>
        <span class="flex-1"></span>
        {#if late}<span class="text-destructive font-semibold">{late}</span>{/if}
      </div>
    {/if}
    <button
      type="button"
      class={cn(
        'text-muted-foreground hover:text-foreground absolute top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-sm',
        touch
          ? 'hover:bg-sidebar-hover right-1 size-6 rounded-md'
          : cn(
              // (Desktop: no icon to stand in for; at the heading's end, before its + and ⋯)
              gLook
                ? a
                  ? 'right-[round(3.75rem,1px)]'
                  : 'right-1.5'
                : a
                  ? 'left-2'
                  : 'left-[round(0.375rem,1px)]',
              'opacity-0 transition-opacity group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100 group-data-menu-open/menu-item:opacity-100',
            ),
      )}
      aria-label={m.toggle_section({ name })}
      aria-expanded={!folded}
      data-testid="fold-area"
      onclick={() => toggleFold(g.key)}
    >
      <ChevronRight class="motion-chevron size-4 {folded ? '' : 'rotate-90'}" />
    </button>
    {#if a && !touch}
      <!-- New list in this area, as the area menu's New list here; left of the ⋯ -->
      <Sidebar.MenuAction
        aria-label={m.area_new_list()}
        {...tip(m.area_new_list(), undefined, 'right')}
        class="right-8 opacity-0 group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100"
        data-testid="area-add-list"
        onclick={() => {
          listActions.creatingIn = a.id;
          listActions.creating = true;
        }}
      >
        <Plus />
      </Sidebar.MenuAction>
      <DropdownMenu.Root
        onOpenChange={(open) => {
          if (open) menuOpen = g.key;
          else if (menuOpen === g.key) menuOpen = null;
        }}
      >
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <Sidebar.MenuAction
              aria-label={m.area_menu()}
              class="data-[state=open]:bg-sidebar-accent opacity-0 group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100 data-[state=open]:opacity-100"
              data-testid="area-menu"
              {...props}
            >
              <Ellipsis />
            </Sidebar.MenuAction>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content side="right" align="start">
          <ListMenuItems
            list={a}
            href={nav.href(a.id)}
            menu="dropdown"
            lists={own}
            {onedit}
            {ondelete}
            {onshare}
            {onarchive}
          />
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {/if}
  </div>
{/snippet}

<!-- The areas and their lists; `dnd`: they can be dragged (the desktop) -->
{#snippet areaLists(dnd: boolean)}
  <!-- Keyed by area once headings show: before, the one group keeps its rows when
       "Personal" is made on the first sync (its key changes; no rows redrawn). -->
  {#each groups as g (headings ? g.key : 'only')}
    {#if headings}
      {#if dnd}
        <AreaDrop id={g.key}>
          {#snippet children(attach, over)}
            {@render areaHead(g, attach, over)}
          {/snippet}
        </AreaDrop>
      {:else}
        {@render areaHead(g, still, false)}
      {/if}
    {/if}
    {#if !headings || !isFolded(g.key)}
      <!-- Under a heading, an area's lists are indented in the drawer. -->
      <Sidebar.Menu
        aria-label={(headings && g.area?.name) || m.nav_lists()}
        class={headings && !flush ? 'pl-3' : undefined}
        data-testid="area-lists"
        data-area={g.key}
        data-open-lists={holdsOpen(g) || undefined}
      >
        {#each shownIn(g) as x, i (x.list.id)}
          {#if dnd}
            <AreaSortable id={x.list.id} index={i} group={g.key}>
              {#snippet children(attach, isDragging)}
                {@render listItem(x.list, attach, isDragging, x.name)}
              {/snippet}
            </AreaSortable>
          {:else}
            {@render listItem(x.list, undefined, false, x.name)}
          {/if}
        {/each}
      </Sidebar.Menu>
    {/if}
  {/each}
{/snippet}

{#snippet viewItem(id: string, label: string, Icon: Component, n: Due)}
  <!-- Today and Tomorrow take dragged tasks (drag.svelte.ts). -->
  <Sidebar.MenuItem data-testid="view" data-view-id={id} class={viewMark(id)}>
    <Sidebar.MenuButton
      class={viewMark(id)}
      isActive={current === id}
      aria-current={current === id ? 'page' : undefined}
    >
      {#snippet child({ props })}
        <a {...props} {...linkTo(id)}>
          <Icon class={grey ? 'text-muted-foreground' : VIEW_COLOURS[id]} />
          <span>{label}</span>
        </a>
      {/snippet}
    </Sidebar.MenuButton>
    {@render count(n, false)}
  </Sidebar.MenuItem>
{/snippet}

<!-- Routines: New routine, as Tasks' first block has New (Search is in the head) -->
{#snippet habitsHead()}
  {@render newItem()}
{/snippet}

{#snippet newItem()}
  {#if newMenu}{@render newMenuItem()}{:else}{@render newTaskItem()}{/if}
{/snippet}

{#snippet newMenuItem()}
  <!-- (brA9mCfX) New ▾: Task, Note, Routine with their keys, then a list or notebook -->
  <Sidebar.MenuItem data-testid="sidebar-add">
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Sidebar.MenuButton
            {...props}
            class="data-[state=open]:bg-sidebar-accent"
            data-testid="sidebar-new"
          >
            <span
              class="-mx-0.5 flex size-5 shrink-0 items-center justify-center rounded-sm brand-mark"
              aria-hidden="true"
            >
              <Plus class="size-3.5! [stroke-width:2.6]" />
            </span>
            <span>{m.sidebar_new()}</span>
            <ChevronDown class="text-muted-foreground size-3.5! -ms-1" aria-hidden="true" />
          </Sidebar.MenuButton>
        {/snippet}
      </DropdownMenu.Trigger>
      <!-- (Its icons and marks in the words' colour, 2026-12-02) -->
      <DropdownMenu.Content side="bottom" align="start" class="min-w-48 [&_svg]:text-foreground">
        <DropdownMenu.Item data-testid="sidebar-new-task" onclick={newRow.add}>
          <TaskCheckbox
            mark
            checked={false}
            class={cn(TASK_CHECKBOX, 'inset-ring-foreground -translate-y-px')}
          />{m.add_kind_task()}<DropdownMenu.Shortcut>{newRow.key}</DropdownMenu.Shortcut>
        </DropdownMenu.Item>
        <DropdownMenu.Item data-testid="sidebar-new-note" onclick={newNote}>
          <NoteMark class="text-foreground" />{m.add_kind_note()}<DropdownMenu.Shortcut
            >N</DropdownMenu.Shortcut
          >
        </DropdownMenu.Item>
        <DropdownMenu.Item data-testid="sidebar-new-routine" onclick={newRoutine}>
          <Sprout />{m.add_kind_habit()}
        </DropdownMenu.Item>
        <DropdownMenu.Separator />
        <!-- (What the foot's New makes too: UgFUVoOw keeps both.) Area, List,
             Filter, as everywhere (zmhqYSSn; a board or notebook is picked in the New list
             dialog) -->
        <DropdownMenu.Item
          data-testid="new-area"
          onSelect={() => {
            onclose();
            onnewarea();
          }}
        >
          <Layers />{m.new_menu_area()}
        </DropdownMenu.Item>
        <DropdownMenu.Item data-testid="new-list" onSelect={create}>
          <ListIcon list={{ icon: null, color: null, inbox: false }} />{m.new_menu_list()}
        </DropdownMenu.Item>
        <DropdownMenu.Item data-testid="new-filter" onSelect={createFilter}>
          <ListFilter />{m.new_menu_filter()}
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  </Sidebar.MenuItem>
{/snippet}

{#snippet newTaskItem()}
  <!-- Desktop: New task as a row, its + in the mark's colours, its key at the end -->
  <Sidebar.MenuItem data-testid="sidebar-add">
    <Sidebar.MenuButton onclick={newRow.add} {...tip(newRow.label, newRow.key, 'right')}>
      <span
        class="-mx-0.5 flex size-5 shrink-0 items-center justify-center rounded-sm brand-mark"
        aria-hidden="true"
      >
        <Plus class="size-3.5! [stroke-width:2.6]" />
      </span>
      <span class="flex-1">{newRow.label}</span>
    </Sidebar.MenuButton>
    <Sidebar.MenuBadge class="text-muted-foreground font-normal">
      <!-- A key cap: a bare capital I read as a text cursor (JzEIUm07) -->
      <Kbd>{newRow.key}</Kbd>
    </Sidebar.MenuBadge>
  </Sidebar.MenuItem>
{/snippet}

{#snippet filterItem(f: SavedFilter)}
  {@const id = `filter:${f.id}`}
  <ContextMenu.Root>
    <ContextMenu.Trigger>
      {#snippet child({ props })}
        <Sidebar.MenuItem {...props} data-testid="saved-filter" data-filter-id={f.id}>
          <Sidebar.MenuButton
            isActive={current === id}
            aria-current={current === id ? 'page' : undefined}
            class="pr-8!"
          >
            {#snippet child({ props })}
              <a {...props} {...linkTo(id)}>
                <ListIcon
                  list={{ icon: f.icon ?? 'lucide:list-filter', color: null, inbox: false }}
                />
                <span>{f.name || m.untitled()}</span>
              </a>
            {/snippet}
          </Sidebar.MenuButton>
          {#if !touch}
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                {#snippet child({ props })}
                  <Sidebar.MenuAction
                    aria-label={m.filter_menu()}
                    class="data-[state=open]:bg-sidebar-accent opacity-0 group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100 data-[state=open]:opacity-100"
                    data-testid="filter-menu"
                    {...props}
                  >
                    <Ellipsis />
                  </Sidebar.MenuAction>
                {/snippet}
              </DropdownMenu.Trigger>
              <DropdownMenu.Content side="right" align="start">
                <FilterMenuItems
                  filter={f}
                  href={nav.href(id)}
                  menu="dropdown"
                  onedit={oneditfilter}
                  ondelete={ondeletefilter}
                />
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          {/if}
        </Sidebar.MenuItem>
      {/snippet}
    </ContextMenu.Trigger>
    <ContextMenu.Content>
      <FilterMenuItems
        filter={f}
        href={nav.href(id)}
        menu="context"
        onedit={oneditfilter}
        ondelete={ondeletefilter}
      />
    </ContextMenu.Content>
  </ContextMenu.Root>
{/snippet}

{@render head?.()}
<!-- Only the middle scrolls; it fades out at an end with more past it (scroll-fade). -->
<div
  class="group/column relative flex min-h-0 flex-1 flex-col"
  data-rd-col={variant}
  bind:this={column}
>
  <Sidebar.Content {@attach scrollFade}>
    {#if calendar}
      <Sidebar.Group>
        <Sidebar.Menu>{@render newItem()}</Sidebar.Menu>
      </Sidebar.Group>
      <div class="h-[round(0.25rem,1px)]" aria-hidden="true"></div>
    {/if}
    {#if calendar}
      <CalendarSidebar />
    {:else if habits}
      <HabitsSidebar head={habitsHead} />
    {:else}
      {#if grey}
        <!-- New task (desktop), the Inbox and the smart views in one block -->
        <Sidebar.Group>
          <Sidebar.Menu aria-label={m.views()}>
            {#if variant === 'desktop'}{@render newItem()}{/if}
            {#if view.inbox}{@render listItem(view.inbox)}{/if}
            {#each smart as v (v.id)}
              {@render viewItem(v.id, v.label, v.icon, v.count)}
            {/each}
          </Sidebar.Menu>
        </Sidebar.Group>
        <div class="h-[round(0.75rem,1px)]" aria-hidden="true" data-sidebar-gap></div>
      {:else}
        <Sidebar.Group>
          <Sidebar.Menu aria-label={m.list_inbox()}>
            {#if view.inbox}{@render listItem(view.inbox)}{/if}
          </Sidebar.Menu>
        </Sidebar.Group>
        <!-- The Inbox stands apart from the smart views, by the same gap as the lists (6zu5kFXC). -->
        <div class="h-[round(0.75rem,1px)]" aria-hidden="true" data-sidebar-gap></div>
        <Sidebar.Group>
          <Sidebar.Menu aria-label={m.views()}>
            {#each smart as v (v.id)}
              {@render viewItem(v.id, v.label, v.icon, v.count)}
            {/each}
          </Sidebar.Menu>
        </Sidebar.Group>
        <!-- Groups are apart by space, not lines. -->
        <div class="h-[round(0.75rem,1px)]" aria-hidden="true" data-sidebar-gap></div>
      {/if}

      <!-- Saved filters: smart views of the user's own (only once there is one). Their heading
           folds them away to one row (remembered on this device); its + makes a new one, as
           does New at the bottom. -->
      {#if view.filters.length}
        {@const open = !isFolded(FILTERS)}
        <Sidebar.Group>
          <!-- (Holding the open filter: Browse opens scrolled to it while folded) -->
          <div
            class="group/filters relative"
            data-open-filters={view.filters.some((f) => current === `filter:${f.id}`) || undefined}
          >
            <button
              type="button"
              class="text-sidebar-foreground/70 hover:bg-sidebar-hover hover:text-sidebar-accent-foreground focus-ring-inset flex h-8 w-full items-center gap-1 rounded-md px-2 text-xs font-medium outline-hidden"
              aria-expanded={open}
              data-testid="filters-fold"
              onclick={() => toggleFold(FILTERS)}
            >
              <ChevronRight class="motion-chevron size-3.5 shrink-0 {open ? 'rotate-90' : ''}" />
              {m.view_filters()}
            </button>
            <button
              type="button"
              class="text-sidebar-foreground/70 hover:bg-sidebar-hover hover:text-sidebar-accent-foreground focus-ring-inset absolute top-1/2 right-1 flex size-6 -translate-y-1/2 items-center justify-center rounded-md opacity-0 outline-hidden group-focus-within/filters:opacity-100 group-hover/filters:opacity-100 pointer-coarse:opacity-100"
              aria-label={m.new_filter()}
              {...tip(m.new_filter())}
              data-testid="filters-new"
              onclick={createFilter}
            >
              <Plus class="size-4" />
            </button>
          </div>
          {#if open}
            <div in:foldBlock out:foldBlock>
              <Sidebar.Menu aria-label={m.view_filters()} data-testid="saved-filters">
                {#each view.filters as f (f.id)}
                  {@render filterItem(f)}
                {/each}
              </Sidebar.Menu>
            </div>
          {/if}
        </Sidebar.Group>
        <div class="h-[round(0.75rem,1px)]" aria-hidden="true" data-sidebar-gap></div>
      {/if}

      {#if app.invitations.length || groupInvitations}
        <Sidebar.Group>
          <Sidebar.GroupLabel>{m.nav_invitations()}</Sidebar.GroupLabel>
          <Invitations
            class="px-2"
            onopen={(id) => {
              if (id === 'habits' || view.lists.some((l) => l.id === id)) onselect(id);
            }}
          />
        </Sidebar.Group>
      {/if}

      <!-- Areas: each with its lists; no headings while there's one place for lists. -->
      <Sidebar.Group data-testid="areas">
        <!-- Lists move by dragging on the desktop only (phones: Arrange). -->
        {#if variant === 'desktop'}
          <DragDropProvider
            plugins={calmPlugins}
            onDragStart={areaDnd.onDragStart}
            onDragOver={areaDnd.onDragOver}
            onDragEnd={areaDnd.onDragEnd}
          >
            {@render areaLists(true)}
            <DragOverlay dropAnimation={null}>
              {#snippet children(source)}
                {@const l = view.lists.find((x) => x.id === listSource(source))}
                {#if l}
                  <div
                    class="bg-sidebar text-sidebar-foreground flex h-8 items-center gap-2 rounded-md px-2 text-sm shadow-md"
                  >
                    <ListIcon list={l} />
                    <span class="truncate">{l.name || m.untitled()}</span>
                  </div>
                {/if}
              {/snippet}
            </DragOverlay>
          </DragDropProvider>
        {:else}
          {@render areaLists(false)}
        {/if}
        <!-- No lists yet: a hint that makes one (not while a new device's first sync brings
                 them: the main pane says so, FirstSync). -->
        {#if !groups.some((g) => g.lists.length) && !(app.firstSync && !app.syncedOnce)}
          <Sidebar.Menu aria-label={m.nav_lists()}>
            <li>
              <button
                type="button"
                class="text-muted-foreground hover:text-foreground bg-fill-quiet focus-ring w-full rounded-control px-3 py-3 text-center text-xs"
                onclick={create}
              >
                <!-- On a touch screen it points at New at the bottom (Pg20egZv). -->
                {#if touchOnly()}
                  {m.no_lists_touch()}
                {:else}
                  {m.no_lists_before()}
                  <Plus class="inline size-3 align-[-2px]" />
                  {m.no_lists_after()}
                {/if}
              </button>
            </li>
          </Sidebar.Menu>
        {/if}
      </Sidebar.Group>
    {/if}
    {#if newAt === 'end' && !calendar}{@render newGroup()}{/if}
  </Sidebar.Content>
  {#if newAt === 'foot' && (!calendar || variant === 'desktop')}{@render newGroup()}{/if}
</div>

{#snippet newGroup()}
  <!-- New stays at the bottom of the column, below what scrolls (
       JMMl8LJL: it scrolled away with a long column of lists). (Completed, the archived lists
       and the Trash are History's, a tool of their own since 9Q4KQsu6.) -->
  <Sidebar.Group
    class="shrink-0 flex-row items-center gap-1 pt-[round(0.25rem,1px)]"
    data-testid="sidebar-new-row"
  >
    {#if !calendar && footNew}<Sidebar.Menu class="min-w-0 flex-1">
        <!-- One New for everything the column holds: a list, an area or a filter. -->
        <Sidebar.MenuItem>
          {#if onnew}
            <Sidebar.MenuButton
              class="text-muted-foreground"
              aria-haspopup="dialog"
              data-testid={footNewId}
              onclick={onnew}
            >
              <Plus />
              <span>{m.sidebar_new()}</span>
            </Sidebar.MenuButton>
          {:else}
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                {#snippet child({ props })}
                  <Sidebar.MenuButton
                    {...props}
                    class="text-muted-foreground data-[state=open]:bg-sidebar-accent"
                    data-testid={footNewId}
                  >
                    <Plus />
                    <span>{m.sidebar_new()}</span>
                  </Sidebar.MenuButton>
                {/snippet}
              </DropdownMenu.Trigger>
              <DropdownMenu.Content side="top" align="start" class="min-w-48">
                <!-- Area, List, Filter, no hairlines (zmhqYSSn) -->
                <DropdownMenu.Item
                  onSelect={() => {
                    onclose();
                    onnewarea();
                  }}
                  data-testid="new-area"
                >
                  <Layers />
                  {m.new_area()}
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={create} data-testid="new-list">
                  <ListIcon list={{ icon: null, color: null, inbox: false }} />
                  {m.new_list()}
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={createFilter} data-testid="new-filter">
                  <ListFilter />
                  {m.new_filter()}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          {/if}
        </Sidebar.MenuItem>
      </Sidebar.Menu>{/if}
    <!-- Desktop: the fold (Sidebar); Browse: Arrange. -->
    {@render foot?.()}
  </Sidebar.Group>
{/snippet}
