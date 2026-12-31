/* eslint-disable svelte/prefer-svelte-reactivity -- Maps, Sets and Dates here are built fresh and never mutated. */
import type { TaskKey } from '#lib/task-keys.js';
import { untrack } from 'svelte';
import { KeyedSet } from '#lib/keyed-set.svelte.js';
import { app } from '#lib/app.svelte.js';
import { titleParts } from '#lib/links.js';
import { tips } from '#lib/tips.svelte.js';
import { actionLabel } from '#lib/telemetry-span.js';
import { rowIdsInOrder } from '#lib/rows-window.svelte.js';
import { closeOnBack } from '#lib/back.svelte.js';
import { taskNow } from '#lib/tasks.js';
import { rememberTask } from '#lib/nav.svelte.js';
import { tick as buzz } from '#lib/haptics.js';
import { glideNext } from '#lib/motion/rows.svelte.js';
import type { Workspace } from './workspace.svelte.js';

/** A tap on a touch screen: while tasks are selected, it adds or removes one. */
const touchTap = (e?: MouseEvent) => (e as PointerEvent | undefined)?.pointerType === 'touch';

/** The task open, and the tasks selected (Ctrl/⌘- or Shift-click). */
export class Selection {
  readonly #ws!: Workspace;

  #selectedId = $state<string | null>(null);
  /** `selectedId` as a set, for rows: one opening wakes its row and the one before, not every row */
  readonly #open = new KeyedSet<string>();
  /**
   * The task open. One held in place while it was open (its sort would move it: the model's
   * `heldActivity`) goes to its new place as it closes, its row and the rows around it gliding
   * there: measured before the change, also when it comes from an effect (Back changing the URL).
   */
  get selectedId() {
    return this.#selectedId;
  }
  set selectedId(id: string | null) {
    if (id === this.#selectedId) return;
    const held = this.#selectedId;
    if (held && untrack(() => this.#ws.model?.heldActivity?.id) === held) glideNext();
    this.#selectedId = id;
    this.#open.clear();
    if (id) this.#open.add(id);
    if (id) rememberTask(id);
    // Another task: what was asked of the one before isn't for it.
    if (this.startPart && this.startPart.id !== id) this.startPart = null;
  }
  /** The open task, while it moves to another list (`alongMove`) */
  #moving = $state<string | null>(null);
  /**
   * Moves a task to another list (`move`, giving its new ID) and stays on it if it's the open one.
   * A move makes a copy, and the view shows that in the task's place a moment before the move is
   * done: `selected` is the copy from then on. It was none meanwhile, so a phone's task sheet
   * started to close and came up again after every move, and on a busy one went for good with
   * what was open over it (Move to again: xDzlhfj8).
   */
  async alongMove(id: string, move: () => Promise<string | undefined>) {
    if (this.#selectedId === id) this.#moving = id;
    try {
      const copy = await move();
      if (copy && this.#selectedId === id) this.selectedId = copy;
      return copy;
    } finally {
      if (this.#moving === id) this.#moving = null;
    }
  }
  /** Several tasks selected (Ctrl/⌘- or Shift-click): the details pane acts on all of them. */
  readonly picked = new KeyedSet<string>();
  /** Where a Shift-click range starts */
  anchor = $state<string | null>(null);
  /**
   * A menu entry to run on a task once its details are there (xwLID0Cr): a row menu's Add tile
   * (it opens the task first), or the open task's key (lib/task-keys.ts) when its menu isn't
   * open. The details run it as their ⋯ menu would (TaskDetail).
   */
  startPart = $state<{ id: string; part: TaskKey; at: number } | null>(null);
  /** The task whose details take the focus to its title when they open (clicked with a mouse) */
  titleFocus = $state<string | null>(null);
  /** With `titleFocus`: its whole title selected, so typing replaces it (a new note's, S0eHUMHo) */
  titleSelect = $state<string | null>(null);
  /**
   * Desktop with the side panel beside a list or a board: the open task's title is edited in its
   * row or card, the panel showing the rest (fL2fwmHL, RHudcbpZ). A title with links is edited in
   * the panel (it shows them). A board's panel only shows once a card is open, so there it's
   * whether its cards open in the panel.
   */
  readonly titleInRow = $derived(
    !this.#ws.shell.phone &&
      // (A notebook's note keeps its title in the panel: 1Gbh2nbZ.)
      !this.#ws.shell.notebook &&
      (this.#ws.nav.board ? this.#ws.shell.paned : this.#ws.shell.paneShown),
  );
  /** The row whose title takes the focus (clicked with a mouse), instead of the panel's */
  rowTitleFocus = $state<string | null>(null);
  /** The task whose title has the focus in its row: it keeps its place in a sorted view till left */
  titleTyping = $state<string | null>(null);

  readonly selected = $derived.by(() => {
    const id = this.selectedId;
    if (!id || this.#ws.nav.current === 'trash') return null;
    const { tasks } = this.#ws.data.view;
    // (Every task looked at, but only as the view changes between the copy and the move's end.)
    return (this.#moving === id ? taskNow(tasks, id) : tasks.get(id)) ?? null;
  });
  readonly pickedTasks = $derived(
    [...this.picked]
      .flatMap((id) => this.#ws.data.view.tasks.get(id) ?? [])
      // (Picked before its list was one to look at.)
      .filter((t) => !t.lookOnly),
  );
  /** Members of the one shared list all selected tasks are in, if they are */
  readonly pickedMembers = $derived.by(() => {
    const listIds = new Set(this.pickedTasks.map((t) => t.listId));
    return listIds.size === 1 ? app.membersOf([...listIds][0]!) : [];
  });

  constructor(ws: Workspace) {
    this.#ws = ws;
  }

  /** Starts the effects; called once every part of the workspace exists. */
  init() {
    const ws = this.#ws;
    $effect(() => {
      if (this.selectedId !== untrack(() => this.titleFocus)) this.titleFocus = null;
      if (this.selectedId !== untrack(() => this.titleSelect)) this.titleSelect = null;
      if (this.selectedId !== untrack(() => this.rowTitleFocus)) this.rowTitleFocus = null;
    });
    // Phones: Back deselects first (like it closes a sheet).
    closeOnBack(
      () => this.picked.size > 0,
      () => this.picked.clear(),
    );
    // Other views, other tasks.
    $effect(() => {
      void ws.nav.current;
      untrack(() => this.picked.clear());
    });
  }

  /**
   * Another task opening: one card at a time, so a new task being written is added and closed.
   * While one is enlarged into the side panel, the next one opens there too.
   */
  #opening(id: string) {
    if (this.#ws.addBar.newCard) this.#ws.addBar.closeNewCard();
    const { shell } = this.#ws;
    if (shell.expandedId && shell.expandedId === this.selectedId) shell.expandedId = id;
  }

  isSelected = (id: string) => this.#open.has(id) || this.picked.has(id);
  /** Whether it's the task open (`selectedId === id`), waking only when that changes for it */
  isOpen = (id: string) => this.#open.has(id);

  /** Opens a task alone, as if clicked there. */
  open(id: string) {
    this.#opening(id);
    this.picked.clear();
    this.anchor = id;
    this.selectedId = id;
  }

  /** One of a list only to look at (TZUZD20X): it opens, and is never selected to act on */
  #looks = (id: string) => !!this.#ws.data.view.tasks.get(id)?.lookOnly;

  /** A task clicked: just it, or (with Ctrl/⌘ or Shift) added to the tasks selected. */
  pick = (id: string, e?: MouseEvent) => {
    const looks = this.#looks(id);
    // Picking several with the keyboard's help: no tip on it (tips.svelte.ts).
    if (e?.shiftKey || e?.ctrlKey || e?.metaKey) tips.learned('pick-several');
    if (e?.shiftKey && !looks) {
      actionLabel('pick');
      const from = this.anchor ?? this.selectedId;
      // In the order shown: the rows on screen.
      const ids = [...new Set(rowIdsInOrder(document.querySelector('main') ?? document))];
      const [i, j] = [ids.indexOf(from ?? id), ids.indexOf(id)];
      this.picked.clear();
      for (const x of ids.slice(Math.min(i, j), Math.max(i, j) + 1))
        if (!this.#looks(x)) this.picked.add(x);
      if (i < 0) this.picked.add(id);
    } else if (!looks && (e?.ctrlKey || e?.metaKey || (this.picked.size && touchTap(e)))) {
      actionLabel('pick');
      const open = this.selectedId;
      if (!this.picked.size && open && open !== id && !this.#looks(open)) this.picked.add(open);
      if (this.picked.has(id)) this.picked.delete(id);
      else this.picked.add(id);
      this.anchor = id;
    } else if (
      this.#ws.shell.phone &&
      this.#ws.shell.floatCard &&
      this.selectedId &&
      this.selectedId !== id
    ) {
      // Phones: a tap beside the task open in place (on another row, too) just closes it. The
      // same for /dev/open's floating card.
      actionLabel('close-outside');
      this.selectedId = null;
      return;
    } else {
      actionLabel(this.selectedId && this.selectedId !== id ? 'switch' : 'open');
      this.#opening(id);
      this.picked.clear();
      this.anchor = id;
      this.selectedId = id;
      // Clicked with a mouse: its details open with the caret at the title's end, ready to edit
      // (touch screens just open them, no keyboard); beside the panel, in its row's title, and
      // only when the title itself was clicked: a click elsewhere on the row leaves nothing
      // focused, so T, N and the other keys still work (lfas9EI0).
      const mouse = !!e && (e as PointerEvent).pointerType === 'mouse';
      const task = this.#ws.data.view.tasks.get(id);
      const inRow =
        mouse && this.titleInRow && !!task && !titleParts(task.title).some((p) => p.href);
      const onTitle = !!(e?.target as Element | null)?.closest?.('[data-testid=task-title]');
      // (A title with links is edited in the panel: there too only when it was clicked.)
      const beside = mouse && this.titleInRow;
      this.titleFocus = !looks && mouse && !inRow && (!beside || onTitle) ? id : null;
      this.rowTitleFocus = !looks && inRow && onTitle ? id : null;
      // (A field left behind, the panel's description say, lets go as on a click on empty space.)
      if (beside && !onTitle) (globalThis.document?.activeElement as HTMLElement | null)?.blur?.();
      return;
    }
    // Selecting, no task is open: the bar acts on them.
    this.selectedId = null;
  };

  /** A long press on a touch screen selects the task (instead of the menu). */
  hold = (id: string) => {
    if (this.#looks(id)) return;
    // Swiping selects too (by default), and acts at once (tips.svelte.ts).
    tips.slow('swipe');
    this.picked.add(id);
    this.anchor = id;
    this.selectedId = null;
    buzz();
  };

  /** A swipe: starts a selection with the task, or adds it to / removes it from the one in progress. */
  swipePick = (id: string) => {
    if (this.#looks(id)) return;
    if (this.picked.has(id)) this.picked.delete(id);
    else this.picked.add(id);
    this.anchor = id;
    this.selectedId = null;
    buzz();
  };
}
