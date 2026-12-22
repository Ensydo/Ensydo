<script module lang="ts">
  import { SHEET_NOTE } from '#lib/sheet.js';
  import { part } from '#lib/lazy.svelte.js';
  import { newListAreas } from '#lib/areas.svelte.js';
  // From the start: it learns the window's height without a keyboard, and where the keyboard
  // ends, from every resize. Loaded first with a lazy part (the floating new task's card), it
  // took a keyboard already up for the screen's height and never remembered it
  // (floating-card-keyboard.spec; lib/motion/measure imported it here before the motion runtime).
  import '#lib/keyboard.svelte.js';

  // Not on the first screen: loaded when first opened, or once the browser is idle after it.
  const filterEditorPart = part(() => import('./FilterEditor.svelte'));
  const listEditorPart = part(() => import('./ListEditor.svelte'));
  /** Files dragged onto the app (kRyyv2ka) */
  const fileDropPart = part(() => import('./FileDrop.svelte'));
  // The Assistant (RDDu4kBq, behind its flag): Ctrl/⌘+J and its panel where the task panel's
  // place has no room, loaded once the flag is on
  const assistantPart = part(() => import('#lib/assistant/AssistantPanel.svelte'));
  const tagRenameDialogPart = part(() => import('./TagRenameDialog.svelte'));
  const imageEditorPart = part(() => import('./ImageEditor.svelte'));
  // Excalidraw itself is loaded by the editor when it opens (XHNK3oSe).
  const drawingEditorPart = part(() => import('./DrawingEditor.svelte'));
  // Opened from the keyboard, so first in the idle prefetch (oLwhlMyZ).
  const searchDialogPart = part(() => import('./SearchDialog.svelte'), { first: true });
  const settingsPart = part(() => import('./Settings.svelte'), { first: true });
  const shortcutsDialogPart = part(() => import('./ShortcutsDialog.svelte'));
  const shareDialogPart = part(() => import('./ShareDialog.svelte'));
  const syncNeededPart = part(() => import('./SyncNeededSheet.svelte'));
  const leaveListDialogPart = part(() => import('./LeaveListDialog.svelte'));
  const recoveryCheckDialogPart = part(() => import('./RecoveryCheckDialog.svelte'));
  const trashListDialogPart = part(() => import('./TrashListDialog.svelte'));
  const areaMoveDialogPart = part(() => import('./AreaMoveDialog.svelte'));
  const areaArchiveDialogPart = part(() => import('./AreaArchiveDialog.svelte'));
  const wontDoDialogPart = part(() => import('./WontDoDialog.svelte'));
  const feedbackSheetPart = part(() => import('./feedback/FeedbackSheet.svelte'));
</script>

<script lang="ts">
  import { assistantFlag } from '#lib/dev-flags.svelte.js';
  import { chromeChanging } from '#lib/chrome-motion.svelte.js';
  import { DONE_SECTION, tabTitle } from '#lib/workspace/views.js';
  import { headed } from '#lib/arrange.js';
  import { tick, untrack } from 'svelte';
  import { native } from '#lib/native/bridge.js';
  import { app } from '#lib/app.svelte.js';
  import { sendFeedback } from '#lib/send-feedback.svelte.js';
  import EventSheet from './EventSheet.svelte';
  import * as Sheet from '#lib/components/ui/sheet/index.js';
  import * as SidebarUI from '#lib/components/ui/sidebar/index.js';
  import { m } from '#lib/i18n.js';
  import { usedColors } from '#lib/lists.js';
  import { prefs } from '#lib/prefs.svelte.js';
  import { sidebarWidth } from '#lib/sidebar-width.js';
  import { sectionGroups, type Task } from '#lib/tasks.js';
  import { prepareListsLater } from '#lib/search-warm.js';

  /** How long after the tasks change search's warm-up waits (X5I8Y5Dw) */
  const SEARCH_WARM_AFTER_MS = 2000;
  /** And after each tap or key while it runs: what that shows is over by then */
  const SEARCH_WARM_QUIET_MS = 1500;
  import type { Place } from '#lib/new-task.js';
  import type { NewCard } from '#lib/workspace/add-bar.svelte.js';
  import { ui } from '#lib/ui.svelte.js';
  import { sectionInSight } from '#lib/workspace/actions.svelte.js';
  import { provideWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { TOOL_SWITCH_MS } from '#lib/workspace/shell.svelte.js';
  import BottomSheet from './BottomSheet.svelte';
  import DetailCard from './DetailCard.svelte';
  import Guard from './Guard.svelte';
  import HabitLayer from './HabitLayer.svelte';
  import DragCancel from './DragCancel.svelte';
  import QuickEdit from './QuickEdit.svelte';
  import FloatCards from './FloatCards.svelte';
  import ListColumn from './ListColumn.svelte';
  import { keyboardOnFocus, primeKeyboard } from '#lib/keyboard.svelte.js';
  import MobileNav from './MobileNav.svelte';
  import NewTaskCard from './NewTaskCard.svelte';
  import FloatNewCards from './FloatNewCards.svelte';
  import TaskLinkPeek from './TaskLinkPeek.svelte';
  import QuickAddSheet from './QuickAddSheet.svelte';
  import AttachSourceSheet from './AttachSourceSheet.svelte';
  import { imageEditor } from '#lib/image-editor.svelte.js';
  import { drawingEditor } from '#lib/drawing/editor.svelte.js';
  import { isNative } from '#lib/native/platform.js';
  import AccountSheet from './AccountSheet.svelte';
  import PasskeyStep from './PasskeyStep.svelte';
  import ActivityWatch from './ActivityWatch.svelte';
  import ActivityCard from './ActivityCard.svelte';
  import AppSidebar from './Sidebar.svelte';
  import SidebarHandle from './SidebarHandle.svelte';
  import TaskDetailPane from './TaskDetailPane.svelte';
  import WarmCard from './WarmCard.svelte';
  import TaskMenu from './TaskMenu.svelte';
  import RowMetaMenu from './RowMetaMenu.svelte';
  import WindowShortcuts from './WindowShortcuts.svelte';
  import UndoDock from './UndoDock.svelte';
  import TipBubble from './TipBubble.svelte';
  import GetStartedHost from './GetStartedHost.svelte';
  import { getStarted } from '#lib/get-started.svelte.js';
  import { guide } from '#lib/guide.svelte.js';
  import { tips } from '#lib/tips.svelte.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import { afterClose } from '#lib/back.svelte.js';
  import Lazy from './Lazy.svelte';
  import { syncFlow } from '#lib/sync-flow.svelte.js';
  import { mod, tip } from '#lib/tip.js';
  import PanelLeftOpen from '@lucide/svelte/icons/panel-left-open';
  import { calendarColumn as calendarCol } from '#lib/calendar-range.svelte.js';
  import { prefetchParts } from '#lib/lazy.svelte.js';
  import { askUi } from '#lib/ai/ask-ui.svelte.js';
  import { STRIP, trackBoardUnder } from '#lib/redesign-shell.svelte.js';

  const ws = provideWorkspace();

  /**
   * The guide (X6hx668Y) begins here on a fresh account (no task yet, anywhere, the guide never
   * ran), so its empty Inbox is the first thing drawn. Its bubble loads only when it has something
   * to show, so an account past it doesn't pay for it on every start: a beat kept on this device
   * (or a restart from Settings › Help), or week-1 offers left. Once loaded it stays.
   */
  let guideLoaded = $state(false);
  $effect(() => {
    const facts = getStarted.ready ? getStarted.facts : null;
    const done = app.synced.started.current.done;
    if (facts && !facts.tasks && !done.task && !done.guide) untrack(() => guide.begin());
  });
  $effect(() => {
    if (!guideLoaded && (guide.state || guide.offersLeft)) guideLoaded = true;
  });
  const { data, nav, model, sel, shell, act, lists, addBar, reminders, habits } = ws;
  /**
   * Phones, a view of tasks from several lists (Today, Upcoming…): its groups with a heading, and
   * Completed while it's a section at the end, for the jump menu (uiGXiAgG; TaskGroups,
   * DoneSection and a board's BoardColumn mark where each starts)
   */
  const smartJumpGroups = $derived(
    shell.phone
      ? [
          ...ws.drag.shownTaskGroups.flatMap((g) =>
            headed(g) ? [{ id: g.key, name: g.label, count: g.tasks.length }] : [],
          ),
          ...(model.doneMode === 'section' && model.viewDone?.length
            ? [{ id: DONE_SECTION, name: m.view_completed(), count: model.viewDone.length }]
            : []),
        ]
      : [],
  );
  // The tab's title goes back to plain "Ensydo" when the app goes (Akd5Hdly): Svelte leaves it.
  $effect(() => () => {
    document.title = 'Ensydo';
  });
  // The rest of the app once the first screen is drawn (lib/lazy.svelte.ts).
  $effect(() => {
    if (data.loaded) prefetchParts();
  });
  // Search by meaning (n232y15P): loaded after the first screen; it follows its setting and the
  // account's database itself.
  $effect(() => {
    if (!data.loaded) return;
    let stop: (() => void) | undefined;
    let gone = false;
    void import('#lib/meaning/meaning.svelte.js').then((mod) => {
      if (!gone) stop = mod.followMeaning(ws);
    });
    return () => {
      gone = true;
      stop?.();
    };
  });
  // Ask (cNWkU9Bm, behind Ask's flag): loaded when first opened, then kept so it
  // can close with its slide and keep its conversation.
  let askCode = $state<Promise<typeof import('./AskSheet.svelte')> | null>(null);
  $effect(() => {
    if (askUi.open && !askCode) askCode = import('./AskSheet.svelte');
  });
  // One-time tips count this start (tips.svelte.ts: none in the first).
  tips.start();
  const { selected } = $derived(sel);
  const { phone } = $derived(shell);

  /**
   * Desktop: the sidebar (its head has the tools, since the rail went into it) stays
   * in every tool. The calendar has its own in it (a small month and what shows), folded or out by
   * a setting of its own.
   */
  const calendarColumn = $derived(nav.tool === 'calendar' && shell.mdUp);
  const sidebarPref = $derived(calendarColumn ? calendarCol : prefs.sidebarOpen);
  /**
   * Desktop: the task panel holds a board's task (or a new one's), and the board's sheet ends
   * before it (redesign.css). Nothing shades the board: the panel is a sheet of its own beside it
   * (Z7qUYCV7; it was shaded, PageRecede, MST5iRZh).
   */
  const boardPanel = $derived(
    shell.mdUp &&
      shell.cardShown &&
      nav.board &&
      (!!sel.selected || shell.draftPanel || shell.assistantPane),
  );
  /**
   * Desktop: the sidebar is out. However that changes (its fold button, Ctrl/⌘+\, or the
   * calendar with its own setting), what glides with it measures itself first, before the
   * layout changes (ListColumn). Measured in the fold button's setter only, Habits → Tasks
   * snapped the list pane to its place and only the sidebar's inside slid (hr8Ym8Yn).
   */
  const sidebarOut = $derived(shell.mdUp && sidebarPref.current);
  /** Desktop: the sidebar's width (its edge drags: SidebarHandle), this device's */
  let sidebarW = $state(sidebarWidth(prefs.sidebarWidth.current));
  let sidebarDragging = $state(false);
  // The tool changing, before the page updates: the details panel's coming and going sees it
  // (DetailCard: no slide for a page switch)
  // The page's own glides (its sheet's edge, its colour) don't run for it either: a tool's page
  // just shows (redesign.css, html[data-tool-switch])
  $effect.pre(() => {
    void nav.tool;
    shell.toolSwitchedAt = performance.now();
    const html = document.documentElement;
    html.dataset.toolSwitch = '';
    const done = setTimeout(() => delete html.dataset.toolSwitch, TOOL_SWITCH_MS);
    return () => {
      clearTimeout(done);
      // (Gone with the app, say logged out: the page's motion comes back)
      delete html.dataset.toolSwitch;
    };
  });
  let sidebarOutBefore: { out: boolean; md: boolean } | null = null;
  $effect.pre(() => {
    const now = { out: sidebarOut, md: shell.mdUp };
    const was = sidebarOutBefore;
    sidebarOutBefore = now;
    // (Not when the window crosses to a phone's width: the layout changes as a whole there.)
    if (was && was.md && now.md && was.out !== now.out) chromeChanging('sidebar');
  });

  /** Tasks are picked: the bottom bar is the batch bar (MobileNav) */
  const picking = $derived(sel.picked.size > 0);
  /**
   * Phones, a task open in place (the bar stepped aside): the line a note without Undo sits right
   * above (iDcuiHdM; Undo itself waits for the bar's pill, c1iH8zyZ). Right under a card with room below it, else over its bottom, above its bottom row.
   * The same over the task sheet, which covers the bar's pill (zh0FfGks): above its bottom row.
   */
  let cardRow = $state<number | null>(null);
  /** Phones: a sheet over the task sheet (the note above the task sheet's row would cover it) */
  let sheetCovered = $state(false);
  $effect(() => {
    const note = phone && !!feedback.shown && !feedback.shown.undo;
    const away = note && feedback.phoneNav.away;
    const inSheet = note && !away && feedback.phoneNav.sheet;
    if (!away && !inSheet) {
      cardRow = null;
      sheetCovered = false;
      return;
    }
    // (Every frame while it shows: the card moves meanwhile, a row added above it, its own
    // growing; the sheet slides and is pulled. Reads only.)
    let frame = requestAnimationFrame(function measure() {
      let line: number | null = null;
      let covered = false;
      if (away) {
        const card = document.querySelector('[data-place-card]:not([data-closing])');
        const save = card?.querySelector('[data-testid=detail-save]');
        if (card && save) {
          // (Undo's height and the room around it.)
          const under = card.getBoundingClientRect().bottom + 8 + 56 + 8;
          line = under + 24 <= innerHeight ? under : save.getBoundingClientRect().top - 6;
        }
      } else {
        const sheets = [...document.querySelectorAll('[data-sheet]')];
        const sheet = sheets.find((s) => s.matches('[data-testid=task-sheet]'));
        const save = sheet?.querySelector('[data-testid=detail-save]');
        if (sheet && save) line = save.getBoundingClientRect().top - 6;
        covered = !!sheet && sheets.at(-1) !== sheet;
      }
      if (line !== null) line = Math.round(line);
      if (line !== cardRow) cardRow = line;
      if (covered !== sheetCovered) sheetCovered = covered;
      frame = requestAnimationFrame(measure);
    });
    return () => cancelAnimationFrame(frame);
  });

  /** The task sheet on phones is pulled all the way up (else half open). */
  let sheetFull = $state(false);
  /** What the task sheet shows: the selected task, and the last one while it slides away. */
  let sheetTask = $state.raw<Task | null>(null);
  /** Phones: the task sheet is up (not while the task is open in place in the list) */
  const sheetOpen = $derived(!!selected && !shell.floatCard);
  $effect(() => {
    if (selected && sheetOpen) sheetTask = selected;
  });
  // The sheet covers the bar, and the Undo at its pill's end with it: the sheet shows its own.
  $effect(() => {
    feedback.phoneNav.sheet = phone && sheetOpen;
    return () => (feedback.phoneNav.sheet = false);
  });
  // Enlarged from in place (⤢): straight to the whole screen.
  $effect(() => {
    if (sheetOpen && shell.expandedId === selected?.id) sheetFull = true;
  });
  // Closed (Escape, a press beside it), the floating card or panel lets go of the focus while it
  // fades out: keys typed right after (N…) would still go into its fields, and be saved.
  $effect(() => {
    if (selected) return;
    const el = document.activeElement;
    if (el instanceof HTMLElement && el.closest('[data-float-card],[data-testid=detail-panel]'))
      el.blur();
  });

  /**
   * The list pane's width, for the details card's widest size: read at once too, before the
   * first paint (the observer's first answer came a frame late, so on a desktop's load the card
   * was drawn at its narrowest, then a third of the pane, and the list beside it jumped 96 px
   * aside, BFgYhAQH)
   */
  function paneWidth(el: HTMLElement) {
    shell.paneWidth = el.clientWidth;
    const ro = new ResizeObserver(() => (shell.paneWidth = el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }

  /**
   * Phones' +: a new task where it goes (`place`, else the top of the list; `listId`: another
   * list than the one shown). Written in a card there (Inline in Settings), else in a sheet.
   */
  /** `kind` note: a new note, always in a card (the quick-add sheet writes tasks only) */
  function quickAdd(
    place: Place | null,
    listId: string | null,
    kind?: 'note',
    /** The view's group it's written in (+ dropped beside a task: AddBar.dropPlace) */
    group?: NewCard['group'] | null,
  ) {
    // (1Gbh2nbZ) A notebook and the Notes view make notes, in a card.
    if ((nav.notesOnly || (!!listId && nav.isNotebook(listId))) && !kind) kind = 'note';
    if (kind || prefs.phoneDetails.current === 'inline') {
      void addBar.openNewCardNear(place, listId, kind, group);
      return;
    }
    shell.quickPlace = place;
    shell.quickList = listId;
    shell.quickDue = group ? group.due : undefined;
    shell.quickDraft = null;
    shell.quickAdd = true;
  }

  /** Phones' + in the bottom bar (and the header +'s Task): in Habits a habit, else a new task. */
  function phoneAdd() {
    if (nav.tool === 'habits') {
      habits.create(habits.pageList);
      return;
    }
    const at = nav.list ? sectionInSight() : null;
    quickAdd(at ? { section: at.section } : null, at?.listId ?? null);
  }
  $effect(() => {
    shell.phoneAdd = phoneAdd;
    return () => {
      if (shell.phoneAdd === phoneAdd) shell.phoneAdd = null;
    };
  });

  // Search's text folded ahead in idle moments, a while after the tasks last changed: the first
  // letter typed into search needn't fold every task (X5I8Y5Dw). Unchanged lists keep their
  // arrays and are skipped, so after a sync or a check only the lists it changed are walked
  // (fQ0FOJLl). (The list is built in its first piece: 20 000 tasks are a few ms, xFxHrKkQ.)
  $effect(() => {
    const lists = data.view.lists;
    return prepareListsLater(
      () => lists.flatMap((l) => [l.open, l.done]),
      SEARCH_WARM_AFTER_MS,
      SEARCH_WARM_QUIET_MS,
    );
  });

  // The tasks' link codes (data.view.links) built ahead, right after the frame the account's data
  // first shows in, not in the tap that opens a task: its URL asks for them, and building them for
  // a 20k-task account took ~36 ms of the first open's frame on an Android emulator (VumdnOAA). Not
  // in an idle moment: a tap right after the start came first, and the hot-path guard failed e2e on
  // it (qG079enN). Nor between a key typed right then and its frame (ASzexEQa): `betweenInputs`,
  // loaded here, not in the start. Once: the view keeps the index up to date task by task after
  // that (hcelZL42).
  const linkIndex = $derived(data.view.links);
  $effect(() => {
    if (!data.loaded) return;
    const links = linkIndex;
    let stop: (() => void) | undefined;
    let gone = false;
    void import('#lib/between-inputs.js').then((m) => {
      if (!gone) stop = m.betweenInputs(() => links.listOf(''));
    });
    return () => {
      gone = true;
      stop?.();
    };
  });

  // The Android app's quick add, "Open in the app", and what a link to /share brought: its draft
  // in the quick-add sheet, or on a wide screen a card in the middle, once the lists are there (on
  // a cold start it comes before them).
  $effect(() => {
    const draft = app.nativeDraft;
    const inbox = data.view.inbox?.id;
    if (!draft || !inbox) return;
    app.nativeDraft = null;
    // Menus, sheets and dialogs open from before close first.
    untrack(() =>
      nav.fromOutside(() => {
        if (!shell.phone) {
          const how = { floating: true, centered: true, listId: draft.listId ?? inbox };
          addBar.openNewCard({ section: null, draft }, how);
          return;
        }
        shell.quickPlace = null;
        shell.quickList = draft.listId ?? null;
        shell.quickDue = undefined;
        shell.quickDraft = draft;
        shell.quickAdd = true;
      }),
    );
  });
  $effect(() => {
    if (!shell.quickAdd) shell.quickDraft = null;
  });
  // The Android app's "Add to Inbox" shortcut: the Inbox, with a new task's card at its top, in
  // place (once the start's view is settled: on a cold start it comes before it).
  $effect(() => {
    const inbox = data.view.inbox?.id;
    if (!app.nativeAddToInbox || !inbox || !nav.settled) return;
    app.nativeAddToInbox = false;
    untrack(() =>
      nav.fromOutside(() => {
        shell.quickAdd = false;
        nav.show(inbox);
        void tick().then(() => {
          addBar.openNewCard({ section: null });
          // Android leaves the keyboard down for a focus without a tap (and before the app's
          // window has focus back): the app raises it.
          void tick().then(() => native.plugin?.showKeyboard());
        });
      }),
    );
  });

  // Feedback waiting in the outbox goes; replies are asked for while a thread is open (at most
  // every 6 hours). Nothing at all for someone who never sent feedback.
  $effect(() => untrack(() => sendFeedback.start()));

  // The desktop shell: a board slid under the sidebar draws it back to its icons
  // (lib/redesign-shell.svelte.ts)
  let boardUnder: ReturnType<typeof trackBoardUnder> | null = null;
  $effect(() => {
    const t = (boardUnder = trackBoardUnder(document));
    return () => {
      t.stop();
      boardUnder = null;
    };
  });
  $effect(() => {
    if (!boardUnder) return;
    // (Another view, or the same list as a board no more: no scroll tells it the board went)
    void nav.current;
    void nav.board;
    void tick().then(() => boardUnder?.check());
  });
</script>

<!-- The tab's title (back to "Ensydo" once the app is gone: locked, logged out): "Ensydo", plus a built-in view's name, never a list's (Akd5Hdly) -->
<svelte:head>
  <title>{tabTitle(nav.current, data.view.inbox?.id, ui.settings)}</title>
</svelte:head>

<!-- Layout: the sidebar (its head has the tools), then the list with its task open in place (D)
     or in the side panel. -->
<SidebarUI.Provider
  class="md:bg-sidebar h-dvh overflow-hidden pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]"
  style="--sidebar-width: {sidebarW}px;"
  bind:open={() => sidebarPref.current, (v) => (sidebarPref.current = v)}
>
  <Guard where="sidebar">
    <AppSidebar
      calendar={calendarColumn}
      view={data.view}
      current={nav.current ?? ''}
      onselect={nav.show}
      oncreate={() => {
        // Phones: the sheet's name field gets the keyboard (it must open within the tap, except in
        // the app: there the sheet focuses it once it has slid in).
        if (shell.phone && !keyboardOnFocus) primeKeyboard();
        lists.creating = true;
      }}
      onedit={(l) => (lists.editing = l)}
      onnewfilter={() => (lists.creatingFilter = true)}
      oneditfilter={(f) => (lists.editingFilter = f)}
      ondeletefilter={lists.deleteFilter}
      ondelete={lists.trashList}
      onshare={(l) => (lists.sharing = l)}
      onarchive={lists.archiveList}
      onnewarea={() => {
        if (shell.phone && !keyboardOnFocus) primeKeyboard();
        lists.creatingArea = true;
        lists.creating = true;
      }}
      onmovearea={lists.moveToArea}
    />
  </Guard>
  <!-- (After the sidebar, so Tab reaches the account first. Kept while folded, hidden: it gives
       the width back after folding by a drag.) -->
  {#if shell.mdUp}<SidebarHandle bind:width={sidebarW} bind:dragging={sidebarDragging} />{/if}
  <!-- The list pane: a white card on the rail and column's grey. It runs off the
       window's top, right and bottom, its line with it (data-clips: e2e's clippedEdges lets it be).
       (--detail-w set on its own: a style="" attribute is written whole, and the details card's
       width follows the pane's, which wiped other properties set on it a frame in: WyIEcUxi.
       While the sidebar's edge is dragged with no card beside the list, nothing reads it: held
       until it's let go, as --sidebar-width is, or each new width restyled the whole board,
       e2e-motion/sidebar-resize.spec.ts.) -->
  <SidebarUI.Inset
    data-clips
    {@attach paneWidth}
    {@attach (el) => {
      const width = shell.detailWidth;
      if (!sidebarDragging || shell.cardShown) el.style.setProperty('--detail-w', `${width}px`);
    }}
    class="min-h-0 min-w-0 overflow-hidden md:rounded-s-surface md:shadow-sm dark:md:ring-1 dark:md:ring-outline"
    data-board-panel={boardPanel || undefined}
    data-calendar-panel={shell.calendarPanel || undefined}
  >
    <Guard where="list"><ListColumn /></Guard>
    {#if shell.mdUp && !sidebarPref.current}
      <!-- The sidebar folded away: the way back, a round island at the window's bottom-left,
           where the sidebar's own fold button is (FEwNMsBC), so the page
           keeps no room for it at the top. Under the sidebar peeking out (z 30), whose New is there -->
      <button
        type="button"
        class="bg-popover text-muted-foreground hover:text-foreground ring-outline focus-ring fixed bottom-[calc(var(--island-inset,0px)+0.75rem)] left-[calc(var(--island-inset,0px)+0.75rem)] z-20 flex size-10 items-center justify-center rounded-full shadow-md ring-1"
        aria-label={m.sidebar_show()}
        {...tip(m.sidebar_show(), [mod, '\\'], 'right')}
        data-testid="sidebar-open"
        onclick={() => (sidebarPref.current = true)}
      >
        <PanelLeftOpen class="size-4" />
      </button>
    {/if}
    {#if shell.cardShown}<Guard where="card"><DetailCard /></Guard>{/if}
  </SidebarUI.Inset>
  <!-- The calendar's Plan mode (desktop): To schedule in a column of its own at the right, as the
       sidebar is at the left (vIohy5ee). The calendar puts its panel in it (CalendarPlanPanel);
       it glides in and out as the sidebar does, the page taking or giving the room (empty while
       Plan mode is off). On the window's colour, as the sidebar (islands.css sets the wrapper's). -->
  {#if shell.mdUp && nav.current === 'calendar'}
    <div
      class="text-sidebar-foreground flex min-h-0 shrink-0 flex-col"
      data-plan-column
      data-testid="calendar-plan-column"
    ></div>
  {/if}
</SidebarUI.Provider>

<!-- Phones: the round buttons (fixed, so outside the list column, which can be there twice
     while the layout changes); while tasks are selected, it turns into the batch bar. -->
{#if phone}
  <Guard where="nav">
    <MobileNav
      tool={nav.tool}
      current={nav.current ?? ''}
      inboxId={data.view.inbox?.id ?? null}
      view={data.view}
      ontasks={() => nav.selectTool('tasks')}
      onselect={(id) => {
        if (id === 'habits' || id === 'calendar' || id === 'updates' || id === 'history')
          nav.selectTool(id);
        else nav.show(id);
      }}
      onsearch={() => (nav.searching = true)}
      onopentask={nav.openFound}
      missed={reminders.unseen.length}
      droppable={nav.tool === 'tasks' && model.configurable}
      sections={nav.tool === 'tasks' && nav.list
        ? [
            ...sectionGroups(nav.list).flatMap((g) =>
              g.section ? [{ id: g.section.id, name: g.section.name, count: g.tasks.length }] : [],
            ),
            // Completed, while the filter bar shows it as a section at the end.
            ...(model.doneMode === 'section' && model.listDone.length
              ? [{ id: DONE_SECTION, name: m.view_completed(), count: model.listDone.length }]
              : []),
          ]
        : []}
      groups={nav.tool === 'tasks' && !nav.list ? smartJumpGroups : []}
      listName={nav.list?.name ?? ''}
      onadd={phoneAdd}
      onaddkind={(kind) =>
        kind === 'note' ? void afterClose(() => addBar.addFromHeader('note')) : habits.fromFab()}
      onaddat={(at, kind) => {
        if ('task' in at) {
          const { place, listId, group } = addBar.dropPlace(at.task, at.before);
          quickAdd(place, listId, kind, group);
        } else if ('habits' in at) habits.create(at.habits);
        else if ('routine' in at || 'routineCategory' in at) habits.createAt(at);
        else if ('inbox' in at) quickAdd(null, data.view.inbox?.id ?? null, kind);
        else quickAdd({ section: at.section }, null, kind);
      }}
    />
  </Guard>
{/if}

<!-- What the undo note says is read out from here, wherever it shows (UndoDock): a live
     region is announced reliably only when it's there before its words change, and the notes
     come and go with them. -->
<div role="status" class="sr-only" data-testid="feedback-status">
  {#key feedback.shown?.id}{feedback.shown?.message ?? ''}
    {feedback.shown?.detail ?? ''}{/key}
</div>

<TipBubble />
{#if guideLoaded}{#await import('./GuideBubble.svelte') then G}<G.default />{/await}{/if}
<GetStartedHost />

<!-- Desktops: Undo at the bottom of the window, over the list and a task's panel alike (g4HEO7Jd:
     in the list's pane the panel cut it off), in the middle of what's right of the sidebar; above
     the batch bar while it's up. -->
{#if !phone}<UndoDock
    phone={false}
    lift={sel.picked.size ? 56 : 0}
    left={sidebarOut ? sidebarW : STRIP}
  />{/if}

<!-- Phones: Undo and notes are a card above the nav bar (MobileNav, UndoCard; ScOtX8Qb). While a task
     open in place or the task sheet has the screen there's no Undo anywhere (c1iH8zyZ): it waits above
     the bar, hidden with the bar, and shows once the card closes, if its time hasn't run out; a
     note without Undo shows here instead, right above the card's bottom row (iDcuiHdM), or over the
     sheet, above its bottom row (zh0FfGks). -->
{#if phone && !picking && (feedback.phoneNav.away || feedback.phoneNav.sheet) && feedback.shown && !feedback.shown.undo}
  <UndoDock
    phone
    above={cardRow}
    over={!feedback.phoneNav.away && feedback.phoneNav.sheet}
    hidden={feedback.phoneNav.keyboard || sheetCovered}
  />
{/if}

<Guard where="settings">
  <Lazy part={settingsPart} when={ui.settings} keys={{ cancel: () => (ui.settings = false) }}>
    {#snippet children(Settings)}
      <Settings bind:open={ui.settings} />
    {/snippet}
  </Lazy>
</Guard>
<Lazy
  part={shortcutsDialogPart}
  when={ui.shortcuts}
  keys={{ cancel: () => (ui.shortcuts = false) }}
>
  {#snippet children(ShortcutsDialog)}
    <ShortcutsDialog />
  {/snippet}
</Lazy>
<!-- Send feedback (the account menu, Settings › Help, a banner's Tell us) -->
<Lazy part={feedbackSheetPart} when={sendFeedback.sheet.open}>
  {#snippet children(FeedbackSheet)}
    <FeedbackSheet />
  {/snippet}
</Lazy>
{#if phone}<EventSheet /><AccountSheet />{/if}
<!-- The paperclip's choices (on web phones: Files or Drawing) -->
{#if isNative || phone}<AttachSourceSheet />{/if}
<!-- The picture editor, over everything (the viewer too) -->
{#if imageEditor.current}
  {@const editing = imageEditor.current}
  <Lazy part={imageEditorPart}>
    {#snippet children(ImageEditor)}
      {#key editing}
        <ImageEditor image={editing.image} type={editing.type} done={editing.done} />
      {/key}
    {/snippet}
  </Lazy>
{/if}
<!-- The drawing editor, over everything -->
{#if drawingEditor.current}
  {@const drawing = drawingEditor.current}
  <Lazy part={drawingEditorPart}>
    {#snippet children(DrawingEditor)}
      {#key drawing}
        <DrawingEditor
          name={drawing.name}
          json={drawing.json}
          readOnly={drawing.readOnly}
          done={drawing.done}
        />
      {/key}
    {/snippet}
  </Lazy>
{/if}
<!-- The right-click menu of every task row (one for all of them) -->
<TaskMenu />
<!-- What a click on a row's date, tags, avatar or list opens (desktop) -->
<RowMetaMenu />

<Lazy part={listEditorPart} when={!!lists.editing || lists.creating}>
  {#snippet children(ListEditor)}
    <ListEditor
      list={lists.editing}
      creating={lists.creating}
      area={lists.creatingArea || lists.editing?.kind === 'area'}
      phone={shell.phone}
      templates={data.view.templates}
      areas={newListAreas(data.view.lists)}
      startArea={lists.newListArea}
      usedColors={usedColors(data.view)}
      onsave={lists.saveList}
      onclose={() => {
        lists.editing = null;
        lists.creating = false;
        lists.creatingArea = false;
        lists.creatingIn = null;
      }}
    />
  {/snippet}
</Lazy>
<Lazy part={filterEditorPart} when={!!lists.editingFilter || lists.creatingFilter}>
  {#snippet children(FilterEditor)}
    <FilterEditor
      filter={lists.editingFilter}
      creating={lists.creatingFilter}
      phone={shell.phone}
      lists={data.view.lists}
      tags={model.tagNames}
      onsave={lists.saveFilter}
      onclose={() => {
        lists.editingFilter = null;
        lists.creatingFilter = false;
      }}
    />
  {/snippet}
</Lazy>
<Lazy part={tagRenameDialogPart} when={lists.renamingTag !== null}>
  {#snippet children(TagRenameDialog)}
    <TagRenameDialog
      tag={lists.renamingTag}
      tags={model.tagNames}
      phone={shell.phone}
      onsave={lists.renameTag}
      onclose={() => (lists.renamingTag = null)}
    />
  {/snippet}
</Lazy>
<Lazy part={shareDialogPart} when={lists.sharing !== null}>
  {#snippet children(ShareDialog)}
    <ShareDialog
      list={lists.sharing}
      view={data.view}
      phone={shell.phone}
      onclose={() => (lists.sharing = null)}
    />
  {/snippet}
</Lazy>
<Lazy part={syncNeededPart} when={syncFlow.needed !== null}>
  {#snippet children(SyncNeededSheet)}
    <SyncNeededSheet />
  {/snippet}
</Lazy>
<Lazy part={areaMoveDialogPart} when={lists.areaMove !== null}>
  {#snippet children(AreaMoveDialog)}
    <AreaMoveDialog />
  {/snippet}
</Lazy>
<Lazy part={areaArchiveDialogPart} when={lists.archiving !== null}>
  {#snippet children(AreaArchiveDialog)}
    <AreaArchiveDialog />
  {/snippet}
</Lazy>
<Lazy part={trashListDialogPart} when={lists.trashing !== null}>
  {#snippet children(TrashListDialog)}
    <TrashListDialog />
  {/snippet}
</Lazy>
<Lazy part={leaveListDialogPart} when={lists.leaving !== null}>
  {#snippet children(LeaveListDialog)}
    <LeaveListDialog />
  {/snippet}
</Lazy>
<Lazy part={recoveryCheckDialogPart} when={ui.recoveryCheck}>
  {#snippet children(RecoveryCheckDialog)}
    <RecoveryCheckDialog />
  {/snippet}
</Lazy>
<PasskeyStep />
<HabitLayer />
<Lazy part={wontDoDialogPart} when={act.wontDoAsking !== null}>
  {#snippet children(WontDoDialog)}
    <WontDoDialog />
  {/snippet}
</Lazy>
<ActivityWatch />
<ActivityCard {phone} />
<WarmCard />

<WindowShortcuts />
<!-- Files dragged onto the app make a new task (kRyyv2ka): its code is a part of its own (loaded
     once the browser is idle, or with the first such drag). -->
<svelte:window
  ondragenter={(e) => {
    if (e.dataTransfer?.types.includes('Files')) void fileDropPart.load().catch(() => {});
  }}
/>
{#if fileDropPart.current}<fileDropPart.current />{/if}
<DragCancel />
<QuickEdit />

{#if assistantFlag.on()}
  {#await assistantPart.load() then AssistantPanel}<AssistantPanel />{/await}
{/if}
{#if askCode}
  {#await askCode then { default: AskSheet }}<AskSheet />{/await}
{/if}

<!-- ⌘K and typing at once: what's typed while it loads is the search (lib/held-keys.ts). -->
<Lazy
  part={searchDialogPart}
  when={nav.searching}
  keys={{
    cancel: () => (nav.searching = false),
    text: { get: () => nav.searchText, set: (t) => (nav.searchText = t) },
  }}
>
  {#snippet children(SearchDialog)}
    <SearchDialog
      bind:open={nav.searching}
      view={data.view}
      tags={model.tags}
      lists={nav.shownLists.filter((l) => !l.forRoutine)}
      {phone}
      onpicktask={nav.openFound}
      onpicklist={(l) => nav.show(l.id)}
      onpicktag={(t) => nav.show(`tag:${t}`)}
    />
  {/snippet}
</Lazy>

<!-- Over the page: on phones where + adds far from what's in view; on desktop the Inbox's quick
     add (I, CUffTtZF). -->
<NewTaskCard floating />

<!-- The open task's card (lib/float-card.ts): over its row (phones and desktops alike), or beside
     it (desktops: a board's floating card, the calendar's). -->
{#if shell.floatCard || shell.besideCard}<FloatCards />{/if}
<!-- A new task in place in a list, written in the same card over the list (L2LOsbUH). -->
<FloatNewCards />
<!-- Desktops: the mouse resting on a link to a task shows that task's card beside it. -->
{#if !phone}<TaskLinkPeek />{/if}

{#if phone}
  <BottomSheet
    bind:open={
      () => sheetOpen,
      (open) => {
        if (!open) sel.selectedId = null;
      }
    }
    detents
    rest={sheetTask && (nav.isNotebook(sheetTask.listId) || nav.current === 'notes')
      ? SHEET_NOTE
      : null}
    back={false}
    instant={!!selected && nav.arriving === selected.id}
    bind:expanded={sheetFull}
    label={m.task_details()}
    class="px-4"
    testid="task-sheet"
    onclosed={() => {
      if (!selected) sheetTask = null;
    }}
  >
    {#if sheetTask}
      <TaskDetailPane task={sheetTask} inSheet />
    {/if}
  </BottomSheet>

  <QuickAddSheet
    bind:open={shell.quickAdd}
    lists={data.view.lists}
    tags={model.tagNames}
    place={shell.quickPlace}
    listId={shell.quickList ?? nav.list?.id ?? data.view.inbox?.id ?? ''}
    defaultDue={shell.quickDue === undefined ? model.defaultStart : shell.quickDue}
    draft={shell.quickDraft}
    onadd={(t) => act.addTask(t)}
  />
{:else if !shell.split}
  <Sheet.Root
    open={!!selected && !shell.floating && !shell.floatCard}
    onOpenChange={(open) => {
      if (open) return;
      sel.selectedId = null;
    }}
  >
    <Sheet.Content side="right" class="w-full p-6 sm:max-w-md" showCloseButton={false}>
      <Sheet.Title class="sr-only">{m.task_details()}</Sheet.Title>
      {#if selected}
        <TaskDetailPane task={selected} inSheet={false} />
      {/if}
    </Sheet.Content>
  </Sheet.Root>
{/if}
