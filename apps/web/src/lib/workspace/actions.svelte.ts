/* eslint-disable svelte/prefer-svelte-reactivity -- Maps, Sets and Dates here are built fresh and never mutated. */
import { saving } from '#lib/saving.js';
import { guide } from '#lib/guide.svelte.js';
import { intoNotebook } from './notebooks.js';
import type { TaskKey } from '#lib/task-keys.js';
import { actionLabel } from '#lib/telemetry-span.js';
import { viewInset } from '#lib/glass.js';
import { slowed } from '#lib/animation-speed.js';
import { confirm } from '#lib/haptics.js';
import { reveal, stopGlide } from '#lib/scroll-motion.svelte.js';
import { SHEET_HALF } from '#lib/sheet.js';
import { heightWithoutKeyboard } from '#lib/keyboard.svelte.js';
import { attachFiles } from '#lib/waiting-files.js';
import { stored } from '#lib/stored.svelte.js';
import { rememberTask } from '#lib/nav.svelte.js';
import {
  completeChanges,
  completeItem,
  createItem,
  descendantIds,
  duplicateItem,
  itemPayload,
  newIdNow,
  newRecord,
  type Due,
  itemChanges,
  type ItemFields,
  type ItemValues,
  moveTree,
  orderAtEnd,
  orderBetween,
  skipChanges,
  skipItem,
  takeBackCopy,
  trashTree,
  undoComplete,
  updateChecklist,
  updateItem,
  updateItems,
  withDefaultReminder,
} from '@ensydo/kernel';
import { feedback } from '#lib/feedback.svelte.js';
import { app } from '#lib/app.svelte.js';
import { wanted } from '#lib/rows-window.svelte.js';
import { formatSize } from '#lib/attachments.js';
import { dayInText, dueLabel } from '#lib/dates.js';
import { m } from '#lib/i18n.js';
import {
  checkPauseMs,
  checking,
  reducedMotion,
  flashTask,
  markGroupFold,
  markLeaving,
  markMoving,
  markRegrouping,
  MOTION,
  QUICK_MARK_MS,
  CLOSE_MS,
  closingFirst,
} from '#lib/motion.svelte.js';
import { parseQuickAdd, silentReading } from '#lib/quickadd.js';
import {
  listFromStorage,
  hotListFromStorage,
  sectionGroups,
  withTag,
  type List,
  type Task,
} from '#lib/tasks.js';
import { tips } from '#lib/tips.svelte.js';
import { undoable } from '#lib/undo.js';
import { plainTitle } from '#lib/links.js';
import { linkTitles, linkTitlesOn, linksToTitle, withLinkTitles } from '#lib/link-titles.js';
import { taskLinkCode } from '#lib/task-links.svelte.js';
import { reportError } from '#lib/report.js';
import { keptDrafts } from '#lib/kept-draft.svelte.js';
import { keptEdits } from '#lib/kept-edits.js';
import { reportAddLoss } from '#lib/add-trail.js';
import type { NewTask } from '#lib/new-task.js';
import { completeBack, leftOf, putBack, undoItems, writeLeft } from './put-back.js';
import { NOTE_PREFIX } from './views.js';
import type { Workspace } from './workspace.svelte.js';

/** How long after it's added a new task is checked to be still there */
const STAYS_CHECK_MS = 20_000;

/** Where a task is: its list, the task it's under and its section */
export interface Place {
  listId: string;
  parent: string | null;
  section: string | null;
}

/** The order and section for a task right above or below another one in the list */
export function besideOrder(list: List, beside: { id: string; before: boolean }) {
  for (const g of sectionGroups(list)) {
    const i = g.tasks.findIndex((t) => t.id === beside.id);
    if (i < 0) continue;
    const [a, b] = beside.before ? [g.tasks[i - 1], g.tasks[i]] : [g.tasks[i], g.tasks[i + 1]];
    return {
      order: orderBetween(a?.order ?? null, b?.order ?? null),
      section: g.section?.id ?? null,
    };
  }
  return null;
}

/**
 * Phones: where + puts a new task: on a board, the column in view (the one nearest the board's
 * middle; "No section" too); in a list, the first section whose heading is in sight, else the
 * one scrolled into (its heading above the view). Null: none (the tasks without a section).
 */
export function sectionInSight(): { section: string | null; listId?: string } | null {
  const board = document.querySelector<HTMLElement>('main [data-testid=board]');
  if (board) {
    const b = board.getBoundingClientRect();
    const middle = b.left + b.width / 2;
    let best: { section: string | null; off: number } | null = null;
    // Sections' columns only: not Completed, nor Add section.
    for (const el of board.querySelectorAll<HTMLElement>('[data-column-section]')) {
      const r = el.getBoundingClientRect();
      const off = Math.abs(r.left + r.width / 2 - middle);
      if (!best || off < best.off) best = { section: el.dataset.columnSection || null, off };
    }
    if (best) return { section: best.section };
    // An area's board (owXoeCwF): the list of the column in view, its tasks without a section.
    let near: { listId: string; off: number } | null = null;
    for (const el of board.querySelectorAll<HTMLElement>('[data-column-list]')) {
      const r = el.getBoundingClientRect();
      const off = Math.abs(r.left + r.width / 2 - middle);
      if (!near || off < near.off) near = { listId: el.dataset.columnList!, off };
    }
    return near && { section: null, listId: near.listId };
  }
  // Headings only (not their parts), below what sticks at the list's top: the filter bar pinned
  // there covers the heading before, held at its part's end (idScs9jR: Go to › Todo, then + added
  // to Backlog).
  let inside: { section: string } | null = null;
  for (const el of document.querySelectorAll<HTMLElement>(
    'main [data-section-heading][data-section-id]',
  )) {
    const scroller = el.closest('.overflow-y-auto') ?? document.documentElement;
    const stuck = scroller.querySelector<HTMLElement>('[data-sticky-top]')?.offsetHeight ?? 0;
    // (From where the view starts: below the glass header, lib/glass.ts.)
    const top = Math.max(scroller.getBoundingClientRect().top, 0) + viewInset(scroller) + stuck;
    const r = el.getBoundingClientRect();
    if (r.top >= top - 1 && r.bottom <= innerHeight) return { section: el.dataset.sectionId! };
    // Scrolled past: the view is in that section's tasks, unless a later heading is in sight.
    if (r.top < top - 1) inside = { section: el.dataset.sectionId! };
  }
  return inside;
}

/**
 * How far the phone's task sheet, resting half open, covers `list` from its bottom (px).
 * `coming`: the sheet is about to open (not built yet): as far as it can, half the screen.
 */
function sheetOver(list: Element, coming = false): number {
  const sheet = document.querySelector<HTMLElement>('[data-testid=task-sheet]');
  if (!sheet) {
    if (!coming) return 0;
    const r = list.getBoundingClientRect();
    return Math.max(
      0,
      Math.min(r.height, r.bottom - (innerHeight - Math.round(innerHeight * SHEET_HALF))),
    );
  }
  // Where it rests (less than half the screen when what it holds is short), else at most half.
  const covers = parseFloat(sheet.dataset.covers ?? '');
  const top =
    innerHeight -
    (covers > 0 ? covers : Math.min(sheet.offsetHeight, Math.round(innerHeight * SHEET_HALF)));
  const r = list.getBoundingClientRect();
  return Math.max(0, Math.min(r.height, r.bottom - top));
}

/**
 * Scrolls a task just added into view (in a board, its column too), once it's shown, and lights
 * it up for a moment so it's found. Not shown in this view (another list, another day): nothing.
 * `after`: waits that long first (ms), for what's moving around it to settle. `center`: in the
 * middle of the screen (a task looked for, as from search), not just in view; above the phone's
 * task sheet when its details open there. `arrive`: there at once, no glide (a link the page
 * started with, oK7mVfLD: it shows the list at the task from its first frame), `sheet` too
 * when its details are about to open in the phone's sheet.
 */
export function revealTask(
  id: string,
  after = 0,
  center = false,
  arrive: { sheet: boolean } | null = null,
) {
  // Without motion nothing unfolds or shrinks into it: lit as it comes (LndxeAQZ).
  if (reducedMotion()) after = 0;
  // Lit once it shows (a card shrinking into it: once it's gone), so the light is seen whole.
  // Looked for (`center`): once it has been scrolled to, which can take a while in a long list.
  if (center) {
    /* lit in look() */
  } else if (after) setTimeout(() => flashTask(id), slowed(after));
  else flashTask(id);
  const until = performance.now() + after + 1500;
  // Looked for: the list can still be laid out anew after it got there (a board's column as it
  // settles on start, back at its top: juekyAmi), so it's watched that long, unless the user
  // scrolls meanwhile.
  const watchUntil = center ? performance.now() + after + 3000 : 0;
  let user = false;
  if (center) {
    const stop = () => (user = true);
    const types = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    for (const type of types) addEventListener(type, stop, { passive: true, capture: true });
    setTimeout(
      () => types.forEach((type) => removeEventListener(type, stop, { capture: true })),
      watchUntil - performance.now(),
    );
  }
  let lit = false;
  // Rendered even if it's far down a long list (WindowedRows), until it's been scrolled to.
  wanted.add(id);
  const find = () =>
    // Its row first: a card in place that just closed into it is still there for a moment, and
    // has margins of its own (phones: the round buttons' room), so it scrolled on past the row.
    document.querySelector<HTMLElement>(`main [data-testid=task][data-task-id="${id}"]`) ??
    document.querySelector<HTMLElement>(`main [data-task-id="${id}"]`);
  /** Still in sight (above the phone's sheet), as it was scrolled; else looked for again */
  const watch = (row: HTMLElement) => {
    if (user || performance.now() >= watchUntil) return;
    const list = row.closest<HTMLElement>('.overflow-y-auto');
    if (!row.isConnected || find() !== row || !list) return look();
    const l = list.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    if (r.bottom < l.top + 8 || r.top > l.bottom - sheetOver(list) - 8) look();
    else setTimeout(() => watch(row), 200);
  };
  const look = () => {
    const row = find();
    if (row || performance.now() >= until)
      setTimeout(() => wanted.delete(id), Math.max(1000, watchUntil - performance.now()));
    if (row) {
      // Clear of what sticks to the list's top (the add field), not under it.
      const list = row.closest<HTMLElement>('.overflow-y-auto');
      const stuck = list?.querySelector<HTMLElement>('[data-sticky-top]')?.offsetHeight ?? 0;
      // A section heading sticks under the field too.
      const heading = list?.querySelector<HTMLElement>('[data-sticky-heading]')?.offsetHeight ?? 0;
      row.style.scrollMarginTop = center ? '' : `${stuck + heading + 8}px`;
      // Its details in the phone's sheet: in the middle of what the half-open sheet leaves.
      const covered = list ? sheetOver(list, !!arrive?.sheet) : 0;
      row.style.scrollMarginBottom = center ? (covered ? `${covered}px` : '') : '16px';
      const at = center ? 'center' : 'nearest';
      // Arriving on a phone: the rows above it laid out as they are, not at a placeholder's
      // height (layout.css, content-visibility), so it's where it was put (as in rowToMiddle);
      // they grew after the jump and pushed it 760 px down. (Not on desktops: there the rows
      // laid out out of sight moved boxes, layout-shift.spec.)
      const near = arrive?.sheet && list ? laidOutAbove(list, row) : [];
      // Our glide, which says when it's there.
      void reveal(row, { block: at, inline: at, instant: !!arrive }).then(() => {
        letGo(near);
        if (!center) return;
        if (!lit) flashTask(id);
        lit = true;
        setTimeout(() => watch(row), 200);
      });
    } else if (performance.now() < until) requestAnimationFrame(look);
    else if (center && !lit) flashTask(id);
  };
  if (after) setTimeout(look, slowed(after));
  else requestAnimationFrame(look);
}

/** The part of `list` in sight: below what sticks to its top, above the phone's round buttons */
function inSight(list: HTMLElement) {
  const l = list.getBoundingClientRect();
  // (Below the glass header laid over its top, lib/glass.ts.)
  const top =
    l.top +
    list.clientTop +
    viewInset(list) +
    (list.querySelector<HTMLElement>('[data-sticky-top]')?.offsetHeight ?? 0);
  const fab = document.querySelector<HTMLElement>('[data-testid=fab-go]')?.getBoundingClientRect();
  const end = l.top + list.clientTop + list.clientHeight;
  const bottom = Math.min(end, fab?.height ? fab.top : Infinity);
  return { top, bottom, end };
}

/**
 * A task looked for (a link, search, Back to it) about to open: the list jumps at once to have the
 * row in the middle (of the screen without the keyboard), so its card opens over it there and
 * closes back there, not from below the screen (fBB2q22k) nor off its top (TvQO8oeO). On a board its column comes into view first (the
 * board jumps sideways to have it in the middle), then the row in it. Call it before it's opened:
 * the card opens where its row is on the screen. `away`: only if the row is wholly out of sight
 * (a card opening, whoever opened it: not a row clicked at the list's edge).
 */
export function rowToMiddle(id: string, { away = false } = {}) {
  const row = document.querySelector<HTMLElement>(
    `main [data-testid=task][data-task-id="${CSS.escape(id)}"]`,
  );
  if (!row) return;
  const column = row.closest<HTMLElement>('[data-board-column]');
  const board = column?.closest<HTMLElement>('[data-testid=board]');
  if (column && board) {
    const b = board.getBoundingClientRect();
    const c = column.getBoundingClientRect();
    const out = away
      ? c.right <= b.left || c.left >= b.right
      : c.left < b.left || c.right > b.right;
    if (out) {
      stopGlide(board);
      board.scrollLeft += c.left + c.width / 2 - (b.left + b.width / 2);
    }
  }
  const list = row.closest<HTMLElement>('.overflow-y-auto');
  if (!list) return;
  const { top, bottom, end } = inSight(list);
  const at = row.getBoundingClientRect();
  // (A row by the round buttons shows beside them, through the glass: in sight for a card
  // opening, as it was tapped there.)
  if (away && at.bottom > top && at.top < end) return;
  // Looked for: in the middle of the screen even when it's in sight (TvQO8oeO: always
  // open task links in the middle of the screen), the screen as it is without the keyboard:
  // search's goes away as a result is picked, and the middle of what it left was near the top.
  // (Touch screens only: a desktop window made shorter isn't a keyboard.)
  const touch = document.documentElement.dataset.pointer === 'touch';
  const kb = away || !touch ? 0 : heightWithoutKeyboard() - innerHeight;
  const mid = (top + bottom + (kb > 80 ? kb : 0)) / 2;
  // The rows that come into sight above it laid out as they are, not at a placeholder's height
  // (layout.css, content-visibility): else they grew after the jump and pushed it down.
  const near = laidOutAbove(list, row);
  stopGlide(list);
  const r = row.getBoundingClientRect();
  // (Never so low that the row starts below what's in sight now.)
  const to = away ? (top + bottom) / 2 : Math.min(mid, bottom - r.height / 2);
  list.scrollTop += r.top + r.height / 2 - to;
  letGo(near);
}

/**
 * The 30 rows above `row` in `list` (and it) laid out as they are, not at a placeholder's height
 * (layout.css, content-visibility): to put the list at it in one go. Returns them, for `letGo`.
 */
function laidOutAbove(list: HTMLElement, row: HTMLElement) {
  const rows = [...list.querySelectorAll<HTMLElement>('main [data-testid=task]')];
  const i = rows.indexOf(row);
  const near = rows.slice(Math.max(0, i - 30), i + 1).filter((el) => !el.style.contentVisibility);
  for (const el of near) el.style.contentVisibility = 'visible';
  return near;
}

/**
 * Back to skipped when out of sight (layout.css), once drawn where they were put and out of sight:
 * a row in sight whose `content-visibility` goes back to `auto` is skipped for a frame, and Chrome
 * counts what's in it as moved there from nowhere when it's drawn again (a phone's link start,
 * 0.31–0.97 in telemetry, yUkAIM7o).
 */
function letGo(els: HTMLElement[]) {
  if (!els.length) return;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      let left = els.length;
      const away = new IntersectionObserver((entries) => {
        for (const e of entries) {
          if (e.isIntersecting) continue;
          away.unobserve(e.target);
          (e.target as HTMLElement).style.removeProperty('content-visibility');
          if (--left === 0) away.disconnect();
        }
      });
      for (const el of els) away.observe(el);
    }),
  );
}

/**
 * Undo for trashing: the tasks come back, their rows unfolding, and are lit once they're there.
 * Without those deleted for good since; `first`: not without the first, whose subtasks the others
 * are.
 */
export async function restore(
  data: Pick<Workspace['data'], 'updateItems'>,
  tasks: Task[],
  first = false,
) {
  for (const t of tasks) markMoving(t.id, QUICK_MARK_MS);
  // One write for all of them (a batch's Undo too), not one edit per task.
  const updates = tasks.map((t) => ({ id: t.id, changes: { deletedAt: null } }));
  let back: { id: string }[] = tasks;
  await data.updateItems(updates, async (engine) => {
    back = await writeLeft(engine, updates, (u) => updateItems(engine, u), first);
  });
  if (back[0]) revealTask(back[0].id, MOTION.move);
}

/** What can be done to tasks: add, complete, change, move, delete. */
export class TaskActions {
  readonly #ws!: Workspace;

  /** Subtasks folded away under their parent, on this device. */
  readonly foldedSubtasks = stored<string[]>('ensydo:folded-subtasks', []);

  /** The task added last, and when: set by hand right after, its date and such teach quick add */
  #added: { id: string; at: number } | null = null;
  /**
   * The last order a new task got here, by list and section: the view can lag behind an add
   * typed right after another (ZxXsCbuv), so the next one goes after this one.
   */
  #ends = new Map<string, string>();
  /** The last change made from a task's menu (desktop): the same to the next task teaches picking several */
  #lastMenu: { kind: string; id: string; at: number } | null = null;

  /** A new task's date, priority, tags or list set by hand right after it was added (tips.svelte.ts) */
  #setAfterAdding(id: string) {
    if (this.#added?.id !== id) return;
    if (Date.now() - this.#added.at < 60_000) tips.slow('quick-add');
    this.#added = null;
  }

  /** The same change from the menu of one task after another, on a desktop (tips.svelte.ts) */
  #oneByOne(kind: string, id: string) {
    if (this.#ws.shell.phone || this.#ws.sel.picked.size) return;
    const last = this.#lastMenu;
    if (last && last.kind === kind && last.id !== id && Date.now() - last.at < 120_000)
      tips.slow('pick-several');
    this.#lastMenu = { kind, id, at: Date.now() };
  }

  constructor(ws: Workspace) {
    this.#ws = ws;
  }

  get #view() {
    return this.#ws.data.view;
  }
  get #edit() {
    return this.#ws.data.edit;
  }
  get #engine() {
    return this.#ws.data.engine;
  }
  /** A task's fields, shown at once (data.updateItem) */
  get #update() {
    return this.#ws.data.updateItem;
  }
  /**
   * A task's stored fields (`view` can lag behind the last edit), read before it's ticked: if that
   * fails (a full disk closed the database), it isn't ticked, and says so.
   */
  async #fields(id: string): Promise<ItemFields | null> {
    const rec = await this.#engine()
      .storage.get(id)
      .catch((err: unknown) => {
        this.#ws.data.notSaved(err);
        throw err;
      });
    return rec?.payload?.type === 'item' ? rec.payload.fields : null;
  }

  /**
   * At the end of its list's tasks without a section, or of its section, then shown. `into`: called
   * with its id before the list is read again (a new task's card shrinking into its row).
   */
  addTask = async (
    { listId, beside, checklist, files, kind, drafted, ...values }: NewTask,
    { into }: { into?: (id: string) => void } = {},
  ) => {
    const { tag, current } = this.#ws.nav;
    const engine = this.#engine;
    if (tag) values.tags = withTag(values.tags, tag);
    // Filtered: it takes the filter's tags and person, and shows whatever it is (OLyuWU5R).
    const { filter } = this.#ws;
    if (filter.active) Object.assign(values, filter.forNew(values.tags, listId));
    const someday = !values.start && (values.someday ?? current === 'someday');
    // "note: …" makes a note (no date or reminders; a priority it may have), opened to write it.
    // (1Gbh2nbZ: a notebook and the Notes view take only notes.)
    const note =
      kind === 'note' ||
      NOTE_PREFIX.test(values.title) ||
      this.#ws.nav.isNotebook(listId) ||
      current === 'notes';
    const noteValues = note
      ? {
          kind: 'note' as const,
          title: values.title.replace(NOTE_PREFIX, '').trim(),
          start: null,
          reminders: [],
          repeat: null,
          deadline: null,
          deadlineReminders: [],
          completedAt: null,
        }
      : {};
    const reminder = note ? null : app.synced.defaultReminder.current;
    // Its ID chosen now, so one kept as the page goes away is told from one stored (kept-edits.ts).
    const chosen = newIdNow() ?? undefined;
    const written = withDefaultReminder(null, { ...values, someday, ...noteValues }, reminder);
    let elsewhere = () => false;
    const write = this.#edit(async () => {
      // Another tab added it, this one was left meanwhile: what was done to it there stays.
      if (chosen && elsewhere()) return chosen;
      // From the view: the list's open tasks are always in it. Read from storage, the whole
      // list was opened (its comments and history too; a busy 12k-record space was a 0.5 s frame
      // before the card could close, c4PmPug6). Only a list the view doesn't have yet is read.
      const target =
        this.#view.lists.find((l) => l.id === listId) ??
        (await hotListFromStorage(engine().storage, listId));
      let order: string;
      const near = beside && target ? besideOrder(target, beside) : null;
      if (near) {
        order = near.order;
        values.section = near.section;
      } else {
        // At the end of its section (none: of the tasks without one), so tasks typed one after
        // another keep their order (ZxXsCbuv).
        const section = values.section ?? null;
        const end = target ? orderAtEnd(target, section) : orderBetween(null, null);
        const key = `${listId} ${target?.sections.some((s) => s.id === section) ? section : ''}`;
        const given = this.#ends.get(key);
        order = given && given >= end ? orderBetween(given, null) : end;
        this.#ends.set(key, order);
      }
      const id = await createItem(
        engine(),
        listId,
        { ...written, section: values.section, order },
        chosen,
      );
      // Its row unfolds (before the list is read again, so the row comes in with it).
      markMoving(id, QUICK_MARK_MS);
      if (filter.active) filter.added.add(id);
      into?.(id);
      if (checklist && Object.keys(checklist).length)
        await updateChecklist(engine(), id, checklist);
      return id;
    });
    if (chosen && app.db)
      elsewhere = keptEdits.noteAct(
        app.db.name,
        {
          id: chosen,
          op: 'new',
          list: listId,
          values: { ...written },
          checklist,
          ...(drafted === undefined ? {} : { drafted: [drafted, Date.now()] }),
          ...(files?.length ? { files: true } : {}),
        },
        // (Until what it was saved as while written is gone too: that would open as a new task.)
        drafted !== undefined ? write.then(() => keptDrafts.written()) : write,
      );
    const id = await write;
    // Lit once it has unfolded. Added from a card that closes into its row: the card lights it
    // as it lands (FloatTaskCard), as an open task's (0gxeVdzP).
    if (id && !into) revealTask(id, MOTION.move);
    // Go to's recent tasks offer it (KESLTCry), as added (not marked Last open).
    if (id) rememberTask(id, 'added');
    if (id && note) this.#ws.sel.selectedId = id;
    // Not waited for: the task is added, its card closes and its row shows the files coming
    // (c0Z8SoSs). Waited for, the card stayed open for the whole upload.
    if (id && files?.length) void this.#attach(id, files);
    if (id) this.#added = { id, at: Date.now() };
    if (id) this.#checkStays(id, listId);
    if (id) this.#titleLinks(id);
    // A task (not a note) added while the guide waits for one: it's the guide's (guide.svelte.ts).
    if (id && !note) guide.send({ type: 'added', id });
    return id;
  };

  /**
   * Links in a new task's title and description become `[page title](url)` once the titles are in
   * (link-titles.ts, u16iJLeB), unless they were changed meanwhile. Links to tasks keep their chip.
   */
  #titleLinks(id: string) {
    if (!linkTitlesOn(app.synced.linkTitles.current, !!app.me)) return;
    const engine = this.#engine;
    const fields = async () => {
      const rec = (await engine().storage.get(id))?.payload;
      return rec?.type === 'item' && !rec.fields.deletedAt
        ? { title: rec.fields.title ?? '', body: rec.fields.body ?? '' }
        : null;
    };
    void (async () => {
      const now = await fields();
      const urls = now ? linksToTitle(`${now.title}\n${now.body}`, (u) => !!taskLinkCode(u)) : [];
      if (!urls.length) return;
      const titles = await linkTitles(urls);
      if (!titles.size) return;
      // As it is now: typed in meanwhile, only the links still bare change.
      const later = await fields();
      if (!later) return;
      const changes: { title?: string; body?: string } = {};
      const title = withLinkTitles(later.title, titles);
      const body = withLinkTitles(later.body, titles);
      if (title !== later.title) changes.title = title;
      if (body !== later.body) changes.body = body;
      if (changes.title !== undefined || changes.body !== undefined)
        await this.#update(id, changes, later.body);
    })().catch((err: unknown) => reportError('new task: link titles', err));
  }

  /**
   * A while after it's added, the new task must still be there: reported if it isn't (a sync
   * or a read that lost it, lJpkbOZ4). IDs and states only.
   */
  #checkStays(id: string, listId: string) {
    const engine = this.#engine;
    setTimeout(() => {
      void (async () => {
        // Moved to another list meanwhile is still there.
        const shown = this.#ws.data.view.tasks.get(id);
        if (shown && !shown.deletedAt) return;
        const list = await listFromStorage(engine().storage, listId);
        const task = list && [...list.open, ...list.done, ...list.trashed].find((t) => t.id === id);
        reportAddLoss('added task gone', {
          list: !!list,
          stored: !!task,
          deleted: !!task?.deletedAt,
          done: !!task?.completedAt,
          shown: !!shown,
          hidden: document.visibilityState === 'hidden',
        });
      })().catch((err: unknown) => reportError('add task: checking it stayed', err));
    }, STAYS_CHECK_MS);
  }

  /** Attaches files to a task just added, in the order they were picked (waiting-files.ts). */
  async #attach(id: string, files: File[]) {
    const limits = app.me?.files;
    if (!limits) return;
    const fit = files.filter((f) => f.size <= limits.maxFileBytes);
    for (const { name, size } of files)
      if (size > limits.maxFileBytes)
        feedback.warn({
          key: `attach:${name}`,
          message: m.attachment_too_big_size({ name, max: formatSize(limits.maxFileBytes) }),
        });
    const listId = (await this.#engine().storage.get(id))?.spaceId ?? '';
    await attachFiles({ id, taskId: id, listId }, fit);
  }

  /**
   * Checks a task off (`done`) or opens it again. Checked off, Undo opens it again (a repeating
   * one moves back, its completed copy dropped); `undo: false` leaves that to the caller, which
   * gets what puts it back (`completeAll`).
   *
   * A write from the tap on (`saving`): its check shows a moment before it's asked for, and a
   * reload the app makes in between lost it (LvfQ3dSJ).
   */
  toggle = (
    task: Task,
    done: boolean,
    { undo = true }: { undo?: boolean } = {},
  ): Promise<(() => Promise<unknown>) | undefined> => saving(this.#toggle(task, done, undo));

  async #toggle(task: Task, done: boolean, undo: boolean) {
    actionLabel(done ? 'check' : 'uncheck');
    // The row slides from the open tasks to the completed ones, or back.
    markMoving(task.id);
    if (!done) {
      await this.#update(task.id, { completedAt: null });
      return;
    }
    if (checking.has(task.id) || closingFirst.has(task.id)) return;
    let elsewhere = () => false;
    const write = this.#checkOff(task, undo, () => elsewhere());
    // The box shows it ticked from now on, but it's stored only after the pause below: a page that
    // goes away meanwhile hands it on (wfgdxuBA).
    const at = new Date().toISOString();
    const act = { id: task.id, op: 'done' as const, start: task.start, at };
    elsewhere = this.#ws.data.keepAct(act, write);
    return write;
  }

  /**
   * `toggle`'s check-off: the pause that shows it, then the write and its Undo; `elsewhere`:
   * whether another tab did it meanwhile (this one was left in the pause)
   */
  async #checkOff(
    task: Task,
    undo: boolean,
    elsewhere: () => boolean,
  ): Promise<(() => Promise<unknown>) | undefined> {
    const engine = this.#engine;
    // The guide's first task ticked off: minute 1 is done (guide.svelte.ts).
    guide.send({ type: 'completed', id: task.id });
    // Open in place: its card shrinks back into its row first, where it's then checked off (it
    // doesn't follow the task down to Completed). A board's floating card beside it just closes
    // (it followed its task down to Completed, 5h0vsA85).
    await this.#closeFirst(task.id, true);
    // Checked first, in place, so it's seen; then it moves.
    checking.add(task.id);
    // Felt as the tick lands (the bulk check-off, `undo: false`, stays quiet).
    const buzz = undo ? setTimeout(confirm, slowed(230)) : undefined;
    await new Promise<void>((r) =>
      setTimeout(function checkOffPause() {
        r();
      }, checkPauseMs()),
    );
    markMoving(task.id);
    // What Undo puts back if it moves on (the deadline, snooze and checklist move on too).
    const before = await this.#fields(task.id).catch((e) => {
      clearTimeout(buzz);
      // (Left marked, its row stayed faded out in its place: an empty space in the list.)
      checking.delete(task.id);
      throw e;
    });
    // Unchecked again only once the list shows it done (or a repeating one moved on): at once,
    // its completed copy (repeating) with the read-back.
    const now = new Date();
    let shown: ReturnType<typeof setTimeout> | undefined;
    // Undone meanwhile: open again now, else a tick right after the Undo did nothing (wfgdxuBA).
    const undone = () => {
      clearTimeout(shown);
      checking.delete(task.id);
    };
    const copy = await this.#edit(
      async () => (elsewhere() ? null : completeItem(engine(), task.id, now)),
      { shows: [{ id: task.id, fields: (f) => completeChanges(f, now).changes }] },
    )
      .catch((e) => {
        // A failed check-off doesn't buzz.
        clearTimeout(buzz);
        throw e;
      })
      .finally(() => (shown = setTimeout(() => checking.delete(task.id), 400)));
    if (!copy || !task.start || !before) {
      // Open again, it slides back from Completed.
      const reopen = () => {
        undone();
        return this.change(task.id, { completedAt: null });
      };
      if (undo) undoable(m.toast_done(), reopen);
      return reopen;
    }
    // A repeating task moved on; Undo puts it back and drops the completed copy.
    // From storage: `view` hasn't caught up with the edit yet.
    const rec = await engine().storage.get(task.id);
    const next = rec?.payload?.type === 'item' ? (rec.payload.fields.start ?? null) : null;
    const was = await completeBack(engine(), task.id, before);
    const back = () => {
      undone();
      return this.#edit(async () => undoComplete(engine(), task.id, await was(), copy));
    };
    if (undo) {
      const label = next ? dueLabel(next, this.#ws.nav.today) : m.toast_soon();
      undoable(m.toast_done_next({ next: label }), back, {
        short: m.toast_done(),
        line: m.undo_next({ next: label }),
      });
    }
    return back;
  }

  /** The repeating task whose Won't do asks first: this occurrence or the series (WontDoDialog) */
  wontDoAsking = $state<Task | null>(null);

  /**
   * Closes a task as "Won't do": closed, but not done (mOU9siuA). A done task just turns into a
   * won't-do one. A repeating one asks first (`wontDoAsking`), then `series` says: false = just
   * this occurrence (a won't-do copy stays behind, the task moves on, as when it's done), true =
   * the whole series (closed, rule kept, so reopening it repeats again). Undo puts it back;
   * `undo: false` leaves that to the caller, which gets what puts it back and never asks (a
   * repeating one: this occurrence; `wontDoAll`).
   */
  wontDo = async (
    task: Task,
    series?: boolean,
    { undo = true }: { undo?: boolean } = {},
  ): Promise<(() => Promise<unknown>) | undefined> => {
    if (task.kind !== 'task' || task.cancelled) return;
    const engine = this.#engine;
    if (task.completedAt) {
      await this.#update(task.id, { cancelled: true });
      const uncancel = () => this.#update(task.id, { cancelled: false });
      if (undo) undoable(m.toast_wontdo(), uncancel);
      return uncancel;
    }
    const repeating = !!task.repeat && !!task.start;
    if (repeating && series === undefined && undo) {
      this.wontDoAsking = task;
      return;
    }
    if (closingFirst.has(task.id)) return;
    await this.#closeFirst(task.id);
    markMoving(task.id);
    const before = await this.#fields(task.id);
    const now = new Date();
    const closed = { completedAt: now.toISOString(), cancelled: true };
    const copy = await this.#edit(
      () =>
        repeating && series
          ? updateItem(engine(), task.id, closed).then(() => null)
          : completeItem(engine(), task.id, now, true),
      {
        shows: [
          {
            id: task.id,
            fields: repeating && series ? closed : (f) => completeChanges(f, now, true).changes,
          },
        ],
      },
    );
    if (!copy || !task.start || !before) {
      const reopen = () => this.change(task.id, { completedAt: null });
      if (undo) undoable(m.toast_wontdo(), reopen);
      return reopen;
    }
    // This occurrence was given up and the task moved on: Undo puts it back, the copy dropped.
    const was = await completeBack(engine(), task.id, before);
    const back = () => this.#edit(async () => undoComplete(engine(), task.id, await was(), copy));
    if (!undo) return back;
    const rec = await engine().storage.get(task.id);
    const next = rec?.payload?.type === 'item' ? (rec.payload.fields.start ?? null) : null;
    const label = next ? dueLabel(next, this.#ws.nav.today) : m.toast_soon();
    undoable(m.toast_wontdo_next({ next: label }), back, {
      short: m.toast_wontdo(),
      line: m.undo_next({ next: label }),
    });
    return back;
  };

  /** Closes several tasks as "Won't do" (a selection), with one Undo for all of them. */
  wontDoAll = (tasks: Task[]) =>
    this.#allWithOneUndo(
      tasks.map((t) => ({ id: t.id, run: () => this.wontDo(t, undefined, { undo: false }) })),
      (count) => m.toast_batch_wontdo({ count }),
    );

  /**
   * Runs one action per task, each giving back what undoes it, with one Undo for all of them
   * (its toast says how many it did). `id`: the task its Undo writes to (`#undoLeft`).
   */
  async #allWithOneUndo(
    runs: { id?: string; run: () => Promise<(() => Promise<unknown>) | undefined> }[],
    message: (count: number) => string,
  ) {
    // One after another: each reads the view the last one changed (orders, parents).
    const back: { id?: string; undo: () => Promise<unknown> }[] = [];
    for (const { id, run } of runs) {
      const undo = await run();
      if (undo) back.push({ id, undo });
    }
    if (!back.length) return;
    undoable(message(back.length), () => this.#undoLeft(back.toReversed()));
  }

  /**
   * Undoes what was done to several tasks, one after the other, without those deleted for good
   * since (`id`). With none left the first one's Undo says so; any other failure stops here.
   */
  async #undoLeft(undos: { id?: string; undo: () => Promise<unknown> }[]) {
    const gone = async (id: string) => {
      // Shown, it's there: nothing is read before its change shows.
      if (this.#view.tasks.has(id)) return false;
      // (When that can't be read, its Undo fails and says so.)
      const left = await leftOf(this.#engine(), [{ id }]).catch(() => [id]);
      return !left.length;
    };
    let undone = false;
    for (const { id, undo } of undos) {
      if (id && (await gone(id))) continue;
      await undo();
      undone = true;
    }
    if (!undone) await undos[0]?.undo();
  }

  /** Checks several tasks off (a selection), with one Undo for all of them. */
  completeAll = async (tasks: Task[]) => {
    if (tasks.length === 1) return void (await this.toggle(tasks[0]!, true));
    const undos = await Promise.all(tasks.map((t) => this.toggle(t, true, { undo: false })));
    const back = undos.flatMap((undo, i) => (undo ? [{ id: tasks[i]!.id, undo }] : []));
    if (!back.length) return;
    undoable(m.toast_batch_done({ count: back.length }), () => this.#undoLeft(back), {
      short: m.undo_n_done({ count: back.length }),
    });
  };

  /** Skips this occurrence of a repeating task: on to the next, no completed copy. Undo moves it back. */
  skip = async (task: Task) => {
    const engine = this.#engine;
    const { start: due, deadline, repeat } = task;
    if (!due || !repeat) return;
    const now = new Date();
    const skipped = await this.#edit(() => skipItem(engine(), task.id, now), {
      shows: [{ id: task.id, fields: (f) => skipChanges(f, now) ?? {} }],
    });
    if (!skipped) return;
    const rec = await engine().storage.get(task.id);
    const next = rec?.payload?.type === 'item' ? (rec.payload.fields.start ?? null) : null;
    const label = next ? dueLabel(next, this.#ws.nav.today) : m.toast_soon();
    const back = await putBack(engine(), [
      { id: task.id, changes: { start: due, deadline, repeat } },
    ]);
    undoable(m.toast_skipped_next({ next: label }), () => undoItems(this.#ws.data, back), {
      short: m.undo_skipped(),
      line: m.undo_next({ next: label }),
    });
  };

  change = (id: string, changes: Partial<ItemValues>, was?: string) => {
    // What it also changes (core's itemChanges): reopened by a section, out of "This Evening".
    const task = this.#view.tasks.get(id);
    if (task) {
      changes = withDefaultReminder(
        task,
        itemChanges(task, changes),
        app.synced.defaultReminder.current,
      );
      // Reopened, it slides from Completed into its section.
      if (task.completedAt && changes.completedAt === null) markMoving(id);
    }
    if (['start', 'deadline', 'priority', 'tags'].some((k) => k in changes))
      this.#setAfterAdding(id);
    return this.#update(id, changes, was);
  };

  /** A task's subtasks, theirs, and so on. */
  descendants = (id: string): Task[] => {
    const kids = this.#view.subtasks.get(id) ?? [];
    return kids.flatMap((k) => [k, ...this.descendants(k.id)]);
  };

  /** Direct subtasks, from storage (the view may lag behind edits made just before). */
  descendantsDirect = (id: string): Task[] =>
    [...this.#view.tasks.values()].filter((t) => t.parent === id && !t.deletedAt);

  /** Trashes a task with its subtasks (Undo brings them all back). */
  remove = async (
    task: Task,
    /** Another toast, and something Undo takes back too (the guide's "Make it a routine") */
    as: { message: string; undo: () => unknown } | null = null,
  ) => {
    const engine = this.#engine;
    const all = [task, ...this.descendants(task.id)];
    // The rows fold away (an open card too, rather than shrinking into a row that's gone).
    for (const t of all) markLeaving(t.id);
    // Closed once it's gone, not before: closed first, its row came back under the card for the
    // moment until the trash landed, everything below jumped down by a row and up again, and the
    // card shrank into that row before it went (1z9VTC32).
    let elsewhere = () => false;
    const write = this.#edit(async () => (elsewhere() ? undefined : trashTree(engine(), task.id)));
    elsewhere = this.#ws.data.keepAct({ id: task.id, op: 'trash' }, write);
    await write;
    if (all.some((t) => t.id === this.#ws.sel.selectedId)) this.#ws.sel.selectedId = null;
    undoable(
      as?.message ?? m.toast_task_trashed(),
      async () => {
        // The tasks first: if they can't come back, what was made of them stays.
        await restore(this.#ws.data, all, !!as);
        as?.undo();
      },
      as ? {} : { short: m.undo_trashed() },
    );
  };

  /**
   * Assignees a move left behind (the list it went to doesn't have them), by the copy's ID, so
   * Undo's move back assigns them again.
   */
  #unassigned = new Map<string, { assignee: string; assignedBy: string | null }>();
  /** Tasks a move into a notebook made notes moved out again, tasks again */
  readonly #madeNotes = new Set<string>();

  /**
   * Moves a task with its subtasks to another list. Moving makes copies with new IDs, so the
   * subtasks are pointed at their parent's copy. Assignees who aren't in that list are dropped
   * (core's moveItem); moved back where they are, they're assigned again.
   * Another device may have moved a task meanwhile, before the screen shows it: `was` is where
   * this move took it from, which Undo puts it back to (moveBack), not where the screen had it.
   */
  moveTree = async (
    id: string,
    listId: string,
    parent: string | null,
    /** Called with each task's ID before and after the move, and where it was. */
    moved?: (from: string, to: string, was: Place | undefined) => Promise<void> | void,
  ): Promise<string> => {
    const engine = this.#engine();
    // Each row leaves this list, and comes in where it's shown now.
    markMoving(id, QUICK_MARK_MS);
    const members = app.membersOf(listId).map((u) => u.id);
    return moveTree(
      engine,
      id,
      listId,
      parent,
      async (from, to) => {
        markMoving(from, QUICK_MARK_MS);
        markMoving(to, QUICK_MARK_MS);
        const left = this.#unassigned.get(from);
        this.#unassigned.delete(from);
        // (Core deletes the originals after this.)
        const original = await engine.storage.get(from);
        const old = original?.payload?.type === 'item' ? original.payload.fields : undefined;
        const now = (await engine.storage.get(to))?.payload;
        const assignee = now?.type === 'item' ? (now.fields.assignee ?? null) : null;
        if (old?.assignee && !assignee)
          this.#unassigned.set(to, {
            assignee: old.assignee,
            assignedBy: old.assignedBy ?? null,
          });
        else if (left && !assignee && members.includes(left.assignee))
          await updateItem(engine, to, left);
        // (1Gbh2nbZ) Into a notebook a task becomes a note (its dates stay in
        // the record); moved out again (Undo), it's the task it was.
        if (now?.type === 'item') {
          const into = this.#ws.nav.isNotebook(listId);
          const turned = intoNotebook({ kind: now.fields.kind ?? 'task' }, into);
          const was = this.#madeNotes.delete(from);
          if (turned) {
            await updateItem(engine, to, turned);
            this.#madeNotes.add(to);
          } else if (was && into) this.#madeNotes.add(to);
          else if (was && now.fields.kind === 'note')
            await updateItem(engine, to, { kind: 'task' });
        }
        await moved?.(
          from,
          to,
          original && old
            ? {
                listId: original.spaceId,
                parent: old.parent ?? null,
                section: old.section ?? null,
              }
            : undefined,
        );
      },
      members,
    );
  };

  /**
   * Undoes a move to another list: `id` (its copy) goes back where the move took it from, in its
   * section, under its parent again if it had one, and its subtasks into theirs. `was`: where
   * they were (moveTree's), by the copies' IDs. One another device has moved on since stays there:
   * that may be a private list, and this one shared.
   */
  moveBack = async (id: string, was: ReadonlyMap<string, Place>): Promise<string | undefined> => {
    const place = was.get(id);
    if (!place || !(await this.#engine().storage.get(id))) return undefined;
    // Each one its own section (not taking along the ones put back with none).
    const into = (to: string, section: string | null) =>
      updateItems(this.#engine(), [{ id: to, changes: { section } }], { along: false });
    const back = await this.moveTree(id, place.listId, place.parent, async (from, to) => {
      const at = from === id ? undefined : was.get(from);
      // (A copy has none; one that was in this list already has the one it was moved into.)
      if (at && (at.section || from === to)) await into(to, at.section);
    });
    await into(back, place.section);
    return back;
  };

  /**
   * An Undo for putting `task` into section `to`: it goes back where it was, and so do the
   * subtasks that went along (core's withSubtasksAlong), only those: one of its subtasks that was
   * in `to` already stays there. `also`: more of its own values back (its order).
   */
  sectionsBack = (task: Task, to: string | null, also: Partial<ItemValues> = {}) => {
    const back = this.sectionsBackUpdates(task, to, also);
    return () => {
      markRegrouping(task.id);
      const updates = back();
      return this.#ws.data.edit(() => updateItems(this.#engine(), updates, { along: false }), {
        shows: updates.map((u) => ({ id: u.id, fields: u.changes })),
      });
    };
  };

  /** `sectionsBack`'s writes, for one Undo of several moves (written `{ along: false }`) */
  sectionsBackUpdates = (task: Task, to: string | null, also: Partial<ItemValues> = {}) => {
    const before = this.descendants(task.id).map((d) => [d.id, d.section] as const);
    return (): { id: string; changes: Partial<ItemValues> }[] => {
      const kids = before.flatMap(([id, section]) => {
        const now = this.#view.tasks.get(id);
        return now && section !== to && now.section === to ? [{ id, changes: { section } }] : [];
      });
      return [
        {
          id: task.id,
          changes: itemChanges(this.#view.tasks.get(task.id) ?? task, {
            section: task.section,
            ...also,
          }),
        },
        ...kids,
      ];
    };
  };

  /**
   * Said once `task` went into section `to` of its list: Moved to <section>, with Undo (`back`);
   * a subtask that's in another section than its parent now offers Make it a task too.
   */
  movedApart = (task: Task, to: string | null, back: () => unknown) => {
    const name = this.sectionName(task.listId, to);
    // As it is now (the view may not have the write yet)
    const now = { ...(this.#view.tasks.get(task.id) ?? task), section: to };
    undoable(m.toast_moved_to({ list: name }), back, {
      short: m.undo_moved(),
      to: { listId: task.listId, taskId: task.id, section: name },
      ...(this.#ws.model.apartFrom(now)
        ? { action: { label: m.undo_make_task(), run: () => this.unnest(now) } }
        : {}),
    });
  };

  /** What a section of a list is called in what's said about it (null: tasks without one). */
  sectionName = (listId: string, section: string | null) =>
    section === null
      ? m.no_section()
      : this.#view.lists.find((l) => l.id === listId)?.sections.find((s) => s.id === section)
          ?.name || m.untitled();

  /**
   * A task open in place: its card closes over its row, and this waits until it has. `beside`: a
   * board's floating card beside it closes too.
   */
  async #closeFirst(id: string, beside = false) {
    const { shell, sel, nav } = this.#ws;
    const open = shell.floatCard || (beside && shell.besideCard && !!nav.board);
    if (!open || sel.selectedId !== id) return;
    closingFirst.add(id);
    sel.selectedId = null;
    await new Promise<void>((r) =>
      setTimeout(
        function closeFirstPause() {
          r();
        },
        reducedMotion() ? 0 : slowed(CLOSE_MS) + 40,
      ),
    );
    closingFirst.delete(id);
  }

  /**
   * To another list (into one of its sections with `section`; null: none), or another section.
   * Either way it closes, isn't scrolled to, and Undo offers to show it where it went. Another
   * section of its list in the side panel or a board's floating card beside it: it stays open
   * there, its row moving beside it (yP1ir6Yy, jVuFd6hK).
   */
  move = async (task: Task, listId: string, section?: string | null) => {
    const sel = this.#ws.sel;
    if (listId !== task.listId) this.#setAfterAdding(task.id);
    if (listId === task.listId) {
      if (section === undefined || section === task.section || closingFirst.has(task.id)) return;
      // Open in place, the card closes into its row first, which then slides to the section.
      await this.#closeFirst(task.id);
      const { shell } = this.#ws;
      if (sel.selectedId === task.id && !shell.paneShown && !shell.besideCard)
        sel.selectedId = null;
      markRegrouping(task.id);
      const back = this.sectionsBack(task, section);
      await this.change(task.id, { section });
      this.movedApart(task, section, back);
      return;
    }
    // Open in place, the card closes into its row first. Left open, it pointed at the copy, which
    // isn't in this view: no card, but the other rows stayed dimmed for it (jq7iMcos).
    if (closingFirst.has(task.id)) return;
    await this.#closeFirst(task.id);
    const tree = [task, ...this.descendants(task.id)];
    // They leave this list at once (moveTree marks them again as it goes).
    for (const t of tree) markMoving(t.id, QUICK_MARK_MS);
    // Where they were, by the copies' IDs, for Undo
    const was = new Map<string, Place>();
    const id = await sel.alongMove(task.id, () =>
      this.#edit(
        async () => {
          const copy = await this.moveTree(task.id, listId, null, (_, to, place) => {
            if (place) was.set(to, place);
          });
          if (section !== undefined) await updateItem(this.#engine(), copy, { section });
          return copy;
        },
        // In the other list at once, under their old IDs: the copies come with the read-back.
        {
          shows: tree.map((t) => ({
            id: t.id,
            fields: {
              section: t.id === task.id ? (section ?? null) : null,
              ...(t.id === task.id ? { parent: null } : {}),
            },
            spaceId: listId,
          })),
        },
      ),
    );
    if (!id || !was.has(id)) return;
    undoable(
      m.toast_moved_to({ list: this.#ws.model.listNames.get(listId) ?? m.toast_another_list() }),
      async () => {
        await sel.alongMove(id, () => this.#edit(() => this.moveBack(id, was)));
      },
      { short: m.undo_moved(), to: { listId, taskId: id } },
    );
  };

  /**
   * Duplicates a task with its subtasks right below it, and shows the copy. Undo deletes the
   * copies (one written in since goes to the trash); `undo: false` gives that to the caller
   * (`duplicateAll`).
   */
  duplicate = async (
    task: Task,
    { undo = true }: { undo?: boolean } = {},
  ): Promise<(() => Promise<unknown>) | undefined> => {
    const engine = this.#engine;
    // A top-level task's next one, from the view: found in storage, the whole list was read
    // (gtxA0Pmu). The view's parent is the one it shows under (core's shownParent).
    const list = this.#view.lists.find((l) => l.id === task.listId);
    const next =
      list && !task.parent
        ? ([...list.open, ...list.done]
            .filter((t) => !t.parent && t.order > task.order)
            .map((t) => t.order)
            .sort()[0] ?? null)
        : undefined;
    const made = await this.#edit(async () => {
      const made = await duplicateItem(engine(), task.id, { next });
      markMoving(made.id, QUICK_MARK_MS);
      return { ...made, all: [made.id, ...(await descendantIds(engine(), made.id))] };
    });
    if (!made) return;
    revealTask(made.id, MOTION.move);
    if (made.filesLeft) feedback.warn({ key: 'duplicate', message: m.duplicate_files_left() });
    const drop = () =>
      this.#edit(async () => {
        markLeaving(made.id);
        await takeBackCopy(engine(), made.all);
      });
    if (undo) undoable(m.toast_task_duplicated(), drop);
    return drop;
  };

  /** Duplicates several tasks (a selection), with one Undo for all of them. */
  duplicateAll = (tasks: Task[]) =>
    this.#allWithOneUndo(
      // (Its Undo is about the copy, whatever became of the task.)
      tasks.map((t) => ({ run: () => this.duplicate(t, { undo: false }) })),
      (count) => m.toast_batch_duplicated({ count }),
    );

  /**
   * Moves what's overdue to another day, in one write: start dates and deadlines before today go
   * to `date` (each keeps its time); dates not overdue stay. Undo puts them all back.
   */
  reschedule = async (tasks: Task[], date: string) => {
    const today = this.#ws.nav.today;
    const moved = (d: Due | null) => (d && d.date < today ? { ...d, date } : d);
    const updates = tasks.map((t) => ({
      id: t.id,
      changes: itemChanges(t, {
        start: moved(t.start),
        deadline: moved(t.deadline),
        snoozedUntil: null,
      }),
    }));
    for (const t of tasks) markMoving(t.id, QUICK_MARK_MS);
    await this.#ws.data.updateItems(updates);
    const day = dayInText(date, today);
    const back = await putBack(
      this.#engine(),
      tasks.map((t) => ({
        id: t.id,
        changes: { start: t.start, deadline: t.deadline, evening: t.evening },
      })),
    );
    undoable(
      m.toast_rescheduled({ count: tasks.length, day }),
      () => undoItems(this.#ws.data, back),
      {
        short: tasks.length === 1 ? m.undo_moved() : m.undo_n_moved({ count: tasks.length }),
        line: day,
      },
    );
  };

  /** Pins a task to the top of its views, or unpins it. */
  pin = (task: Task) =>
    this.change(task.id, { pinnedAt: task.pinnedAt ? null : new Date().toISOString() });

  /** Unfolds a task's subtasks. */
  unfold(id: string) {
    if (!this.foldedSubtasks.current.includes(id)) return;
    markGroupFold();
    this.foldedSubtasks.current = this.foldedSubtasks.current.filter((x) => x !== id);
  }

  /** (Each row asks: from `data.subtasks`, which stays the same as other things change.) */
  subtaskInfo = (task: Task) => {
    const kids = this.#ws.data.subtasks.get(task.id);
    if (!kids?.length) return undefined;
    const folded = this.foldedSubtasks.current.includes(task.id);
    return {
      done: kids.filter((k) => k.completedAt).length,
      total: kids.length,
      folded,
      ontoggle: () => {
        actionLabel('fold-subtasks');
        // The subtasks slide away or in, as a section's rows do.
        markGroupFold();
        this.foldedSubtasks.current = folded
          ? this.foldedSubtasks.current.filter((x) => x !== task.id)
          : [...this.foldedSubtasks.current, task.id];
      },
    };
  };

  /**
   * A new subtask at the end of the parent's open ones, in the parent's section. `asWritten`:
   * `text` is its title word for word, no date, tag or priority is read from it (a suggested step).
   */
  addSubtask = async (parent: Task, text: string, { asWritten = false } = {}) => {
    // A subtask's line shows no chip for what was read
    const q = parseQuickAdd(asWritten ? '' : text, undefined, silentReading());
    if (asWritten) q.text = text.trim();
    if (!q.text) return;
    const engine = this.#engine;
    // (The view has the edits asked for before it: PendingChanges.)
    const kids = this.descendantsDirect(parent.id).filter((k) => !k.completedAt);
    const last =
      kids
        .map((k) => k.order)
        .sort()
        .at(-1) ?? null;
    const values = withDefaultReminder(
      null,
      {
        title: q.text,
        order: orderBetween(last, null),
        start: q.when,
        repeat: q.repeat,
        deadline: q.deadline,
        ...(q.evening ? { evening: true } : {}),
        tags: q.tags,
        priority: q.priority,
        section: parent.section,
        parent: parent.id,
      },
      app.synced.defaultReminder.current,
    );
    // Shown at once, under an ID chosen now.
    const id = newIdNow() ?? undefined;
    let elsewhere = () => false;
    const asked = this.#edit(
      async () => (id && elsewhere() ? id : createItem(engine(), parent.listId, values, id)),
      id
        ? {
            shows: [
              {
                record: newRecord(
                  { id, spaceId: parent.listId, keyId: '' },
                  itemPayload(engine().personalSpace, values, ''),
                ),
              },
            ],
          }
        : {},
    );
    if (id && app.db)
      elsewhere = keptEdits.noteAct(
        app.db.name,
        { id, op: 'new', list: parent.listId, values },
        asked,
      );
    this.unfold(parent.id);
    await asked;
  };

  /**
   * Makes a subtask a task of its own again (AXXbbzD0): at the top level of its list, right below
   * the task it was under (the topmost one, for a subtask's subtask), in that one's section. Its
   * own subtasks stay with it. Undo puts it back under its parent where it was.
   */
  unnest = async (
    task: Task,
    { undo = true }: { undo?: boolean } = {},
  ): Promise<(() => Promise<unknown>) | undefined> => {
    if (!task.parent) return;
    const tasks = this.#view.tasks;
    const parent = tasks.get(task.parent);
    const said = (back: () => Promise<unknown>) => {
      if (undo)
        undoable(
          m.toast_unnested({ parent: plainTitle(parent?.title ?? '') || m.untitled() }),
          back,
          { short: m.undo_unnested() },
        );
      return back;
    };
    // In another section than its parent, it's a row of its own there already: it stays put.
    if (this.#ws.model.apartFrom(task)) {
      markMoving(task.id);
      await this.#update(task.id, { parent: null, pinnedAt: null });
      return said(() => {
        markMoving(task.id);
        return this.#update(task.id, { parent: task.parent });
      });
    }
    // (No further up than a subtask that's a row of its own in another section: where it shows.)
    let top = parent;
    while (top?.parent && tasks.get(top.parent) && !this.#ws.model.apartFrom(top))
      top = tasks.get(top.parent);
    const section = top ? top.section : task.section;
    const next = top
      ? [...tasks.values()]
          .filter(
            (t) =>
              t.listId === top.listId &&
              !t.parent &&
              !t.deletedAt &&
              !t.completedAt &&
              t.section === top.section &&
              t.order > top.order,
          )
          .map((t) => t.order)
          .sort()
          .at(0)
      : undefined;
    const order = orderBetween(top?.order ?? null, next ?? null);
    markMoving(task.id);
    await this.#update(task.id, { parent: null, section, order, pinnedAt: null });
    return said(() => {
      markMoving(task.id);
      return this.#update(task.id, {
        parent: task.parent,
        section: task.section,
        order: task.order,
      });
    });
  };

  /** Makes several subtasks tasks of their own again (a selection), with one Undo for all. */
  unnestAll = (tasks: Task[]) =>
    this.#allWithOneUndo(
      tasks.map((t) => ({ id: t.id, run: () => this.unnest(t, { undo: false }) })),
      (count) => m.toast_batch_unnested({ count }),
    );

  /**
   * What a task's right-click menu does. (Each row asks for it: what it reads of the view is read
   * when the menu opens, so the rows aren't worked out again on every change; QvUVQ7Jy.)
   */
  taskMenu = (task: Task) => {
    const view = () => this.#view;
    return {
      get lists() {
        return view().lists;
      },
      ondue: (due: Due | null, extra?: { evening?: boolean; someday?: boolean }) => {
        this.#oneByOne('due', task.id);
        return this.change(task.id, { start: due, snoozedUntil: null, ...extra });
      },
      get sections() {
        return view().lists.find((l) => l.id === task.listId)?.sections ?? [];
      },
      onsection: (section: string | null) => {
        this.#oneByOne('section', task.id);
        // A subtask goes there (3sjHeZGe), where it shows now: said so, with Make it a task.
        if (task.parent) return this.move(task, task.listId, section);
        return this.change(task.id, { section });
      },
      onpriority: (priority: number) => {
        this.#oneByOne('priority', task.id);
        return this.change(task.id, { priority });
      },
      onmove: (listId: string, section?: string | null) => {
        this.#oneByOne('move', task.id);
        return this.move(task, listId, section);
      },
      ondelete: () => {
        this.#oneByOne('delete', task.id);
        return this.remove(task);
      },
      onpin: () => this.pin(task),
      onkind: (kind: 'task' | 'note') => this.change(task.id, { kind }),
      onduplicate: () => void this.duplicate(task),
      onwontdo: () => void this.wontDo(task),
      onunnest: task.parent ? () => void this.unnest(task) : undefined,
      onopenpart: (part: TaskKey) => {
        this.#ws.sel.open(task.id);
        this.#ws.sel.startPart = { id: task.id, part, at: performance.now() };
      },
      onassign: (assignee: string | null) => this.change(task.id, { assignee }),
    };
  };
}
