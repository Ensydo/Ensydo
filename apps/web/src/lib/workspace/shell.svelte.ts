import type { Place, QuickDraft } from '#lib/new-task.js';
import type { Due } from '@ensydo/core';
import { HABITS_VIEWS, type HabitsView } from '#lib/habits.js';
import { prefs } from '#lib/prefs.svelte.js';
import { islandsLayout } from '#lib/islands-layout.svelte.js';
import type { Workspace } from './workspace.svelte.js';
import { newestNote } from '#lib/arrange.js';
import { NOTEBOOK_COLUMN_REM, notebookColumn } from '#lib/islands.js';
import { untrack } from 'svelte';
import { assistant } from '#lib/assistant/state.svelte.js';
import { assistantFlag } from '#lib/dev-flags.svelte.js';

/** How long a tool switch keeps the page's motion off (MainApp, redesign.css) */
export const TOOL_SWITCH_MS = 300;

/** Follows a media query; call where effects can be created. */
function media(query: string, initial: boolean) {
  // Read at once: until the effect below ran, a phone's first frames were laid out as a desktop's,
  // its details panel over a task's card opened by a link (VJUoJGYW).
  let matches = $state(typeof matchMedia === 'function' ? matchMedia(query).matches : initial);
  $effect(() => {
    const mq = matchMedia(query);
    matches = mq.matches;
    const on = () => (matches = mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  });
  return {
    get current() {
      return matches;
    },
  };
}

/** At least 20rem wide, and never more than 55% of the list pane (the list keeps the rest). */
function clampDetail(width: number, pane: number) {
  const min = minDetail();
  const max = Math.max(min, Math.round(pane * 0.55));
  return Math.round(Math.min(max, Math.max(min, width)));
}
/** 20rem: grows with the text size (320 px at 16 px), so its fields keep their lines */
const minDetail = () => Math.round(20 * remPx());
const remPx = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

/** How the screen is laid out: phone or desktop, where the open task's details show. */
export class Shell {
  readonly #ws!: Workspace;

  readonly #phone = media('(max-width: 639px)', false);
  readonly #wide = media('(min-width: 1024px)', true);
  readonly #mdUp = media('(min-width: 768px)', true);

  /** The task moved to the side panel with its enlarge button (the setting stays inline) */
  expandedId = $state<string | null>(null);

  /** The quick-add sheet on phones (the big + in the bottom navigation). */
  quickAdd = $state(false);
  /** Where in the list it adds (a board column's), else null: the top of the first section */
  quickPlace = $state<Place | null>(null);
  /** The list it adds to, when not the one shown (+ dropped on the Inbox) */
  quickList = $state<string | null>(null);
  /** The date it starts with, when not the view's (+ dropped into a group, CvO3DsPp) */
  quickDue = $state<Due | null | undefined>(undefined);
  /** What the phone's quick-add sheet starts with (the Android app's quick add) */
  quickDraft = $state<QuickDraft | null>(null);

  /**
   * The calendar, Reminders and Activity: a task opens in the side panel (desktop) or a sheet
   * (phones), like a board's (Activity's has a button to its place in its list)
   */
  readonly #calendar = $derived(
    this.#ws.nav.current === 'calendar' ||
      this.#ws.nav.current === 'updates' ||
      this.#ws.nav.current === 'reminders' ||
      this.#ws.nav.current === 'activity',
  );
  /**
   * Desktop: a new task's card enlarged into the side panel (dP0QxUCv). Only where the panel can
   * be beside the list (TaskDetail's enlarge button shows only there).
   */
  readonly draftPanel = $derived(this.wide && !this.phone && !!this.#ws.addBar.newCard?.expanded);
  /**
   * Desktop (1Gbh2nbZ): a notebook shows its notes in a narrow column, the open
   * note always beside them in the side panel, which takes the rest of the window.
   */
  readonly notebook = $derived(this.#ws.nav.bookLayout && this.wide && !this.phone);
  /** Desktop, panel apart: the open task was enlarged, so the apart panel shows it */
  readonly apartEnlarged = $derived(
    this.wide &&
      !this.phone &&
      !!this.#ws.sel.selectedId &&
      this.expandedId === this.#ws.sel.selectedId,
  );
  /**
   * A task opening in place (lib/float-card.ts, 2c): in a card over its row, on phones and
   * desktops alike (FloatTaskCard), wherever the settings say in place: phones' "in place",
   * desktop lists' "in place", boards' "in its column". Not the calendar's (its floating card or
   * panel) nor elsewhere the settings say otherwise (the sheet, the side panel, a board's
   * floating card). It took over from the morph (a card growing out of its row), removed.
   */
  readonly floatCard = $derived(
    // (Panel apart: an enlarged task is the panel's: the one task panel, 1Gbh2nbZ)
    !this.apartEnlarged &&
      // (A notebook's notes open beside it, or in a sheet on phones)
      !this.#ws.nav.bookLayout &&
      !this.#calendar &&
      this.#ws.nav.current !== 'habits' &&
      (this.phone
        ? prefs.phoneDetails.current === 'inline'
        : this.#ws.nav.board
          ? prefs.boardDetails.current === 'column'
          : prefs.taskDetails.current === 'inline'),
  );
  /**
   * A board whose cards open in a floating card, or the calendar's tasks (its setting, switched by
   * the card's enlarge and the panel's minimize), unless this one was enlarged into the panel
   */
  readonly floating = $derived(
    !this.floatCard &&
      ((this.#ws.nav.board && prefs.boardDetails.current === 'card') ||
        (this.#ws.nav.current === 'calendar' && prefs.calendarDetails.current === 'card')) &&
      !this.draftPanel &&
      !(!!this.#ws.sel.selectedId && this.expandedId === this.#ws.sel.selectedId),
  );
  /**
   * Desktops: the floating card beside its task (FloatTaskCard's `beside`): a board's with its
   * setting, the calendar's by default. It glides from one task to the next.
   */
  readonly besideCard = $derived(!this.phone && this.floating);
  /**
   * Outside boards: a task opens in the side panel (the setting, or enlarged), else in place; a
   * new task's card enlarged goes there too, wherever tasks open (2c's own enlarge is its card's).
   */
  readonly panelWanted = $derived(
    this.draftPanel ||
      this.notebook ||
      (!this.floatCard &&
        (prefs.taskDetails.current === 'panel' ||
          (!!this.#ws.sel.selectedId && this.expandedId === this.#ws.sel.selectedId))),
  );
  /** Desktop with the details pane beside the list (else they open in a sheet, or in place) */
  readonly split = $derived(
    this.wide && ((this.#ws.nav.board && !this.floatCard) || this.#calendar || this.panelWanted),
  );

  /** The details pane can be shown here */
  readonly paned = $derived(
    this.wide &&
      this.#ws.nav.current !== 'trash' &&
      this.#ws.nav.current !== 'start' &&
      !this.floating,
  );
  /** A board's side panel shows only while a card is open: closing it gives the columns the room. */
  readonly paneShown = $derived(
    this.split &&
      this.paned &&
      // (Habits has no tasks to show: its card is a habit's, habitPane)
      this.#ws.nav.current !== 'habits' &&
      (!(this.#ws.nav.board || this.#calendar) || !!this.#ws.sel.selected || this.draftPanel),
  );
  /**
   * Desktop with the details pane beside the view (the side panel setting, a board, the calendar),
   * outside the Habits page (it has its own panel): a habit opened from a row, a search or a
   * reminder shows in the details card, like a task. Elsewhere (tasks open in place) it's a sheet
   * from the right, so the list doesn't narrow and reflow under it (HabitLayer).
   */
  readonly habitPane = $derived(
    this.wide && this.paned && !!this.#ws.habits.open && (this.split || this.#ws.habits.onPage),
  );
  /** The details card is in the list pane: a task's (paneShown) or a habit's */
  /**
   * The Assistant (RDDu4kBq, behind its flag) open where the task panel fits takes its
   * place; a task, habit or new task opened shows over it there and gives it back when closed
   */
  readonly assistantPane = $derived(
    this.wide && !this.phone && assistantFlag.on() && assistant.open,
  );
  readonly cardShown = $derived(this.paneShown || this.habitPane || this.assistantPane);
  /**
   * Desktop: the calendar with the details card (a task's or a habit's) in the side panel: a sheet
   * of its own beside the calendar's, as beside a list or a board (EZlaoHxc: it lay over the
   * calendar's sheet). The calendar's sheet ends before it (MainApp, redesign.css) and so does
   * the calendar (ListColumn).
   */
  readonly calendarPanel = $derived(
    this.mdUp && this.cardShown && this.#ws.nav.current === 'calendar',
  );
  /**
   * When the tool last changed (performance.now(), MainApp): what comes or goes with the page then
   * (the details panel beside a list) just shows or goes, no motion (calendar refinement: going
   * to the calendar, the list's panel slid away over it)
   */
  toolSwitchedAt = 0;
  /**
   * The tool just changed: as long as html[data-tool-switch] stays (MainApp), so a page that takes
   * a while to draw (a big list, one loaded on first use) still comes without its panel's slide
   */
  toolSwitching = () => performance.now() - this.toolSwitchedAt < TOOL_SWITCH_MS;
  /** Desktop, a list without the side panel: one column in the middle (not a board's columns) */
  readonly centered = $derived(
    !this.phone && !this.cardShown && !this.#ws.nav.board && this.#ws.nav.current !== 'calendar',
  );
  /** Puts the cursor in the list's description (set by the description while it is shown) */
  focusListDescription: (() => void) | null = null;
  /** Phones: a new task, as the bottom bar's + makes it (set by MainApp; the header's + uses it) */
  phoneAdd: (() => void) | null = null;
  /** The list pane's width: the details card takes a third of it, or up to 55% once resized */
  paneWidth = $state(0);
  #draggedWidth = $state<number | null>(null);
  /**
   * The details card's width in pixels: where the islands lay it out, as they do (gjwzs0xU: the
   * free room beside the list until resized, lib/islands.ts placeLayout); else the setting (or
   * while its edge is dragged), clamped
   */
  readonly detailWidth = $derived(
    islandsLayout.panelWidth ??
      // (A notebook without the islands' layout: the rest beside its column)
      (this.notebook
        ? Math.max(minDetail(), this.paneWidth - (NOTEBOOK_COLUMN_REM + 1.5) * remPx())
        : null) ??
      clampDetail(
        this.#draggedWidth ?? prefs.detailWidth.current ?? this.paneWidth / 3,
        this.paneWidth,
      ),
  );
  get detailMin() {
    return minDetail();
  }
  readonly detailMax = $derived(clampDetail(Infinity, this.paneWidth));
  /** The details card's edge is being dragged */
  get resizing() {
    return this.#draggedWidth !== null;
  }

  /**
   * Dragging the details card's edge makes it wider or narrower (this device). Its left edge
   * (`start`) follows the pointer. In the islands' layout (gjwzs0xU) the panel sits right after
   * the list: wider, its right edge moves out to the window's edge first, then the list narrows
   * from its right (lib/islands.ts placeLayout); its right edge (`end`, there only) follows the
   * pointer, its left edge staying.
   */
  resizeDetail = (e: PointerEvent, edge: 'start' | 'end' = 'start') => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const by = this.#resizer(handle, edge);
    const move = (ev: PointerEvent) => by(ev.clientX - startX);
    const up = () => {
      if (this.#draggedWidth !== null) this.#sized.current = this.#draggedWidth;
      this.#draggedWidth = null;
      islandsLayout.dragged = null;
      document.documentElement.removeAttribute('data-rd-resizing');
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  };

  /** What the card's edge sets: a notebook's column of notes, else the card's own width (px) */
  get #sized() {
    return this.notebook ? prefs.notebookWidth : prefs.detailWidth;
  }

  /** Moves the details card's `edge` by `dx` px from where it was (dragging it, or a key) */
  #resizer(handle: HTMLElement, edge: 'start' | 'end') {
    // (A notebook's note panel takes the rest: its left edge moves the notes' column, other way)
    const book = this.notebook;
    const from = book ? notebookColumn(prefs.notebookWidth.current, remPx()) : this.detailWidth;
    return (dx: number) => {
      this.#draggedWidth = book
        ? notebookColumn(from + dx, remPx())
        : clampDetail(edge === 'end' ? from + dx : from - dx, this.paneWidth);
      islandsLayout.dragged = this.#draggedWidth;
      // (The sheets follow the pointer at once, redesign.css)
      document.documentElement.setAttribute('data-rd-resizing', '');
      islandsLayout.relayout();
    };
  }

  /** The edge with the keyboard: arrows move it, Home/End go to the narrowest and widest. */
  resizeDetailKey = (e: KeyboardEvent, edge: 'start' | 'end' = 'start') => {
    const step = e.shiftKey ? 64 : 16;
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? Infinity : null;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : null;
    if (to === null && dx === null) return;
    e.preventDefault();
    if (to !== null) {
      this.#sized.current = this.notebook
        ? notebookColumn(to, remPx())
        : clampDetail(to, this.paneWidth);
      islandsLayout.relayout();
      return;
    }
    this.#resizer(e.currentTarget as HTMLElement, edge)(dx!);
    if (this.#draggedWidth !== null) this.#sized.current = this.#draggedWidth;
    this.#draggedWidth = null;
    islandsLayout.dragged = null;
    document.documentElement.removeAttribute('data-rd-resizing');
    islandsLayout.relayout();
  };

  resetDetailWidth = () => {
    this.#sized.current = null;
    islandsLayout.relayout();
  };

  /** How the Habits page shows the habits: phones remember their own view; Table at first on both. */
  readonly habitsMode = $derived.by((): HabitsView => {
    const [views, pref] = this.phone
      ? [HABITS_VIEWS.phone, prefs.habitsViewPhone]
      : [HABITS_VIEWS.desktop, prefs.habitsView];
    return views.includes(pref.current) ? pref.current : views[0]!;
  });
  setHabitsMode = (view: HabitsView) => {
    (this.phone ? prefs.habitsViewPhone : prefs.habitsView).current = view;
  };

  constructor(ws: Workspace) {
    this.#ws = ws;
  }

  /** Starts the effects; called once every part of the workspace exists. */
  init() {
    const ws = this.#ws;

    $effect(() => {
      const selectedId = ws.sel.selectedId;
      if (this.expandedId && selectedId !== this.expandedId) this.expandedId = null;
    });

    // (1Gbh2nbZ) A notebook opened with nothing open opens its newest note
    //, once per visit.
    let openedIn: string | null = null;
    $effect(() => {
      const nav = ws.nav;
      const key = !this.notebook ? null : nav.list ? nav.list.id : 'notes';
      if (!key) {
        openedIn = null;
        return;
      }
      if (openedIn === key) return;
      // (The Notes view: the first row of its order, pinned notes first)
      const newest = nav.list
        ? newestNote(nav.list.open)
        : (ws.model.smartGroups[0]?.tasks.find((t) => t.kind === 'note') ?? null);
      untrack(() => {
        if (ws.sel.selectedId || ws.addBar.newCard) openedIn = key;
        else if (newest) {
          openedIn = key;
          ws.sel.selectedId = newest.id;
        }
      });
    });
  }

  get phone() {
    return this.#phone.current;
  }
  get wide() {
    return this.#wide.current;
  }
  get mdUp() {
    return this.#mdUp.current;
  }
}
