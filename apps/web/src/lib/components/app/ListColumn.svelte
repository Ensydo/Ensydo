<script lang="ts">
  import { NOTEBOOK_COLUMN_REM } from '#lib/islands.js';
  import { untrack } from 'svelte';
  import {
    beforeChrome,
    glideSheet,
    glideX,
    measureGlide,
    sheetEdges,
    type SheetEdges,
  } from '#lib/chrome-motion.svelte.js';
  import { listSwitching } from '#lib/list-switch.js';
  import { app } from '#lib/app.svelte.js';
  import { EASE, markViewLeaving, MOTION, reducedMotion } from '#lib/motion.svelte.js';
  import { LIST_WIDTHS } from '#lib/appearance.js';
  import { isTab } from '#lib/routes.js';
  import { boardHeaderScroll } from '#lib/workspace/board.svelte.js';
  import { headerAway } from '#lib/header-away.js';
  import { islandsLayout } from '#lib/islands-layout.svelte.js';
  import { settle } from '#lib/layout-settle.js';
  import { pullSearch, pullSearchOpens } from '#lib/pull-search.js';
  import { pullHints } from '#lib/pull-hints.js';
  import { guide } from '#lib/guide.svelte.js';
  import { slowed } from '#lib/animation-speed.js';
  import { m } from '#lib/i18n.js';
  import Search from '@lucide/svelte/icons/search';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { useSidebar } from '#lib/components/ui/sidebar/index.js';
  import MainPane from './MainPane.svelte';
  import PageHeader from './PageHeader.svelte';
  import Notices from './Notices.svelte';
  import TagFilterBar from './TagFilterBar.svelte';
  import ScrollIndicator from './ScrollIndicator.svelte';
  import ToTop from './ToTop.svelte';

  /** The list pane: the page header and the view below it. */
  const { data, shell, nav, board, addBar, model } = getWorkspace();
  const sidebar = useSidebar();

  /**
   * The sidebar folding or unfolding, the pane takes its new
   * width at once and glides from where its header's title was to where it is now.
   */
  let column = $state<HTMLElement>();
  /**
   * Pull down to search (iaCy6q3W; lib/pull-search.ts): on phones, in every view (zwPKuwNj: lists,
   * boards, Habits, the calendar, Updates, History) scrolled to its top; the peek hint a moment
   * after a view opens (lib/pull-hints.ts).
   */
  const pullOn = $derived(shell.phone);
  let pullEl = $state<HTMLElement>();
  /** After the list's own switch has settled (a peek during it would move a moving page) */
  const PEEK_AFTER_MS = 700;
  let guideRan = false;
  $effect(() => {
    const list = nav.current;
    // (Not in a session the guide for someone new ran in: one thing at a time, and Get started
    // follows it, X6hx668Y.)
    if (guide.beat) guideRan = true;
    if (!pullOn || !list || guideRan) return;
    const timer = setTimeout(() => untrack(() => pullHints.opened(list)), slowed(PEEK_AFTER_MS));
    return () => clearTimeout(timer);
  });
  let was: number | null = null;
  const anchor = () => column?.querySelector('h1') ?? column;
  /** The title measured: another one after the change is another page (a tool switch). (Its
   *  text: the <h1> stays the same element, and the view has changed already when it's measured.) */
  let titleWas: string | null = null;
  // Measured as the sidebar is about to fold (MainApp), before anything moved.
  // The header's parts glide on their own, on top of the pane's glide: on a board, its buttons
  // stay at the right edge while the title moves.
  let header: ReturnType<typeof measureGlide> | null = null;
  // The card the pane is drawn on: its edge moves with the sidebar.
  const surface = () => column?.closest<HTMLElement>('[data-slot=sidebar-inset]') ?? null;
  let surfaceWas: number | null = null;
  /** The sheet under the list as drawn (its edges glide with the sidebar's, glideSheet) */
  let sheetWas: SheetEdges | null = null;
  /** The task panel beside it (its width follows the pane's: a fold changes it, b67UPNpV) */
  const panelOf = (card: HTMLElement | null) =>
    card?.querySelector<HTMLElement>(':scope > [data-testid=detail-panel]:not([inert])') ?? null;
  let panelWas: number | null = null;
  /** The islands' column before the sidebar folded or came out */
  let columnWas: number | null = null;
  $effect(() =>
    beforeChrome('sidebar', () => {
      columnWas = islandsLayout.column;
      const a = anchor();
      titleWas = a?.textContent ?? null;
      was = a?.getBoundingClientRect().left ?? null;
      const card = surface();
      surfaceWas = card?.getBoundingClientRect().left ?? null;
      sheetWas = card ? sheetEdges(card) : null;
      panelWas = panelOf(card)?.getBoundingClientRect().left ?? null;
      const h = column?.querySelector('header');
      header = h ? measureGlide(h.children) : null;
    }),
  );
  $effect(() => {
    // (Out or away, whichever way: folded, or with another tool than Tasks.)
    void sidebar.open;
    const at = was;
    was = null;
    const el = column;
    const a = anchor();
    if (at === null || !el || !a || reducedMotion()) return;
    const parts = header;
    header = null;
    const edgeWas = surfaceWas;
    surfaceWas = null;
    const sheet = sheetWas;
    sheetWas = null;
    const besideWas = panelWas;
    panelWas = null;
    const options = { duration: MOTION.panel, easing: EASE.inOut };
    const same = titleWas === a.textContent;
    titleWas = null;
    const colWas = columnWas;
    columnWas = null;
    // The islands' layout (BOuZt1bm): the islands lay the list out anew (lib/islands.ts). It
    // follows the island's edge (folded, the window's left: mF7LUQBz), gliding from
    // its column's old place with the island's own slide. Not the pane's glide from where its
    // edge was: that slid the new page in from under the island.
    // (Laid out now, before the frame paints: a frame with the pane at its new place in the
    // window's flow and the column's padding not yet followed put it 200 px off.)
    const card = surface();
    /** The sheet's edges, and the panel's edge beside it, with the sidebar's */
    const sheets = () =>
      untrack(() => {
        // The panel's width follows the pane's, from its ResizeObserver a frame later: the
        // panel took its new width there, past its edge's glide (MainApp paneWidth)
        if (card) {
          shell.paneWidth = card.clientWidth;
          card.style.setProperty('--detail-w', `${shell.detailWidth}px`);
        }
        if (card && sheet) glideSheet(card, sheet, options);
        const beside = panelOf(card);
        if (beside && besideWas !== null) glideX(beside, beside, besideWas, options);
      });
    if (untrack(() => islandsLayout.centred)) {
      settle();
      sheets();
      const now = untrack(() => islandsLayout.column);
      if (colWas !== null && now !== null && Math.abs(colWas - now) >= 0.5)
        glideX(el, a, a.getBoundingClientRect().left + colWas - now, options);
      return;
    }
    untrack(() => {
      sheets();
      // Another page came with it (Habits ↔ Tasks): it glides with the pane's edge. From where
      // the old page's title was, Upcoming (centred) came from Habits' (at the left) and slid
      // 365 px across under a 240 px column (WyIEcUxi).
      if (same) glideX(el, a, at, options);
      else if (card && edgeWas !== null) glideX(el, card, edgeWas, options);
      // (Measured with the pane's glide on them: what's left is their own way. Not another
      // page's: its header's parts were the old page's.)
      if (same) parts?.(options);
    });
  });

  /**
   * Another list (or smart view, tag, saved filter) shown: the old one goes at once and the new
   * one fades in (lib/list-switch.ts). Tools and the Archive's tabs change at once, and Back and
   * Forward nudge instead (docs/motion.md, rule 2).
   */
  const switches = (v: string | undefined): v is string =>
    !!v && !['habits', 'calendar'].includes(v) && !isTab(v);
  let shown: string | undefined;
  let playSwitch: (() => void) | undefined;
  $effect.pre(() => {
    // (Nor during a new device's first sync: its status stands in for the view, MainPane.)
    const v = data.loaded && !(app.firstSync && !app.syncedOnce) ? nav.current : undefined;
    untrack(() => {
      const was = shown;
      shown = v;
      playSwitch = undefined;
      if (column && v !== was) markViewLeaving(column);
      // Its rows come in two goes, the first screen first (data.firstRows).
      // Also the first view after a first sync: the batches began with the first paint and ended,
      // no list there yet, and its rows came all in one frame (xDzlhfj8). At a start with data the
      // batches are still to come, and this does nothing.
      if (v !== undefined && v !== was) data.opened();
      if (column && v !== was && switches(was) && switches(v) && !nav.historyMove)
        playSwitch = listSwitching(column);
    });
  });
  $effect(() => {
    void nav.current;
    const play = playSwitch;
    playSwitch = undefined;
    play?.();
  });

  /**
   * Phones: the header steps aside while a new task's card in a list needs its room (qqQIPupP,
   * reNbgr67; lib/header-away.ts). While there's
   * room, the list's name stays. Closing, it comes back before the update that lays the card out.
   */
  const away = $derived(
    shell.phone &&
      !nav.board &&
      !!addBar.newCard &&
      !addBar.newCard.floating &&
      addBar.newCardCrowded,
  );
  let pageTop = $state<HTMLElement>();
  let aside: ReturnType<typeof headerAway> | null = null;
  $effect(() => {
    if (!pageTop) return;
    const a = headerAway(pageTop);
    aside = a;
    return () => {
      a.destroy();
      if (aside === a) aside = null;
    };
  });
  $effect.pre(() => {
    const on = away;
    untrack(() => aside?.set(on));
  });
</script>

<!-- Over a board, its header scrolls it sideways too. -->
<div
  bind:this={column}
  data-list-pane
  {@attach nav.board && boardHeaderScroll(() => board.boardEl)}
  {@attach (pane: HTMLElement) =>
    pullSearch(pane, {
      enabled: () => pullOn,
      indicator: () => pullEl,
      open: () => {
        pullHints.pulled();
        pullSearchOpens.current?.();
      },
    })}
  data-list-width={model.width}
  data-list-align={model.align}
  data-notebook={shell.notebook || undefined}
  data-rd-notebook={nav.bookLayout || undefined}
  style:--list-w={shell.notebook
    ? `${NOTEBOOK_COLUMN_REM}rem`
    : (LIST_WIDTHS[model.width] ?? '100%')}
  class={[
    'relative flex min-h-0 min-w-0 flex-1 flex-col',
    // Back and Forward nudge it aside (motion historyNudge).
    '[view-transition-name:list-page]',
    // The column spans the pane, so the wheel and scrollbar work anywhere; the content stays
    // --list-w wide (View options › Width) through the padding (--g), which each scroller and
    // the header use.
    // (Start and end apart: --gs and --ge, which fall back to --g. The islands' layout sets
    // them, lib/islands.ts, BOuZt1bm, gjwzs0xU; it reads the width from data-list-width.)
    // Beside the details card too: the list keeps its width and moves over, so its lines don't
    // wrap anew as the card comes and goes.
    (shell.centered || (shell.cardShown && !nav.board)) &&
      'md:[--g:calc(max(0px,(100%-var(--list-w))/2)+0.5rem)]',
    // A board's header and filters start where its columns' headings and cards do (inside the
    // column's padding), when it's scrolled all the way left.
    // (No scrollbar gutter to make up for there: --sb, routes/layout.css.)
    nav.board && 'md:[--g:0.75rem] md:[--sb:0px]',
    // The details card floats at the right: a list ends beside it; a board runs on underneath,
    // its header (and the room after its last column, --r) kept clear of it.
    shell.cardShown &&
      !nav.board &&
      nav.current !== 'calendar' &&
      'me-[calc(var(--detail-w)+1.5rem)]',
    // The calendar ends where its sheet does, before the panel (redesign.css, EZlaoHxc)
    shell.calendarPanel && 'me-[calc(var(--detail-w)+var(--island-inset,1.5rem))]',
    shell.cardShown && nav.board && '[--r:calc(var(--detail-w)+1.5rem)]',
  ]}
>
  <!-- What's above the list, stepping aside on phones while a card takes the screen (`away`). -->
  <div bind:this={pageTop} class="flex shrink-0 flex-col" data-page-top>
    <!-- The calendar's month name is its heading (CalendarPage's toolbar). -->
    {#if nav.current !== 'calendar'}<PageHeader />{/if}
    <Notices />
    <!-- A list has it below its description, in the scroller (ListView, SectionListView), and so
         do views of tasks (SmartView, CompletedView; BOuZt1bm: laid out as lists); a board keeps
         its description in the header, so the bar follows it there. -->
    {#if nav.board || !(model.configurable || nav.current === 'completed' || nav.current === 'wontdo' || nav.current === 'week')}<TagFilterBar
      />{/if}
  </div>
  {#if pullOn}
    <!-- What the pull draws (pull-search.ts moves its `data-pull-*` parts): the page dims, a
         field drops in from above the top edge -->
    <div
      bind:this={pullEl}
      aria-hidden="true"
      data-pull-search
      class="pointer-events-none absolute inset-x-0 top-0 z-10"
    >
      <div data-pull-dim class="bg-scrim fixed inset-0 opacity-0"></div>
      <div
        data-pull-field
        class="text-row text-muted-foreground island-surface absolute inset-x-3 top-[calc(env(safe-area-inset-top)+0.5rem)] flex h-11 items-center gap-2.5 rounded-full ps-3 opacity-0"
      >
        <Search class="size-5 shrink-0" />
        <span class="min-w-0 flex-1 truncate">{m.search_placeholder()}</span>
      </div>
    </div>
  {/if}
  <MainPane />
  <!-- Not in the calendar: its hours open scrolled to the morning, and "the top" is midnight;
       Today brings it back (JzEIUm07). "To the bottom" not on a board either: its columns scroll. -->
  {#if nav.current !== 'calendar'}<ToTop bottom={!nav.board} />{/if}
  <!-- Phones: a thin scrollbar while the view scrolls (YfRgQ4nY). -->
  {#if !nav.board}<ScrollIndicator />{/if}
</div>
