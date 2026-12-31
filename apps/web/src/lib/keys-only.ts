import { announce } from './announce.js';
import { m } from './i18n.js';
import { moveDir, refocusMoved } from './move-key.js';
import type { Workspace } from './workspace/workspace.svelte.js';

/**
 * What only someone working without a mouse needs, loaded with the first Tab (WindowShortcuts):
 *
 * - Alt and an arrow key move the task whose row has the focus, and say where it went.
 * - The focus is never lost. A row that's opened, completed, moved or deleted leaves the page with
 *   the focus in it, and a card that closes lets go of it: the next Tab would start at the top of
 *   the page, and a screen reader stand nowhere. It goes into the task opened, and back to the row
 *   it came from; its row gone, to the one after it.
 *
 * Nothing here touches the focus once a mouse was pressed, until the next Tab.
 */

/** Open details and new tasks' cards: the focus comes back from them */
const CARDS =
  '[data-float-card],[data-testid=detail-panel],[data-testid=new-task-card],[data-testid=new-task-panel]';
/** What looks after its own focus: menus, dialogs, sheets */
const OVERLAYS =
  '[role=dialog],[role=alertdialog],[role=menu],[aria-modal=true],[data-bits-floating-content-wrapper]';
const ROW = '[data-testid=task]';
/** Frames to wait for what takes the focus's place (a card opening, a row leaving) */
const FRAMES = 20;

/** Where the focus was in the page, outside cards and overlays */
interface Home {
  el: HTMLElement;
  /** In a task's row: the task, and the ones to go to when it's gone (after it, then before) */
  task?: { id: string; checkbox: boolean; near: string[] };
}

const seen = (el: Element | null | undefined): el is HTMLElement =>
  el instanceof HTMLElement &&
  el.isConnected &&
  el.checkVisibility({ visibilityProperty: true }) &&
  !el.closest('[inert]');

const rowOf = (id: string) =>
  [...document.querySelectorAll<HTMLElement>(`main ${ROW}[data-task-id="${CSS.escape(id)}"]`)].find(
    seen,
  );
const titleOf = (row: Element | undefined) =>
  row?.querySelector<HTMLElement>('[data-testid=task-title]');

function homeAt(el: HTMLElement): Home {
  const row = el.closest<HTMLElement>(ROW);
  const id = row?.dataset.taskId;
  if (!row || !id) return { el };
  const ids = [...document.querySelectorAll<HTMLElement>(`main ${ROW}`)].map(
    (r) => r.dataset.taskId!,
  );
  const at = ids.indexOf(id);
  const near = [...ids.slice(at + 1, at + 4), ...ids.slice(Math.max(0, at - 3), at).reverse()];
  return { el, task: { id, checkbox: el.matches('[role=checkbox]'), near } };
}

/** What the focus goes back to: the same thing, or what's next to it */
function backTo(home: Home): HTMLElement | null {
  const { el, task } = home;
  if (!task) return seen(el) ? el : null;
  const row = rowOf(task.id);
  if (row) {
    const box = task.checkbox ? row.querySelector<HTMLElement>('[role=checkbox]') : null;
    return box ?? titleOf(row) ?? null;
  }
  // (A neighbour's title, never its box: Space pressed again would check off the wrong task.)
  for (const id of task.near) {
    const next = titleOf(rowOf(id));
    if (next) return next;
  }
  return (
    [...document.querySelectorAll<HTMLElement>('main [data-testid=task-title]')].find(seen) ?? null
  );
}

/** The open task's details, as one thing to stand on: keys like D still act on the task */
function openTask(): HTMLElement | null {
  const el = [...document.querySelectorAll<HTMLElement>('[data-testid=task-detail]')].find(seen);
  if (!el) return null;
  if (!el.hasAttribute('tabindex')) {
    el.tabIndex = -1;
    // (Not a control: no ring around the whole card, as with a dialog.)
    el.style.outline = 'none';
  }
  return el;
}

export function keysOnly(ws: Workspace, first: KeyboardEvent): () => void {
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  /** Working with the keys: since the last Tab, no mouse */
  let on = true;
  let home: Home | null = null;
  /** What had the focus last, anywhere, and whether that was in a card */
  let last: HTMLElement | null = null;
  let inCard = false;

  const nowhere = () => !document.activeElement || document.activeElement === document.body;
  const overlay = () =>
    [...document.querySelectorAll(OVERLAYS)].some(
      (el) => el.getAttribute('data-state') !== 'closed' && seen(el) && !el.closest(CARDS),
    );
  const remember = (el: Element | null) => {
    if (!on || !(el instanceof HTMLElement) || el === document.body) return;
    last = el;
    if (!el.closest(OVERLAYS) || el.closest(CARDS)) inCard = !!el.closest(CARDS);
    if (!el.closest(`${CARDS},${OVERLAYS}`)) home = homeAt(el);
  };

  /** Gives the focus a place again; false: nothing to do, or nowhere to go (yet) */
  function restore(): boolean {
    if (!on || !nowhere() || overlay()) return false;
    // Into the open task only from it, or from its own row: another row that goes (checked off
    // with a task open beside the list) hands on to its neighbour.
    const open = ws.sel.selectedId;
    const to =
      (open && (inCard || !home || home.task?.id === open) && openTask()) || (home && backTo(home));
    if (!to) return false;
    to.focus();
    return document.activeElement === to;
  }

  let waiting = 0;
  /** Looks for a place over the next frames: what comes instead may not be there yet */
  function lost(frames = FRAMES) {
    cancelAnimationFrame(waiting);
    if (frames <= 0) return;
    waiting = requestAnimationFrame(() => {
      if (on && nowhere() && !restore()) lost(frames - 1);
    });
  }

  document.addEventListener(
    'pointerdown',
    () => {
      on = inCard = false;
      home = last = null;
    },
    options,
  );
  document.addEventListener('focusin', (e) => remember(e.target as Element), options);
  document.addEventListener(
    'focusout',
    (e) => {
      const el = e.target as HTMLElement;
      if (!on || e.relatedTarget) return;
      // The window itself was left (another tab): the browser gives the focus back.
      if (!document.hasFocus()) return;
      // A field let go of on purpose (Escape) keeps its place: the browser goes on from there.
      requestAnimationFrame(() => {
        if (!seen(el) || el.closest(CARDS)) lost();
      });
    },
    options,
  );

  /** Moves asked for while one is being saved wait for it */
  let moving: Promise<void> | null = null;
  /** The task a key now held down began with */
  let held: string | undefined;
  function move(e: KeyboardEvent) {
    const dir = moveDir(e);
    const row = (e.target as Element | null)?.closest?.<HTMLElement>(ROW);
    const id = row?.dataset.taskId;
    if (!dir || !row || !id || row.closest(CARDS) || row.dataset.staysPut) return;
    if ((e.target as Element).closest('[contenteditable=true],input,textarea')) return;
    e.preventDefault();
    // (A key held down: one move at a time, not one more for each repeat.)
    // And only the task it began with: that one's row gone, the focus is on a neighbour.
    if (e.repeat && (moving || id !== held)) return;
    held = id;
    const go = async () => {
      // (Its row is put elsewhere in the page, and loses the focus as it is.)
      const stop = refocusMoved(
        `main ${ROW}[data-task-id="${CSS.escape(id)}"] [data-testid=task-title]`,
      );
      const at = await ws.drag.moveByKey(id, dir);
      if (!at) return stop();
      if (at === 'many') {
        stop();
        return announce(m.move_only_one());
      }
      const { n, count, group } = at;
      announce(
        group ? m.moved_place_in({ section: group, n, count }) : m.moved_place({ n, count }),
      );
    };
    const mine: Promise<void> = (moving ?? Promise.resolve()).then(go).finally(() => {
      if (moving === mine) moving = null;
    });
    moving = mine;
  }

  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Tab' && !on) {
        on = true;
        remember(document.activeElement);
      }
      if (moveDir(e)) return move(e);
      // Lost without a word (some browsers say nothing when what has the focus leaves the page).
      // What had it still there, it was let go of on purpose: the browser goes on from there.
      if (e.key === 'Tab' && last && !seen(last) && restore()) e.preventDefault();
      // Opened with the keys: into the task, also where its row stays (the panel beside the list).
      if (
        (e.key === 'Enter' || e.key === ' ') &&
        (e.target as Element | null)?.matches?.('[data-testid=task-title]:not([contenteditable])')
      )
        intoOpened(ws.sel.selectedId);
    },
    options,
  );

  function intoOpened(before: string | null, frames = FRAMES) {
    if (frames <= 0) return;
    requestAnimationFrame(() => {
      const id = ws.sel.selectedId;
      const el = id && id !== before ? openTask() : null;
      if (!el) return intoOpened(before, frames - 1);
      if (on && (nowhere() || document.activeElement?.closest(ROW))) el.focus();
    });
  }

  remember(document.activeElement);
  if (moveDir(first)) move(first);
  // A task opened while this was loading (Tab, then Enter at once): from its row, into it.
  else if (nowhere() && ws.sel.selectedId) {
    const row = rowOf(ws.sel.selectedId);
    if (row) home = homeAt(titleOf(row) ?? row);
    lost();
  }
  return () => {
    controller.abort();
    cancelAnimationFrame(waiting);
  };
}
