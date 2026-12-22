<script lang="ts" module>
  import { part } from '#lib/lazy.svelte.js';

  /** The card's scrollbar, as a sheet's (7rhbe5tw): loaded as a card first opens */
  const indicatorPart = part(() => import('./SheetScrollIndicator.svelte'));
  const browseAssistant = part(() => import('#lib/assistant/BrowseAssistant.svelte'));
</script>

<script lang="ts">
  import { m } from '#lib/i18n.js';
  import type { Tool } from '#lib/workspace/navigation.svelte.js';
  import type { View } from '#lib/tasks.js';
  import Archive from '@lucide/svelte/icons/archive';
  import { assistantFlag } from '#lib/dev-flags.svelte.js';
  import type { Component } from 'svelte';
  import TaskCheckbox from './TaskCheckbox.svelte';
  import NoteMark from './NoteMark.svelte';
  import { TASK_CHECKBOX } from '#lib/checkbox.js';
  import { priority } from '#lib/priority.js';
  import { cn } from '#lib/utils.js';
  import ListIcon from './ListIcon.svelte';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { app } from '#lib/app.svelte.js';
  import type { Due } from '#lib/nav.svelte.js';
  import { scrollFade } from '#lib/scroll-fade.js';
  import DueCount from './DueCount.svelte';
  import ArrowUpDown from '@lucide/svelte/icons/arrow-up-down';
  import { tips } from '#lib/tips.svelte.js';
  import type { Item, NavItems } from '#lib/mobile-nav/items.svelte.js';
  import type { Menu, NavMenu } from '#lib/mobile-nav/menu.svelte.js';
  import { SvelteSet } from 'svelte/reactivity';
  import { whenIdle } from '#lib/calm.js';
  import type { PillSurface } from '#lib/mobile-nav/pill.svelte.js';
  import NavUser from './NavUser.svelte';
  import SidebarColumn from './SidebarColumn.svelte';
  import SidebarSupport from './SidebarSupport.svelte';
  import Bell from '@lucide/svelte/icons/bell';
  import SettingsIcon from '@lucide/svelte/icons/settings';
  import { afterClose } from '#lib/back.svelte.js';
  import BrowseRow from './BrowseRow.svelte';
  import SearchRecents from './SearchRecents.svelte';
  import Search from '@lucide/svelte/icons/search';
  import { resting } from '#lib/resting.svelte.js';
  import { recentSearches } from '#lib/mobile-nav/recent-searches.svelte.js';

  /**
   * What the phone bar's open card shows (MobileNav): Browse (the desktop's sidebar, the tools by
   * the thumb), Search (the search bar, recent tasks, recent lists), a slot's places, the list's
   * sections, or View (how the list is shown, Filter; a tool's own views; opened from the header). The items ride with the card's top edge and fade in
   * together as it grows out of the bar (lib/mobile-nav/menu's `slide` and `fadeIn`).
   */
  let {
    menu,
    items,
    surface,
    tool,
    current,
    view,
    onnew,
    onarrange,
    oncreate,
    missed = 0,
  }: {
    menu: NavMenu;
    items: NavItems;
    /** The bar's surface: the card's items sit above its row, in its box */
    surface: PillSurface;
    tool: Tool;
    /** The view shown: a list's ID or a smart view */
    current: string;
    /** What Places lists, as the sidebar does (lib/nav) */
    view: View;
    /** Places' New: its sheet (a list, an area, a filter), the card closed */
    onnew: () => void;
    /** Places' Arrange: its sheet, the card closed */
    onarrange: () => void;
    /** The slot bar's Browse: New's list, area or filter (the card closes first) */
    oncreate: (what: 'list' | 'area' | 'filter') => void;
    /** Reminders that fired and still wait: Browse's bell counts them */
    missed?: number;
  } = $props();

  const { lists: listActions } = getWorkspace();
  // Browse's row: a grey cell's tap shows its picker in this card, a pick shows Browse again.
  /** Browse shown again after a cell's picker: its lists not scrolled back (the effect below) */
  let keepScroll = false;
  $effect.pre(() => {
    items.showCard = (which) => {
      // (Back from a cell's picker: Browse stays scrolled where it was)
      if (which === 'places') keepScroll = true;
      void menu.openMenu(which);
    };
  });
  // Browse opens at its top, the Inbox in sight (vIl5nC53), unless the place you're in is further down:
  // then just far enough that it shows whole, a row of room under it for the edge's fade (qvCM9l7U: start scrolled to the currently opened item). The box and the
  // sidebar's own scroller inside it (kept built between opens: they kept where they were). On
  // each opening, also one while the last close still shrinks the card (`shown` stays till then).
  $effect(() => {
    const box = menu.open === 'places' && menu.shown === 'places' ? menu.listsEl : undefined;
    if (!box) return;
    if (keepScroll) return void (keepScroll = false);
    const scrollers = [box, ...box.querySelectorAll<HTMLElement>('[data-slot=sidebar-content]')];
    for (const s of scrollers) s.scrollTop = 0;
    // (In a folded area or Filters: its heading)
    const lit =
      box.querySelector<HTMLElement>('[aria-current=page]') ??
      box.querySelector<HTMLElement>(
        '[data-open-area] > :first-child, [data-open-filters] > :first-child',
      );
    if (!lit) return;
    const r = lit.getBoundingClientRect();
    for (const s of scrollers.reverse()) {
      if (!s.contains(lit) || s.scrollHeight <= s.clientHeight) continue;
      const below = r.bottom + r.height - s.getBoundingClientRect().bottom;
      if (below > 0) s.scrollTop = Math.ceil(below);
      return;
    }
  });

  /**
   * The cards built so far: each is built once (Places and Go to when the app is idle, the others
   * the first time they open) and kept, hidden while another or none shows. Built in the tap that
   * opened it, Places took 60–120 ms on a real phone (every list row and its icon) before the
   * card could start to grow: a pause, then a card already mostly open (deAv4cVW). Now the tap only
   * shows it. (`e2e-motion/menu-cost.spec.ts`)
   */
  const built = new SvelteSet<Menu>();
  $effect.pre(() => {
    if (menu.shown) built.add(menu.shown);
  });
  $effect(() => {
    if (menu.shown) indicatorPart.load().catch(() => {});
  });
  $effect(() => {
    let gone = false;
    const next = (queue: Menu[]) =>
      whenIdle(() => {
        const card = queue.shift();
        if (gone || !card) return;
        built.add(card);
        next(queue);
      });
    next(['places', 'go']);
    return () => (gone = true);
  });
  // (Browse's lists, kept built: hidden, they follow when the app is idle, not in every tap.)
  const placesView = resting(
    () => view,
    () => menu.shown === 'places',
  );
  /** The cards in the order they sit in the layer (each shows alone) */
  const CARDS: Menu[] = ['places', 'go', 'slot', 'cell'];
  /**
   * Browse opens to here, its card's top at the screen's middle (n16jmtsq: about half the screen
   * was wanted; before, its lists alone could take half). Pushed up, it follows the finger
   * (lib/mobile-nav/menu's `tall`). On a short screen (a phone on its side) at least 22rem high,
   * or it held its head and a row.
   */
  const HALF = 'max(50dvh, min(22rem, 100dvh - 1rem))';
  /** Browse: a view picked in the sidebar's column, through the card's pick (lit, then shown) */
  function browsePick(id: string) {
    const list = view.lists.some((l) => l.id === id) || id.startsWith('filter:');
    menu.pick(list ? `list:${id}` : `place:${id}`);
  }
  /** Browse: a dialog its rows' menus open, once the card has closed (and left its history entry) */
  function closeThen(run: () => void) {
    menu.closeMenu();
    void afterClose(run);
  }
  /** The desktop sidebar head's icon buttons (SidebarHead), thumb-sized */
  const headIcon =
    'text-muted-foreground hover:bg-sidebar-hover hover:text-sidebar-accent-foreground focus-ring relative flex size-11 shrink-0 items-center justify-center rounded-lg';
</script>

<!-- The sidebar's numbers (DueCount), when shown at all (Settings). -->
<!-- Lit (under the finger), still there in the item's own colour: hiding it moved the row. -->
{#snippet due(c: Due, lit = false)}
  {#if (c.late || c.today) && app.synced.showCounts.current}
    <span
      class={cn(
        'flex shrink-0 gap-1.5 text-xs',
        lit ? 'text-current opacity-80 *:text-current!' : 'text-muted-foreground',
      )}
    >
      <DueCount count={c} />
    </span>
  {/if}
{/snippet}

<!-- A card's item: the icon, its name, a section's open tasks. -->
{#snippet navItem(item: Item, height?: string, indent = false)}
  <!-- (Sections: no icon, they'd all be the same; one line, a long name cut with an ellipsis.) -->
  {@const plain = item.id.startsWith('section:')}
  <button
    type="button"
    role="menuitem"
    class={cn(
      'flex w-full shrink-0 items-center gap-2.5 rounded-xl px-2.5 text-left text-row transition-colors duration-(--motion-fade)',
      // (The place picker: a list a step in under its area, as in Browse)
      indent && 'ps-8',
      // (Regular, the one you're at medium, as the desktop sidebar; every row
      // medium was too heavy.)
      item.on && 'font-medium',
      height ?? (plain ? 'h-9' : 'h-11'),
      menu.hover === item.id || menu.picked === item.id
        ? 'bg-state text-state-foreground'
        : item.on && 'bg-accent',
      menu.picked === item.id && 'transition-none',
      // (Browse's row picker: what the pill has already, or nowhere for a tool to go)
      item.off && 'opacity-45',
    )}
    aria-disabled={item.off || undefined}
    aria-current={item.on ? (item.icon ? 'page' : 'location') : undefined}
    data-nav-item={item.id}
    data-testid={item.id.startsWith('place:')
      ? 'nav-place'
      : item.list || item.recent
        ? 'nav-recent'
        : item.task
          ? 'nav-recent-task'
          : item.icon
            ? `nav-${item.id}`
            : 'nav-section'}
    onclick={() => {
      // Tapped in an open menu: the slow way (a slide lets go on it instead, see menuUp).
      tips.slow('bar-slide');
      menu.pick(item.id);
    }}
  >
    {#if item.list}
      <ListIcon
        list={item.list}
        class={cn('size-5', item.list.inbox && !item.list.color && 'text-inbox')}
      />
    {:else if item.task}
      <!-- The list's own marks (TaskRow): the note mark, the checkbox with its priority. -->
      <span class="grid size-5 shrink-0 place-items-center">
        {#if item.task.kind === 'note'}
          <NoteMark priority={item.task.priority} aria-label={m.note()} />
        {:else}
          <TaskCheckbox
            mark
            checked={!!item.task.completedAt}
            cancelled={item.task.cancelled}
            class={cn(
              TASK_CHECKBOX,
              item.task.priority &&
                !item.task.completedAt &&
                `${priority(item.task.priority).border} ${priority(item.task.priority).fill}`,
            )}
          />
        {/if}
      </span>
    {:else if item.icon}
      <item.icon class={cn('size-5 shrink-0', menu.hover !== item.id && item.iconClass)} />
    {/if}
    <span
      class={cn(
        'min-w-0 flex-1 truncate',
        // (A done task's title greyed, as in the list.)
        item.task?.completedAt &&
          menu.hover !== item.id &&
          menu.picked !== item.id &&
          'text-muted-foreground',
      )}>{item.label}</span
    >
    {#if item.place}
      <span class="max-w-[35%] shrink-0 truncate text-xs font-normal opacity-60">{item.place}</span>
    {/if}
    {#if item.count !== undefined}
      <span class="shrink-0 text-xs tabular-nums opacity-60">{item.count}</span>
    {/if}
    {#if item.due}{@render due(item.due, menu.hover === item.id)}{/if}
    {#if item.badge}
      {@render badge(item.badge)}
    {/if}
  </button>
{/snippet}

<!-- Browse's Arrange: lists and areas moved in their own sheet (ArrangeSheet) -->
{#snippet arrangeButton(size: string)}
  <button
    type="button"
    class={cn(
      'text-muted-foreground hover:bg-sidebar-hover/60 hover:text-sidebar-accent-foreground active:bg-accent focus-ring flex shrink-0 items-center justify-center rounded-md',
      size,
    )}
    aria-label={m.places_arrange()}
    data-testid="switcher-arrange"
    onclick={() => {
      menu.closeMenu();
      onarrange();
    }}
  >
    <ArrowUpDown class={size === 'size-8' ? 'size-4' : 'size-5'} />
  </button>
{/snippet}

{#snippet badge(n: number)}
  <span
    class={cn(
      'bg-primary text-primary-foreground min-w-5 shrink-0 rounded-full px-1.5 text-center text-micro leading-5 font-semibold tabular-nums',
    )}
    data-testid="reminders-badge">{n > 99 ? '99+' : n}</span
  >
{/snippet}

{#snippet header(text: string, Icon?: Component<{ class?: string }>, space = 'pt-1.5 pb-0.5')}
  <div
    class={cn(
      'text-muted-foreground flex items-center gap-1.5 truncate px-2.5 text-xs font-semibold',
      space,
    )}
  >
    {#if Icon}<Icon class="size-3.5 shrink-0" />{/if}{text}
  </div>
{/snippet}

<!-- A place picker: a slot's (the pill) or a cell's (Browse's row) -->
{#snippet picker(title: string, rows: Item[], testid: string)}
  {@render header(title)}
  <div
    class="relative flex max-h-[50dvh] min-h-0 shrink! flex-col gap-px overflow-y-auto overscroll-contain [&>*]:shrink-0"
    data-nav-box
    data-testid={testid}
    {@attach scrollFade}
  >
    <!-- (views · filters · tools · areas and their lists, a hairline
         between the groups, lists a step in under their area) -->
    {#each rows as item, n (item.id)}
      {#if n && item.group !== rows[n - 1]?.group}
        <div class="border-border/70 mx-2.5 my-1 border-t" data-testid="nav-slot-rule"></div>
      {/if}
      {#if item.heading}
        {@render header(item.label)}
      {:else}
        {@render navItem(item, undefined, (item.depth ?? 0) > 0)}
      {/if}
    {/each}
  </div>
{/snippet}

{#snippet card(which: Menu)}
  {#if which === 'slot'}
    <!-- The slot bar: the places a slot can open, the one it opens lit. -->
    {@render picker(m.nav_slot_opens(), items.slotPickItems, 'nav-slot-box')}
  {:else if which === 'cell'}
    <!-- Browse's row: what a cell opens (Nothing first for a favourite), the one it opens lit;
         what another cell holds swaps the two. -->
    {@render picker(m.browse_cell_opens(), items.cellPickItems, 'nav-cell-box')}
  {:else if which === 'places'}
    <!-- The slot bar's Browse (Ovy1Kd6n): the desktop's sidebar, its own
         code (SidebarColumn) and look. Its head: you, the bell, Archive and Settings (the
         desktop's search, bell and clock); New task left out; Arrange where the desktop folds
         it; the tools by the thumb. Half the screen at first, pulled up nearly all of it. -->
    <div class="flex h-11 shrink-0 items-center gap-0.5 px-1.5" data-testid="browse-head">
      <NavUser head onopen={() => menu.pick('account')} />
      <span class="flex-1"></span>
      <button
        type="button"
        class={headIcon}
        aria-label={missed ? `${m.tool_updates()} (${missed})` : m.tool_updates()}
        aria-current={tool === 'updates' ? 'page' : undefined}
        data-testid="browse-updates"
        onclick={() => menu.pick('updates')}
      >
        <Bell class="size-5" />
        {#if missed}
          <span
            class="bg-primary text-primary-foreground rounded-pill absolute -top-0.5 -right-0.5 min-w-4 px-1 text-center text-tiny leading-4 font-semibold tabular-nums"
            >{missed > 99 ? '99+' : missed}</span
          >
        {/if}
      </button>
      <!-- Archive beside the bell (RDDu4kBq; was History): Completed, Won't do, Archived lists
           and Trash are its tabs. -->
      <button
        type="button"
        class={headIcon}
        aria-label={m.tool_history()}
        aria-current={tool === 'history' ? 'page' : undefined}
        data-testid="browse-history"
        onclick={() => menu.pick('history')}
      >
        <Archive class="size-5" />
      </button>
      <button
        type="button"
        class={headIcon}
        aria-label={m.settings_title()}
        data-testid="browse-settings"
        onclick={() => menu.pick('settings')}
      >
        <SettingsIcon class="size-5" />
      </button>
    </div>
    {#if assistantFlag.on()}
      <!-- The Assistant (RDDu4kBq, behind its flag) on top of Browse -->
      {#await browseAssistant.load() then BrowseAssistant}
        <BrowseAssistant onopen={() => menu.closeMenu()} />
      {/await}
    {/if}
    <div
      bind:this={menu.listsEl}
      class={cn(
        'flex min-h-0 shrink! flex-col',
        // (At first the card as a whole is capped, its top at the screen's middle: see the card's
        // max-height. Pulled up, the lists take more.)
        menu.tall && 'max-h-[68dvh]',
        // (A short fade at the lists' edges)
        '[--fade-size:1rem]',
      )}
      data-nav-box
      data-testid="all-lists-box"
    >
      <!-- Always the places, in every tool: which habits Habits shows is its header's Layers, as
           the calendar's. -->
      <SidebarColumn
        variant="browse"
        view={placesView.current}
        current={tool === 'tasks' ? current : ''}
        onselect={browsePick}
        onclose={() => menu.closeMenu()}
        oncreate={() => oncreate('list')}
        onnewarea={() => oncreate('area')}
        onnewfilter={() => oncreate('filter')}
        onnew={() => {
          menu.closeMenu();
          onnew();
        }}
        newAt="end"
        onedit={(l) => closeThen(() => (listActions.editing = l))}
        ondelete={listActions.trashList}
        onshare={(l) => closeThen(() => (listActions.sharing = l))}
        onarchive={listActions.archiveList}
        onmovearea={listActions.moveToArea}
        oneditfilter={(f) => closeThen(() => (listActions.editingFilter = f))}
        ondeletefilter={listActions.deleteFilter}
      >
        {#snippet foot()}{@render arrangeButton('size-8')}{/snippet}
      </SidebarColumn>
    </div>
    <!-- By the thumb, right over the pill's buttons: the tools the pill doesn't have and
         favourites (BrowseRow). New and Arrange are the lists' last rows: more room for the lists. -->
    <!-- Support Ensydo at the sidebar's bottom, as on the desktop (
         servers without billing, hidden by About's switch). -->
    <!-- Its foot: while Browse is dragged between half and tall it's held above the bar, over the
         lists' end (lib/mobile-nav/menu's footHeld), so it's opaque, the card's own fill. -->
    <div class="nav-foot flex shrink-0 flex-col gap-px" data-nav-foot>
      <div class="shrink-0 px-1.5 pt-1 empty:hidden"><SidebarSupport open={closeThen} /></div>
      <!-- (A hairline above the tools, 8 px under it, nothing below them; whole pixels, so the lists above rest on whole ones) -->
      <div class="border-border/70 mt-[4px] shrink-0 border-t px-1 pt-[8px] pb-0" data-nav-row>
        <BrowseRow {items} {menu} {surface} />
      </div>
    </div>
  {:else}
    {@render goToFloat()}
  {/if}
{/snippet}

<!-- The floating search's first step: recent searches, tasks and lists, the
     field at the foot by the thumb. Tapped again (the field, or Search on the bar), this part
     comes loose and rides the keyboard (FloatSearch), the same rows at the same place. -->
{#snippet goToFloat()}
  <div class="fs-card flex flex-col" data-fs-card>
    <SearchRecents
      {items}
      searches={recentSearches.current}
      lit={(id) => menu.hover === id || menu.picked === id}
      onitem={(item) => menu.pick(item.id)}
      onsearch={(q) => {
        recentSearches.next = q;
        menu.pick('search');
      }}
    />
    <button
      type="button"
      role="menuitem"
      class={cn(
        'fs-field text-row flex shrink-0 items-center gap-2.5 rounded-full ps-3 text-left transition-colors duration-(--motion-fade)',
        // (The field at the card's top)
        'order-first',
        menu.hover === 'search' || menu.picked === 'search'
          ? 'bg-primary text-primary-foreground'
          : 'bg-fill-quiet text-muted-foreground',
      )}
      data-nav-item="search"
      data-testid="nav-search"
      onclick={() => menu.pick('search')}
    >
      <Search class="size-5 shrink-0" />
      <span class="min-w-0 flex-1 truncate">{m.search_placeholder()}</span>
    </button>
  </div>
{/snippet}

<!-- The slot bar's Go to (Ovy1Kd6n): the search bar on top, then recent tasks and recent lists. -->

<!-- Go to (after four labs that didn't fit, then golab3's N3,
     "a compact layout"): three recent tasks, the lists you opened last, a window of this list's
     sections (about four, it scrolls; one line each), Inbox · Today · Upcoming on one line. -->

<!-- (Kept once a card was built, hidden while none shows: see `built`. Hidden by
     `content-visibility`, not `display: none`: the browser keeps no styles for what isn't
     displayed, so showing a card again worked out all its rows' styles anew in the tap, twice,
     20–25 ms each at 4×; hidden by `visibility`, every card was restyled at each change to the
     layer (yuIfXSys). Content hidden so is kept styled and laid out, left out of style updates,
     and isn't drawn, hit, focused or in the accessibility tree.) -->
{#if built.size}
  <div
    bind:this={menu.contentEl}
    class={cn(
      'pointer-events-none absolute left-1/2 flex flex-col gap-px overflow-hidden p-[round(0.375rem,1px)] will-change-transform [&>*]:shrink-0',
      !menu.shown && '[content-visibility:hidden]',
    )}
    style:width="{menu.cardW}px"
    style:margin-left="{menu.cardAt
      ? (surface.box.l - surface.box.r) / 2 - menu.cardAt.bar / 2 - menu.cardAt.dl
      : (surface.box.l - surface.box.r) / 2 - menu.cardW / 2}px"
    style:bottom="{surface.rowHeight}px"
    style:max-height="calc({menu.shown === 'places' && !menu.tall ? HALF : '100dvh - 1rem'} - {surface.rowHeight}px
    - max(var(--pill-bottom, 22px), calc(env(safe-area-inset-bottom) + 0.75rem)))"
    {@attach menu.swipeable}
  >
    <!-- The card's items in a layer that rides up with the card's top edge as it grows (and down
         as it shrinks), instead of the edge sweeping over items that stay
         put (lib/mobile-nav/menu's slideEl). -->
    <div
      bind:this={menu.slideEl}
      class="pointer-events-auto relative flex min-h-0 shrink! flex-col gap-px will-change-transform [&>*]:shrink-0"
      data-testid="nav-slide"
    >
      <!-- A sheet's grip: pulled down, the card closes like one (lib/mobile-nav/menu's swipe). -->
      <!-- (None on the search's card, the swipe down stays) -->
      <div
        class={cn('flex h-2.5 items-center justify-center', menu.shown === 'go' && 'hidden')}
        aria-hidden="true"
        data-testid="nav-grip"
      >
        <div class="bg-muted-foreground/30 h-1 w-10 rounded-full"></div>
      </div>
      {#each CARDS as which (which)}
        {#if built.has(which)}
          <!-- (Laid out as the layer itself; the others out of its flow, hidden. Only the card
               shown is a menu, with its name and test ID: the app looks for an open menu by its
               role, Escape for one.) -->
          {@const on = menu.shown === which}
          <div
            class={cn(
              'flex min-h-0 shrink! flex-col gap-px [&>*]:shrink-0',
              !on && 'absolute inset-x-0 top-0 [content-visibility:hidden]',
            )}
            data-nav-card={which}
            role={on ? 'menu' : undefined}
            aria-label={!on
              ? undefined
              : which === 'places'
                ? m.nav_browse()
                : which === 'go'
                  ? m.nav_go_to()
                  : which === 'cell'
                    ? m.browse_cell_opens()
                    : m.nav_slot_opens()}
            data-testid={on ? `nav-menu-${which}` : undefined}
          >
            {@render card(which)}
          </div>
        {/if}
      {/each}
    </div>
    <!-- Its lists' scrollbar, as a sheet's, at rest too: what's below the card's edge says so
         (7rhbe5tw, Cf39MnzJ). Only the card in sight's: the others' are hidden. -->
    {#if indicatorPart.current}
      <indicatorPart.current
        sheet={menu.contentEl ?? null}
        scroll="[data-nav-card] :is([data-nav-box], [data-slot=sidebar-content])"
      />
    {/if}
    <!-- While the card shrinks away its items take no tap. A cover, not `pointer-events` on the
         layer: inherited, each change restyled every element of the card (yuIfXSys). -->
    <div class="pointer-events-auto absolute inset-0" hidden={!menu.shown || !!menu.open}></div>
  </div>
{/if}

<style>
  .fs-card {
    gap: var(--fs-field-gap, 0.375rem);
    padding: calc(var(--fs-pad, 0.375rem) - round(0.375rem, 1px));
  }
  .fs-card .fs-field {
    height: var(--fs-field, 2.75rem);
  }
  /* (The card's fill, lib/mobile-nav/pill: held over the lists' end, it covers them) */
  .nav-foot {
    /* (Moved already at rest, by nothing: held while dragged, it then changes no stacking, and
       its buttons aren't painted again as the drag starts) */
    translate: 0 0;
    background: var(--pill-fill, var(--popover));
    /* (Down over the card's padding too: no row's end shows under it) */
    margin-bottom: calc(-1 * round(0.375rem, 1px));
    padding-bottom: round(0.375rem, 1px);
  }
</style>
