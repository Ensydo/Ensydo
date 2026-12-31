import { markFolding, reducedMotion } from '#lib/motion.svelte.js';
import { actionLabel } from '#lib/telemetry-span.js';
import { devicePx, glideScroll } from '#lib/scroll-motion.svelte.js';
import { curveOf } from '#lib/motion/runtime/plan.js';
import { tick, untrack } from 'svelte';
import type NewTaskDraft from '#lib/components/app/NewTaskDraft.svelte';
import type { Place } from '#lib/new-task.js';
import { onlyLooks } from '#lib/areas.svelte.js';
import { changeable } from '#lib/changeable.js';
import type { DraftHandoff } from '#lib/kept-draft.svelte.js';
import {
  imeMotion,
  keyboardComing,
  keyboardOverlaid,
  onIme,
  releaseKeyboard,
} from '#lib/keyboard.svelte.js';
import type { Task } from '#lib/tasks.js';
import { EVENING, NOTES_WEEK, OVERDUE, PINNED, type TaskGroup } from '#lib/arrange.js';
import { addDays } from '#lib/dates.js';
import type { Due } from '@ensydo/kernel';
import type { Workspace } from './workspace.svelte.js';
import { addStep } from '#lib/add-trail.js';
import { formatDate } from '#lib/format.svelte.js';
import { m } from '#lib/i18n.js';

/** This moment (a plain Date: read once, never kept in state) */
const now = () => new Date(Date.now());

export type NewCard = Place & {
  key: number;
  /** Another list than the one shown (+ dropped on the Inbox) */
  listId?: string;
  floating?: boolean;
  /** Floating in the middle of the screen, not at its top (the Inbox's quick add, CUffTtZF) */
  centered?: boolean;
  /** A note instead of a task (N) */
  kind?: 'note';
  /**
   * In a view of tasks from several lists (Upcoming, Today, a tag): the group it's written in,
   * at its top or beside one of its tasks, and the date that goes with that group.
   */
  group?: { key: string; due: Due | null };
  /** Desktop, a view of tasks from several lists: at its end, from the Add a task there (UHUnulWx) */
  atEnd?: boolean;
  /** Desktop: enlarged into the side panel, as an open task can be (dP0QxUCv) */
  expanded?: boolean;
  /** What was written before it moved into the side panel or back */
  from?: DraftHandoff;
  /**
   * The calendar: the day (and the minute of it, and how long) clicked or dragged over; the card
   * floats beside its ghost there (CalendarNewCard), or in the side panel
   */
  at?: { day: string; start: number | null; duration: number | null };
};

/**
 * Where a new task's card would start in the list on screen, in px from the top of the window,
 * with the list's scroller and what of it is in view (down to `end`: where a keyboard that's
 * coming will start): right above or below the task it's written beside, else at the end of its
 * section (none: of the tasks without one), where it's added (ZxXsCbuv). Undefined: not in the
 * list on screen.
 */
function placeIn(place: Place, end = Infinity) {
  const main = document.querySelector('main');
  /** The line the card would start at, in px from the top of the window */
  let at: number | undefined;
  if (place.beside) {
    const row = main?.querySelector(`[data-task-id="${CSS.escape(place.beside.id)}"]`);
    const r = row?.getBoundingClientRect();
    at = r && (place.beside.before ? r.top : r.bottom);
  } else {
    // The part of the list that holds the section's tasks (its heading, its rows, desktop's Add
    // a task): the card goes at its end.
    const part = [
      ...(main?.querySelectorAll<HTMLElement>('[data-add-rows] [data-add-group]') ?? []),
    ].find(
      (g) =>
        (g.dataset.sectionId ?? null) === place.section &&
        (g.dataset.pinned !== undefined) === !!place.pinned,
    );
    at = part?.getBoundingClientRect().bottom;
  }
  if (at === undefined || !main) return undefined;
  const scroller = main
    .querySelector('[data-testid=section-tasks]')
    ?.closest<HTMLElement>('.overflow-y-auto');
  const view = (scroller ?? document.documentElement).getBoundingClientRect();
  const bottom = Math.min(view.bottom, innerHeight, end);
  return { at, scroller, top: Math.max(view.top, 0), bottom };
}

/**
 * Where a new task goes is in the list on screen, near what's in view: there it's written in
 * place (the card scrolls the list to it). Beside a task (+ let go over it): at most half a
 * screen above or below. At a section's end: in view, `room` px above the list's bottom (the
 * round buttons' room on phones), so the field it's typed into is in sight from its first frame;
 * typed into below it, the browser scrolled the caret into view at once, a jump (phone-new).
 */
function nearView(place: Place, room: number, end?: number) {
  const p = placeIn(place, end);
  if (!p) return false;
  if (!place.beside) return p.at >= p.top && p.at <= p.bottom - room;
  const margin = (p.bottom - p.top) / 2;
  return p.at >= p.top - margin && p.at <= p.bottom + margin;
}

/**
 * Where a new task goes is on the screen, though too low for its card's room: the list glides a
 * little to make it. Out of sight, it doesn't (HsQVRTru): the card floats over the page
 * and the list is scrolled there once it's added. On the screen as it is when + is tapped: where
 * the keyboard coming will cover is in sight still (taken as out of sight, a short list's end on
 * a phone floated, 5wTskLWm).
 */
function inSight(place: Place) {
  const p = placeIn(place);
  return !!p && p.at >= p.top && p.at <= p.bottom;
}

/**
 * Glides the list on screen until where a new task goes (not in view, `nearView`: the end of a
 * long section, or just under the list's bottom) is in the middle of what's in view, so its card
 * opens there. Above a keyboard that's coming (`end`), as high as it takes for its card to fit
 * (`room`) if the middle isn't. Whether it could.
 */
async function glideTo(place: Place, room: number, end?: number) {
  const p = placeIn(place, end);
  if (!p?.scroller) return false;
  const made = end === undefined ? undefined : keyboardRoom(p.scroller, end);
  const mid = (p.top + p.bottom) / 2;
  const by = p.at - (end === undefined ? mid : Math.max(p.top, Math.min(mid, p.bottom - room)));
  await glideScroll(p.scroller, { top: p.scroller.scrollTop + by });
  made?.();
  return true;
}

/**
 * Phones: the room below the list's end that the keyboard will make once it's up (the page
 * resizing for it, `end`: where it will start), made now. Until then the list could only scroll
 * as far as the screen's bottom, so a new task at the end of a short list (or of one scrolled to
 * its end) opened where the keyboard was coming, and the list went after it once it was up
 * (YHRwKuaI). Only below the list's end, where nothing is drawn; it goes in the frame the page
 * resizes, which leaves the list as much to scroll. Or, once the glide is done (the function it
 * returns), when the new task's card is gone and no keyboard came.
 */
function keyboardRoom(scroller: HTMLElement, end: number) {
  const room = Math.round(innerHeight - end);
  if (room <= 0 || scroller.dataset.keyboardRoom !== undefined) return undefined;
  const pad = parseFloat(getComputedStyle(scroller).paddingBottom) || 0;
  scroller.dataset.keyboardRoom = '';
  scroller.style.paddingBottom = `${pad + room}px`;
  const tall = innerHeight;
  let gone: ReturnType<typeof setInterval> | undefined;
  const done = () => {
    removeEventListener('resize', resized);
    offIme();
    clearInterval(gone);
    delete scroller.dataset.keyboardRoom;
    scroller.style.paddingBottom = '';
  };
  const resized = () => {
    if (tall - innerHeight > 80) done();
  };
  addEventListener('resize', resized);
  // The app, the keyboard over the page (a card holds it, holdOverlay): the page never resizes, so
  // the room is what the keyboard covers, as long as it's up. As it goes, the list glides back
  // out of the room with it; dropped once gone, the list jumped down by the keyboard's height in
  // one frame, half a second after (kvTrJycN).
  const offIme = onIme((m) => {
    if (m.top !== null || !keyboardOverlaid.current) return;
    if (scroller.dataset.keyboardRoom === undefined) return;
    clearInterval(gone);
    const from = scroller.scrollTop;
    const to = Math.min(from, Math.max(0, scroller.scrollHeight - room - scroller.clientHeight));
    if (to >= from || reducedMotion()) return done();
    // (On the keyboard's own clock and curve, not a glide's: what the keyboard uncovers is the
    // list's, as the page growing back under it shows it in a browser.)
    const curve = curveOf(m.easing);
    // (On the keyboard's clock from when it started: a frame held up by the card closing meanwhile
    // catches up with it, not starting late. In frame time, as the card and the sheets ride it: by
    // the time each step ran, the list was up to 60 ms off them on a busy phone.)
    const at = Math.min(m.at, Number(document.timeline.currentTime ?? m.at));
    let wrote = from;
    const step = (now: number) => {
      if (scroller.dataset.keyboardRoom === undefined) return;
      // (A finger scrolling it meanwhile: it's theirs, the room goes as it is.)
      if (Math.abs(scroller.scrollTop - wrote) > 1) return done();
      const x = Math.min(1, Math.max(0, (now - at) / m.ms));
      scroller.scrollTop = wrote = devicePx(from + (to - from) * curve.y(x));
      if (x >= 1) done();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  return () => {
    if (scroller.dataset.keyboardRoom === undefined) return;
    // (Its card closed before the keyboard came, or it never does: a hardware keyboard. Not while
    // the app's keyboard is still up over the page: its going takes the room with it, above. The
    // card closes a moment before the keyboard starts to go, and a check in that moment dropped
    // the room in one frame, the list jumping down while the keyboard still covered it, eZLsZ4zG.)
    gone = setInterval(() => {
      if (keyboardOverlaid.current && imeMotion.current?.top != null) return;
      if (
        !document.querySelector(
          'main :is([data-testid=new-task-card]:not([data-leaving]), [data-new-task-mark])',
        )
      )
        done();
    }, 500);
  };
}

/** How far above the list's bottom a new task's place must be to open its card there (px) */
const PHONE_ROOM = 160;
const DESKTOP_ROOM = 64;

/** A board's first column's New task whose column is in sight sideways, else its first one */
function firstInSight(board: HTMLElement | null): HTMLElement | null {
  if (!board) return null;
  const adds = [...board.querySelectorAll<HTMLElement>('[data-column-add]')];
  const view = board.getBoundingClientRect();
  const inSight = adds.find((a) => {
    const r = (a.closest('[data-testid=column]') ?? a).getBoundingClientRect();
    return r.left >= view.left - 1 && r.right <= view.right + 1;
  });
  return inSight ?? adds[0] ?? null;
}

/** Adding a task: the new task's card, in place or over the page. */
export class AddBar {
  readonly #ws!: Workspace;

  /**
   * A new task being written in place, as a card: in a desktop list (a section heading's +, or N
   * over a task: right below it), and on phones wherever + adds it (Inline in Settings). Nothing
   * exists until it's added. `floating`: over the page instead, where its place isn't near what's
   * in view (or in another list, another view).
   */
  newCard = $state<NewCard | null>(null);
  newCardEl = $state<NewTaskDraft>();
  /**
   * Where the calendar's new task's card points: its ghost in the grid (CalendarPage). An element,
   * not a selector: bits-ui looks a selector up once, so a ghost that came a moment after the
   * card (under load) left it hidden for good, and a move to another day kept the old ghost.
   */
  newCardAnchor = $state.raw<HTMLElement | null>(null);
  /**
   * The key of the card in place whose task was just added: it stays until the task's row comes,
   * then shrinks into it (NewTaskCard), but it's closing from the Enter on, so the page's shade goes
   * then (MainPane), as a task's own card's does (wgvITO09).
   */
  newCardAdded = $state<number | null>(null);
  /**
   * (brA9mCfX, QAot4uCi: Shift+Enter) Shift+Enter added a task and the next card opens below it: the list stays
   * stepped back meanwhile (FloatCards), not back and forth between the two
   */
  chaining = $state(false);
  /**
   * Phones: the new card in place has grown taller than the room under the page's header, so the
   * header steps aside for it (ListColumn); until then it stays (reNbgr67).
   */
  newCardCrowded = $state(false);
  #newCardCount = 0;
  /** A note instead of a task, for a card opened by a click on behalf of N (`withKind`) */
  #kind: 'note' | undefined;

  /** The view (`nav.current`) the new task's card was opened in */
  #cardView: string | undefined;

  constructor(ws: Workspace) {
    this.#ws = ws;
  }

  /** Starts the effects; called once every part of the workspace exists. */
  init() {
    // Another view (another list, a tool: Habits, the calendar) while a new task is written in
    // place: its card goes with the view it was written in, what's written kept for the next
    // one ("Draft restored"), as Escape does. It stayed open over the next view, its list gone
    // from under it. A card over the page (the Inbox's, wherever you
    // are), in the side panel or the calendar's stays with what opens it.
    $effect(() => {
      const view = this.#ws.nav.current;
      untrack(() => {
        const c = this.newCard;
        if (!c || c.floating || c.expanded || c.at || view === this.#cardView) return;
        if (c.key === this.newCardAdded) return;
        addStep('card left with its view');
        this.dropNewCard();
      });
    });
  }

  openNewCard = (
    place: Place,
    how: {
      listId?: string;
      floating?: boolean;
      centered?: boolean;
      kind?: 'note';
      group?: NewCard['group'];
      at?: NewCard['at'];
      expanded?: boolean;
      atEnd?: boolean;
      /** Shift+Enter's next card: no room growing for it */
      instant?: boolean;
    } = {},
  ) => {
    actionLabel('new');
    // One card at a time: a task open in place folds back (and saves). One in the side panel
    // stays open there (a board's panel would close, its columns jumping into its room).
    if (!this.#ws.shell.paneShown) this.#ws.sel.selectedId = null;
    this.submitNewCard();
    // Whatever chain the card before it was in, it's over.
    this.chaining = false;
    // It always grows in, so nothing below jumps (Shift+Enter's next card: there at once).
    if (!how.instant) markFolding('new');
    // An area holds no tasks: a task added on its page goes to its first list (or the Inbox).
    const area = this.#ws.nav.list?.kind === 'area' ? this.#ws.nav.list : null;
    if (area && !how.listId)
      how = {
        ...how,
        listId: this.#ws.model.sublists.find(changeable)?.id ?? this.#ws.data.view.inbox?.id,
      };
    const { nav } = this.#ws;
    // (TZUZD20X) A list that may only be looked at takes nothing new: it's written for the Inbox,
    // in a card over the page (as I does).
    const elsewhere = this.#onlyLooked(how.listId);
    if (elsewhere) {
      place = { section: null };
      how = {
        ...(how.kind ? { kind: how.kind } : {}),
        listId: this.#ws.data.view.inbox?.id,
        floating: true,
        centered: true,
      };
    }
    // (1Gbh2nbZ) A notebook and the Notes view make only notes.
    const kind =
      (nav.notesOnly && !elsewhere) || (!!how.listId && nav.isNotebook(how.listId))
        ? 'note'
        : (how.kind ?? this.#kind);
    // (S0eHUMHo) The notebook layout: no card, the note is made at once and opened beside the
    // notes (a sheet on phones), its title selected. The Inbox's quick add (I) stays a card.
    if (kind === 'note' && nav.bookLayout && !how.centered) {
      void this.#newNote(how.listId ?? nav.list?.id ?? this.#ws.data.view.inbox?.id, place);
      return;
    }
    this.newCardCrowded = false;
    this.#cardView = untrack(() => this.#ws.nav.current);
    const { instant: _instant, ...card } = how;
    this.newCard = { ...place, ...card, ...(kind ? { kind } : {}), key: ++this.#newCardCount };
    addStep('card', { floating: !!how.floating, inbox: !!how.listId, beside: !!place.beside });
  };

  /** Whether a new task for `listId` (null: the list shown) would go where one may only look */
  #onlyLooked(listId?: string | null): boolean {
    const id = listId ?? this.#ws.nav.list?.id;
    return !!id && onlyLooks(id);
  }

  /**
   * A note made at once as "New note <date>" and opened (addTask opens a note), its title
   * focused and selected: typing replaces it, or the note's text is written straight away.
   */
  async #newNote(listId: string | undefined, place: Place) {
    if (!listId) return;
    const { act, sel } = this.#ws;
    const id = await act.addTask({
      title: `${m.new_note()} ${formatDate(now())}`,
      listId,
      kind: 'note',
      section: place.section,
      ...(place.beside ? { beside: place.beside } : {}),
      ...(place.pinned ? { pinnedAt: now().toISOString() } : {}),
      start: null,
      reminders: [],
      repeat: null,
      tags: [],
      priority: 0,
    });
    if (id) sel.titleFocus = sel.titleSelect = id;
    addStep('note made');
  }

  /**
   * Desktop, the Inbox's + in the sidebar and I: a new task for the Inbox, wherever you are, in a
   * card floating in the middle of the screen (CUffTtZF).
   */
  openInInbox = () => {
    const inbox = this.#ws.data.view.inbox;
    if (!inbox) return;
    this.openNewCard({ section: null }, { floating: true, centered: true, listId: inbox.id });
  };

  /**
   * Desktop, a list: T with nothing under the pointer writes the new task in a card at the end of
   * its tasks without a section.
   */
  // (`withKind`'s note handed on: it doesn't last past the glide's await.)
  openCardAtTop = () => void this.openNewCardNear({ section: null }, null, this.#kind);

  /** Desktop, a view of tasks from several lists: the new task's card at its top. */
  openCardHere = () => this.openNewCard({ section: null });

  /**
   * Desktop, the header's + menu (and T, N or the palette's New task where nothing nearer takes
   * them): a board's first column, the end of a list's tasks without a section, a smart view's
   * board's card in the middle, else the top of the view.
   */
  addFromHeader = (kind?: 'note') =>
    this.withKind(kind, () => {
      const { nav, board } = this.#ws;
      // (A board grouped by date, priority or tag has no Add task in its columns.) The first
      // column in sight: the board scrolled sideways, the first one's card opened out of sight,
      // under the sidebar's edge (8JcpedDy).
      const add = firstInSight(board.boardEl);
      if (nav.board && add) add.click();
      // A smart view's board (Sk7dTdLv): its columns are groups, no place of their own: the card
      // floats in the middle, as the Inbox's + does, with the view's date.
      else if (nav.board && !nav.list)
        this.openNewCard({ section: null }, { floating: true, centered: true });
      else if (nav.list) this.openCardAtTop();
      else this.openCardHere();
    });

  /** Runs `open` (a click on some +) so that the card it opens is a note's (N) when `kind` says. */
  withKind(kind: 'note' | undefined, open: () => void) {
    this.#kind = kind;
    try {
      open();
    } finally {
      this.#kind = undefined;
    }
  }

  /**
   * A view of tasks from several lists (Upcoming, Today, a tag): the group a task is shown in,
   * with the date a new task written there gets (the group's day in Upcoming; else the view's).
   */
  groupOf(id: string): NonNullable<NewCard['group']> | null {
    const task = this.#shownInView(id);
    const g = task && this.#groups().find((x) => x.tasks.some((t) => t.id === task.id));
    return g ? this.#groupPlace(g.key) : null;
  }

  /** Group `key` of the view, with the date a new task written in it gets */
  #groupPlace(key: string): NonNullable<NewCard['group']> {
    const { model, nav } = this.#ws;
    let due = model.defaultStart;
    // Today's Overdue: today (a new task can't be overdue; CvO3DsPp).
    if (key === OVERDUE) due = { date: nav.today, time: null };
    else if (model.config.group === 'due') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(key)) due = { date: key, time: null };
      else if (key === 'none') due = null;
      // Later: the first day it starts (as a task dropped into it gets, groupChanges).
      else if (key === 'later') due = { date: addDays(nav.today, 7), time: null };
    }
    return { key, due };
  }

  /**
   * A new task written in group `g` of a view of tasks from several lists stays in it: grouped by
   * date (not Overdue or This Evening: a new task is neither) or by list, or not grouped. Grouped
   * by priority or tag it would get only the group's date (#groupPlace) and show up in another.
   * Pinned, whatever the grouping: its new task is added pinned (as a list's Pinned, xjJHQeZp).
   */
  takesAdd(g: TaskGroup) {
    const { config } = this.#ws.model;
    if (g.key === PINNED) return true;
    if (g.key === OVERDUE || g.key === EVENING) return false;
    if (config.group === 'list')
      return this.#ws.data.view.lists.some((l) => l.id === g.key && changeable(l));
    // The Notes view by when changed (GiCPzQ4c): a new note is this week's
    if (config.group === 'changed') return g.key === NOTES_WEEK;
    return config.group === 'none' || config.group === 'due';
  }

  /**
   * Desktop, a view of tasks from several lists: some group of it has its own Add a task (one with
   * tasks that takesAdd). Else one ends the view. Read from the view's groups, not a drag's (empty
   * groups come and go then), so nothing comes or goes mid-drag (UHUnulWx). Not Pinned's: its
   * new tasks are pinned, the end's are for the others.
   */
  get groupAdds() {
    return this.#ws.model.smartGroups.some(
      (g) => g.key !== PINNED && g.tasks.length > 0 && this.takesAdd(g),
    );
  }

  /** Desktop, the Add a task ending a view of tasks from several lists: the card right above it */
  openAtEnd = () => this.openNewCard({ section: null }, { atEnd: true });

  /**
   * Desktop, a group's Add a task in a view of tasks from several lists (UHUnulWx): the new task
   * written at the group's end (below its last open task), with the group's date, in its list when
   * grouped by list. (At the group's top if that task isn't shown after all.)
   */
  openInGroup = (g: TaskGroup) => {
    const last = g.tasks.findLast((t) => !t.completedAt) ?? g.tasks.at(-1);
    if (last && this.openBelowInView(last.id)) return;
    const group = this.#groupPlace(g.key);
    this.openNewCard(
      { section: null, ...this.#pinnedIn(group) },
      { group, ...this.#groupList(group) },
    );
  };

  /**
   * The groups a new task can be written in, as shown: a view of tasks from several lists'; a
   * list's not grouped by section; a list grouped by section has only its Pinned (its sections
   * are places of their own). None on a board (its columns are).
   */
  #groups(): TaskGroup[] {
    const { model, nav } = this.#ws;
    if (!nav.list) return model.smartGroups;
    if (nav.board) return [];
    // Grouped by priority or tag: a new task gets only a group's date so far (17mxOKw1), so it
    // would jump out of the group it was written in; only Pinned is a place there.
    if (!model.bySection)
      return model.config.group === 'priority' || model.config.group === 'tag'
        ? model.listGroups.filter((g) => g.key === PINNED)
        : model.listGroups;
    return [{ key: PINNED, label: null, tasks: model.listPinned }];
  }

  /**
   * Phones: + let go beside task `id` (above it: `before`): where the new task goes. In a group of
   * the view (Today's, Upcoming's days, a list grouped by date or priority, a list's Pinned) it's
   * written in that group, with its date (Overdue: today), pinned in Pinned (as Pinned's Add a
   * task, 7z2xztas), in the group's list when grouped by list; on an area's page, in that task's
   * list (not its first; CvO3DsPp).
   */
  dropPlace(
    id: string,
    before: boolean,
  ): { place: Place; listId: string | null; group: NewCard['group'] | null } {
    const { data, model, nav } = this.#ws;
    const task = data.view.tasks.get(id);
    const group = this.groupOf(id);
    // In a view of tasks from several lists, beside the top task it shows (as T, openBelowInView).
    const by = this.#shownInView(id) ?? task;
    const place: Place = {
      section: nav.list ? (task?.section ?? null) : null,
      beside: { id: by?.id ?? id, before },
      ...this.#pinnedIn(group),
    };
    const listId =
      (group && this.#groupList(group).listId) ||
      (task && model.sublists.some((l) => l.id === task.listId) ? task.listId : null);
    return { place, listId, group };
  }

  /**
   * Written in a group that's Pinned: the new task is added pinned, as a list's Pinned's
   * (7z2xztas); in a view of tasks from several lists whatever list it goes to (xjJHQeZp).
   */
  #pinnedIn(group: { key: string } | null | undefined): Pick<Place, 'pinned'> {
    if (group?.key !== PINNED) return {};
    return { pinned: this.#ws.nav.list ? true : 'view' };
  }

  /**
   * Grouped by list: the group's list. Pinned, Overdue and This Evening are groups whatever the
   * grouping, with no list of their own: the view's then.
   */
  #groupList(group: NonNullable<NewCard['group']>): { listId?: string } {
    const { model, data } = this.#ws;
    return model.config.group === 'list' && data.view.lists.some((l) => l.id === group.key)
      ? { listId: group.key }
      : {};
  }

  /** The task `id` is, or is a subtask of, that the view shows in one of its groups */
  #shownInView(id: string): Task | null {
    const { data } = this.#ws;
    const groups = this.#groups();
    const shown = (t: Task) => groups.some((g) => g.tasks.some((x) => x.id === t.id));
    let task = data.view.tasks.get(id);
    while (task && !shown(task)) task = task.parent ? data.view.tasks.get(task.parent) : undefined;
    return task ?? null;
  }

  /**
   * T / N over a view of tasks from several lists: a new task written right below `id` (its top
   * task shown in the view), in its group, with the group's date (and its list, grouped by list).
   */
  openBelowInView = (id: string, kind?: 'note') => {
    const group = this.groupOf(id);
    const task = this.#shownInView(id);
    if (!group || !task) return false;
    this.openNewCard(
      { section: null, beside: { id: task.id, before: false }, ...this.#pinnedIn(group) },
      {
        group,
        ...this.#groupList(group),
        ...(kind ? { kind } : {}),
      },
    );
    return true;
  };

  /**
   * Phones, + in a view of tasks from several lists: the new task written in place, in the first
   * group in view (above its first task in view, with the group's date). Nothing shown: at the
   * view's top.
   */
  openInView = async () => {
    const view = document.querySelector('main [data-testid=smart-view]');
    const top = view?.getBoundingClientRect().top ?? 0;
    const row = [...(view?.querySelectorAll<HTMLElement>('[data-testid=task]') ?? [])].find(
      // Not one hidden under a sticky heading
      (r) => r.getBoundingClientRect().bottom > top + 48,
    );
    const id = row?.closest<HTMLElement>('[data-task-id]')?.dataset.taskId;
    const task = id ? this.#shownInView(id) : null;
    const group = task ? this.groupOf(task.id) : null;
    if (!task || !group) this.openNewCard({ section: null });
    else {
      this.openNewCard(
        { section: null, beside: { id: task.id, before: true } },
        { group, ...this.#groupList(group) },
      );
    }
    // Not shown in the view after all: floating over it.
    await tick();
    if (
      this.newCard &&
      !document.querySelector('main :is([data-testid=new-task-card], [data-new-task-mark])')
    ) {
      addStep('card not in the view: floating');
      this.newCard = { ...this.newCard, floating: true };
    }
  };

  /**
   * The new task's card goes with the list's tasks without a section (or the view's): a sorted
   * list's Add a task gives way to it.
   */
  get cardAtTop() {
    const c = this.newCard;
    return (
      !!c && !c.floating && !c.beside && !c.group && !c.pinned && !c.atEnd && c.section === null
    );
  }

  /**
   * Phones: + writes the new task where it goes, if that's in the list on screen and near what's
   * in view (scrolled to), else in a card floating over the page.
   */
  openNewCardNear = async (
    place: Place | null,
    listId: string | null = null,
    /** A note's card (given here: `withKind` doesn't last past the glide's await) */
    kind?: 'note',
    /** The view's group it's written in (dropPlace) */
    group?: NewCard['group'] | null,
  ) => {
    actionLabel('new');
    const { nav, model } = this.#ws;
    // (Its card comes over the page, for the Inbox: nothing to scroll to.)
    if (nav.list?.kind !== 'area' && this.#onlyLooked(listId))
      return this.openNewCard({ section: null }, kind ? { kind } : {});
    // (S0eHUMHo) The notebook layout makes the note at once, opened in its sheet: no card to
    // scroll to, and the keyboard + primed stays for the sheet's title.
    if (nav.bookLayout)
      return this.openNewCard(place ?? { section: null }, listId ? { listId } : {});
    // + primed the keyboard to overlay the page (for the sheet); the card has it resize the page.
    releaseKeyboard();
    // A view of tasks from several lists: in the first group in view.
    if (!place && !listId && !nav.list && document.querySelector('main [data-testid=smart-view]'))
      return this.openInView();
    const at = place ?? { section: null };
    // (An area's page shows its lists' tasks; a view of tasks from several lists, the task it's
    // written beside.)
    const here = nav.list
      ? !listId || listId === nav.list.id || model.sublists.some((l) => l.id === listId)
      : !!at.beside && !!document.querySelector('main [data-testid=smart-view]');
    // A board column's Add task is in view, and so is the end of its column. Further down the
    // list, out of sight (a new task goes to the end, ZxXsCbuv): written in a card floating over
    // the page, the list where it was; it's scrolled to once it's added (HsQVRTru: the
    // list moved as + was tapped, then again as the keyboard came, OTaOkWs8). In sight but low:
    // the list glides a little to make the card's room.
    const room = this.#ws.shell.phone ? PHONE_ROOM : DESKTOP_ROOM;
    // Phones: the keyboard + primed will take the screen's bottom as the card opens (the page
    // resizing for it): what it will cover isn't in view. Opened right above the screen's
    // bottom, the card went under it, and the list scrolled a second time to bring it back (YHRwKuaI).
    const end = (this.#ws.shell.phone && keyboardComing()) || undefined;
    const near =
      here &&
      (!!nav.board || nearView(at, room, end) || (inSight(at) && (await glideTo(at, room, end))));
    const how = {
      ...(kind ? { kind } : {}),
      ...(group ? { group } : {}),
      ...(listId ? { listId } : {}),
    };
    this.openNewCard(at, near ? how : { ...how, floating: true });
    if (!near) return;
    // Its place isn't shown after all (a list sorted another way): floating instead.
    await tick();
    if (
      this.newCard &&
      !document.querySelector('main :is([data-testid=new-task-card], [data-new-task-mark])')
    ) {
      addStep('card not in the list: floating');
      this.newCard = { ...this.newCard, floating: true };
    }
  };

  /**
   * Adds the card's task if it has a title: what's typed is saved when its field lets go. Whether
   * it was added (in place, the card then goes by itself, shrinking into the task's row).
   */
  submitNewCard = () => {
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      active.closest('[data-testid=new-task-card],[data-testid=new-task-panel]')
    )
      active.blur();
    return this.newCardEl?.submit() ?? false;
  };

  /**
   * Desktop: the new task moves into the side panel (its enlarge button), or back in place, with
   * everything written so far; as an open task does.
   */
  expandNewCard = (expanded = true) => {
    const c = this.newCard;
    const el = this.newCardEl;
    if (!c || !el || !!c.expanded === expanded) return;
    addStep(expanded ? 'card enlarged' : 'card back in place');
    // The panel shows this one: another task open there closes.
    if (expanded) this.#ws.sel.selectedId = null;
    this.newCard = { ...c, expanded, from: el.handOff() };
  };

  /** Adds the card's task if it has a title, and closes it. */
  closeNewCard = () => {
    // (Shift+Enter's card, added already: no next one follows.)
    this.chaining = false;
    if (!this.submitNewCard()) this.dropNewCard();
  };

  /** Closes the card without adding anything: in place, it folds away. */
  dropNewCard = () => {
    addStep('card dropped');
    this.chaining = false;
    markFolding('new');
    this.newCard = null;
  };

  /** The list's task under the mouse (a subtask: its top task), for T and N */
  hoveredTask(): Task | null {
    const row = document.querySelector<HTMLElement>('main [data-testid=task]:hover');
    return this.#topTask(row?.closest<HTMLElement>('[data-task-id]')?.dataset.taskId);
  }

  /** The open task (highlighted in the list, a subtask: its top task), for T and N */
  openTask(): Task | null {
    const { sel } = this.#ws;
    if (sel.picked.size > 1) return null;
    return this.#topTask(sel.selectedId ?? undefined);
  }

  /** In a list, its open top task `id` is or is under; elsewhere the open task itself. */
  #topTask(id: string | undefined): Task | null {
    if (!id) return null;
    const { nav, data } = this.#ws;
    const list = nav.list;
    if (!list) {
      const task = data.view.tasks.get(id);
      return task && !task.completedAt && !task.deletedAt ? task : null;
    }
    let task = list.open.find((t) => t.id === id);
    while (task?.parent) task = list.open.find((t) => t.id === task!.parent);
    return task ?? null;
  }
}
