<script lang="ts">
  import { CARD_MOVE_KEYS, MOVE_KEYS } from '#lib/move-key.js';
  import { named } from '#lib/named.js';
  import { oneLine } from '#lib/one-line.js';
  import { areaLabel } from '#lib/areas.svelte.js';
  import { actionLabel } from '#lib/telemetry-span.js';
  import { ROW_TITLE } from '#lib/task-title.js';
  import { tip } from '#lib/tip.js';
  import { SectionIcon } from '#lib/section-icon.js';
  import {
    ROW_CHECKBOX,
    ROW_CHECK_LINE,
    ROW_NOTE_MARK,
    TASK_CHECKBOX,
    WONTDO_TITLE,
  } from '#lib/checkbox.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import Bell from '@lucide/svelte/icons/bell';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import RepeatIcon from '@lucide/svelte/icons/refresh-cw';
  import ListChecks from '@lucide/svelte/icons/list-checks';
  import Check from '@lucide/svelte/icons/check';
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import MessageSquareDot from '@lucide/svelte/icons/message-square-dot';
  import FileIcon from '@lucide/svelte/icons/file';
  import TextAlignStart from '@lucide/svelte/icons/text-align-start';
  import type { Attachment } from 'svelte/attachments';
  import { deadlineLabel, dueLabel, localDate, timeLabel } from '#lib/dates.js';
  import Hourglass from '@lucide/svelte/icons/hourglass';
  import { priority } from '#lib/priority.js';
  import { SWIPE_ACTIONS, swipeFits, swipeable, type SwipeAction } from '#lib/swipe.js';
  import { addDays } from '#lib/dates.js';
  import { unreadComments, type Task } from '#lib/tasks.js';
  import { taskMenu, type TaskMenuActions } from '#lib/task-menu.svelte.js';
  import TitleText from './TitleText.svelte';
  import { plainTitle, titleParts } from '#lib/links.js';
  import { app } from '#lib/app.svelte.js';
  import { checking, flashing, flashLit, foldHidden, taskMotion } from '#lib/motion.svelte.js';
  import { untrack } from 'svelte';
  import { slowed } from '#lib/animation-speed.js';
  import { MOTION, reducedMotion } from '#lib/motion/tokens.js';
  import { drop } from '#lib/drag-motion.svelte.js';
  import { litRows } from '#lib/float-lit.svelte.js';
  import { colorBg } from '#lib/lists.js';
  import { rowMeta, type RowMetaPart } from '#lib/row-meta.svelte.js';
  import CalendarDays from '@lucide/svelte/icons/calendar-days';
  import { feedback } from '#lib/feedback.svelte.js';
  import { touchOnly } from '#lib/pointer.js';
  import MemberAvatar from './MemberAvatar.svelte';
  import ListIcon from './ListIcon.svelte';
  import NoteMark from './NoteMark.svelte';
  import TaskCheckbox from './TaskCheckbox.svelte';
  import ProgressRing from './ProgressRing.svelte';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { clampTitle } from '#lib/title-clamp.js';
  import { placeDetails } from '#lib/details-place.js';
  import { descriptionLine } from '#lib/description-line.js';
  import { notePreview } from '#lib/notes.js';
  import { chipClass } from '#lib/colors.js';
  import { tips } from '#lib/tips.svelte.js';
  import { holdUnsaved } from '#lib/unsaved.js';
  import { counting, countRender } from '#lib/render-count.js';
  import { uploadProgress } from '#lib/uploads.svelte.js';
  import GripVertical from '@lucide/svelte/icons/grip-vertical';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';

  let {
    task,
    selected,
    onselect,
    onhold,
    onpick,
    ontoggle,
    list,
    sectionName,
    sortable,
    menu,
    card = false,
    shows = ['date', 'tags', 'people', 'counts'],
    dragDisabled,
    subtasks,
    up,
    tint,
    nest,
    still = false,
    readonly = false,
    groupDate,
  }: {
    task: Task;
    /** Shown with its icon in views that mix lists (Today, search) */
    list?: {
      name: string;
      /** Its name with its area, as worked out already (else from the view's lists) */
      label?: string;
      icon: string | null;
      color: string | null;
      inbox: boolean;
    };
    /** Its section, in a list that isn't grouped by section */
    sectionName?: string;
    selected: boolean;
    /** Gets the click, so Ctrl/⌘/Shift can select several tasks */
    onselect: (e?: MouseEvent) => void;
    /** A long press on a touch screen: selects the task (instead of the menu) */
    onhold?: () => void;
    /** A swipe that selects: starts a selection with this task, or toggles it in the one in progress */
    onpick?: () => void;
    ontoggle: (done: boolean) => void;
    /** Set by SortableTaskRow: the row, dragged as a whole. */
    sortable?: {
      attach: Attachment<HTMLElement>;
      isDragging: boolean;
      /** Dropped, landing (dnd-kit's drop animation) */
      isDropping?: boolean;
      /** Cancels a drag in progress */
      cancel: () => void;
      /** How far (px) the drag in progress has moved */
      moved: () => number;
    };
    /** On a board: a card instead of a row with hairlines */
    card?: boolean;
    /** Why this row can't be dragged here: trying to says so. */
    dragDisabled?: string;
    /** Its list's colour, in views that show tasks of several lists */
    tint?: string | null;
    /** A board card's parts below the title (the view option) */
    shows?: ('date' | 'tags' | 'people' | 'counts')[];
    /**
     * While a task is dragged to the right: 'target', the task it would become a subtask of;
     * 'source', the dragged one (indented, as it would be).
     */
    nest?: 'target' | 'source';
    /** It has subtasks, shown under it: how many are done, and folding them away */
    subtasks?: { done: number; total: number; folded: boolean; ontoggle: () => void };
    /**
     * A subtask shown in its own section, away from its parent (3sjHeZGe): the parent, named first
     * on its details line ("↰ Desktop app").
     */
    up?: Pick<Task, 'id' | 'title'>;
    /** The right-click menu's actions; without them, no menu. */
    menu?: TaskMenuActions;
    /**
     * No motion in or out: the copy that follows the pointer while dragging. (Its task is gone by
     * the time its outro would start.)
     */
    still?: boolean;
    /**
     * Only to look at (a list's read-only link, SharedPage): the checkbox only shows, its details
     * open no menus; a click opens the task.
     */
    readonly?: boolean;
    /** The day of the group the row sits under (Upcoming's day headings): its start isn't said again */
    groupDate?: string;
  } = $props();
  // Tests count rows handed new props (e2e/row-renders.spec.ts): every one redraws, its dates and
  // its sortable included.
  if (counting())
    $effect.pre(() => {
      void [task, list, sectionName, menu, tint, subtasks, groupDate, onselect, ontoggle];
      countRender('TaskRow');
    });
  const ws = getWorkspace();
  const AVATAR_INITIALS = 'text-initials';
  /** The grip and ⋯ beside a hovered row: on its first line, mouse only */
  const HOVER_PART =
    'text-muted-foreground absolute top-(--task-row-pt) flex h-(--row-line) items-center justify-center rounded-sm opacity-0 transition-opacity duration-(--motion-fade) group-hover:opacity-100 pointer-coarse:hidden';
  /**
   * A detail that opens its menu on a click (V0Tfz1RQ): with a mouse it lights up under it, a
   * little past its edges (a shadow in the same colour, so nothing moves).
   */
  const META = $derived(
    readonly
      ? 'text-muted-foreground rounded-sm'
      : 'text-muted-foreground rounded-sm pointer-fine:cursor-pointer hover:bg-accent hover:shadow-[0_0_0_3px_var(--accent)]',
  );
  /** The page filter (F) hides what doesn't match; none outside the main screen. */
  const filter = ws?.filter;
  const drag = ws?.drag;
  const view = ws?.model;
  /** The workspace's clock, so the dates' words and colours move on at midnight */
  const today = $derived(ws?.nav.today ?? localDate());
  const sameDay = (due: { date: string }) => !!viewDate && due.date === viewDate;
  /** The day the view or group is about: a start on it isn't repeated in the row (A6) */
  const viewDate = $derived(groupDate ?? (ws?.nav.current === 'today' ? today : undefined));
  /** The view options: the title cut after so many lines (0: never), the description below it. */
  const lines = $derived(view?.config.lines ?? 2);
  /** Tags shown in the row's details; the others are a "+N" */
  /**
   * A note shows its first line below its title, whatever the option
   * (two in the Notes view); a task the description's start with the option on.
   */
  const inNotebook = $derived(
    task.kind === 'note' && (!!ws?.nav.isNotebook(task.listId) || ws?.nav.current === 'notes'),
  );
  const noteLines = $derived(
    task.kind === 'note' ? notePreview(task.body, inNotebook ? 3 : 1) : null,
  );
  /** A notebook and the Notes view: the row's details always on a line of their own (xeHwMxDC) */
  const detailsOwnLine = $derived(!!ws?.nav.bookLayout);
  /** The Notes view: the row's list as a chip in its colour */
  const noteChip = $derived(ws?.nav.current === 'notes');
  const description = $derived(
    noteLines ? noteLines.join(' ') : view?.config.notes ? descriptionLine(task.body) : '',
  );
  /**
   * The placeholder of a task being dragged (faded; a copy follows the pointer), also while the
   * copy lands on it, and from the first frame when it's shown anew
   * (dragged into another section: a new row, which dnd-kit takes as the dragged one a frame late).
   */
  const placeholder = $derived(
    !!sortable &&
      (sortable.isDragging ||
        (!!sortable.isDropping && drop.landed !== task.id) ||
        (!!drag?.dragging && drag.dragSource === task.id)),
  );

  /**
   * Phones, once a task is selected (1FFmtIB2): every row shows a round box at its right end that
   * selects or deselects it, besides a tap on the row and the swipe.
   */
  const pickBox = $derived(
    !!onpick && !readonly && !!ws?.shell.phone && !(ws?.sel.picked.empty ?? true),
  );

  /** Touch swipes do what Settings say, with the right-click menu's actions. */
  const swipe = $state({ dx: 0, active: false, armed: false });
  // Selected or not any more (it opened or closed, mostly): its colour fades, in step with the
  // card riding over it, whose glass it shows through (it was there at
  // once). A hover's comes and goes at once, as before.
  let colourFades = $state(false);
  let wasSelected = untrack(() => selected);
  $effect.pre(() => {
    if (selected === wasSelected) return;
    wasSelected = selected;
    // (Animations off: at once, as everything)
    if (reducedMotion()) return;
    colourFades = true;
    const t = setTimeout(() => (colourFades = false), slowed(MOTION.morph) + 50);
    return () => clearTimeout(t);
  });
  const actionFor = (dir: 'left' | 'right'): SwipeAction =>
    (dir === 'right' ? app.synced.swipeRight : app.synced.swipeLeft).current;
  const shown = $derived.by(() => {
    if (swipe.dx === 0) return null;
    const action = actionFor(swipe.dx > 0 ? 'right' : 'left');
    return swipeFits(action, task.kind) ? SWIPE_ACTIONS.find((a) => a.value === action) : null;
  });
  /**
   * Made once: an `{@attach}` that calls `swipeable` runs again whenever a prop it reads changes
   * (`card`, read through the list's props object, which every change in the list makes anew),
   * and each run dropped the swipe in progress (CNUNel4v).
   */
  const swipeRow = swipeable({
    state: swipe,
    enabled: (dir) =>
      swipeFits(actionFor(dir), task.kind) && (actionFor(dir) === 'select' ? !!onpick : !!menu),
    onswipe: swiped,
    // Nor while a card is open in place: the finger is there for the card (selecting its
    // text, scrolling), not for this row or the ones around it.
    paused: () => !!sortable?.isDragging || !!ws?.cardOpen,
  });
  function swiped(dir: 'left' | 'right') {
    const action = actionFor(dir);
    tips.learned('swipe');
    // A note has nothing to complete and no date.
    if (!swipeFits(action, task.kind)) return;
    if (action === 'select') onpick?.();
    else if (action === 'complete') ontoggle(!task.completedAt);
    else if (action === 'delete') menu?.ondelete();
    else if (action === 'today' || action === 'tomorrow')
      menu?.ondue({
        date: addDays(localDate(), action === 'today' ? 0 : 1),
        time: task.start?.time ?? null,
      });
    else if (action === 'date') pickDate();
    else if (action === 'menu') openSwipedMenu();
  }

  /**
   * Swiped to "Pick date…": the date picker its menu's date entry opens (TaskMenu): on phones the
   * open task's date sheet, elsewhere the row's date editor at the row.
   */
  function pickDate() {
    if (!menu) return;
    if (ws?.shell.phone && menu.onopenpart) menu.onopenpart('when');
    else if (rowEl) rowMeta.current = { task, part: 'start', at: rowEl };
  }

  /** Swiped to "Menu": its menu, as a long press or ⋯ opens it (a sheet on phones) */
  function openSwipedMenu() {
    if (!menu || !rowEl) return;
    const r = rowEl.getBoundingClientRect();
    actionLabel('task-menu');
    taskMenu.current = { ...menu, task, ontoggle, x: r.left + 16, y: r.bottom };
  }

  /**
   * A pen or touchscreen with a mouse menu: holding a task starts a drag and, held still, the
   * menu (the browser's long press). Moved: it's a drag, no menu. Still: the menu, and no drag.
   */
  function menuAllowed(): boolean {
    if (!sortable?.isDragging) return true;
    if (sortable.moved() > 8) return false;
    sortable.cancel();
    return true;
  }

  /** The menu (TaskMenu, one for all rows), where it was asked for. */
  function openMenu(e: MouseEvent) {
    if (!menu) return;
    // Fields keep the browser's own menu (paste); not the title being edited in its row, which is
    // still the row's (as on the rows beside it).
    const field = (e.target as Element).closest('input, textarea, [contenteditable="true"]');
    if (field && !field.hasAttribute('data-row-title-field')) return;
    e.preventDefault();
    // On touch the long press selects; the menu is for the mouse (and a selected task's ⋯). A row
    // that can be dragged is selected when it's let go without moving (Drag), so a drag never
    // turns into a selection while the finger is still on it.
    if (onhold && ((e as PointerEvent).pointerType ?? (touchOnly() ? 'touch' : '')) === 'touch') {
      if (!sortable) {
        onhold();
        if (touchAt) touchAt.held = true;
      }
      return;
    }
    if (!menuAllowed()) return;
    actionLabel('task-menu');
    taskMenu.current = { ...menu, task, ontoggle, x: e.clientX, y: e.clientY };
  }

  const hasLinks = $derived(titleParts(task.title).some((p) => p.href));

  /**
   * A list's row on a desktop shows a grip on its left and ⋯ on its right while hovered, inside
   * its wash, which reaches into the list's margin: the grip only says it can be
   * dragged (the row drags as a whole), ⋯ opens the right-click menu below it.
   */
  const hoverParts = $derived(!card && !readonly && !!menu && !ws?.shell.phone);
  const grip = $derived(hoverParts && !!sortable && !dragDisabled);
  /** Its menu is open: ⋯ and the wash stay while it is */
  const menuOpen = $derived(hoverParts && taskMenu.openFor(task.id));
  /** When its menu last closed: a click on ⋯ that closed it (pressing outside it) doesn't open it again */
  let menuClosedAt = 0;
  $effect(() => {
    if (!menuOpen) return;
    return () => (menuClosedAt = performance.now());
  });
  function openMore(e: MouseEvent) {
    if (!menu || performance.now() - menuClosedAt < 400) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    actionLabel('task-menu');
    taskMenu.current = { ...menu, task, ontoggle, x: r.right, y: r.bottom + 4, align: 'end' };
  }

  /**
   * Desktop with the side panel: the open task's title is edited right here, in its row or card
   * (the panel shows the rest; selection.svelte.ts `titleInRow`, fL2fwmHL). A field that flows like
   * the title did, so its details stay after its last word.
   */
  const titleHere = $derived(!hasLinks && !!ws?.sel.titleInRow && ws.sel.isOpen(task.id));
  let titleField = $state<HTMLElement>();
  /** Where the title was clicked, in characters: the caret goes there (null: at its end) */
  let caretAt: number | null = null;
  function clickedAt(e: MouseEvent, el: HTMLElement): number | null {
    const pos = document.caretPositionFromPoint?.(e.clientX, e.clientY);
    if (!pos || !el.contains(pos.offsetNode)) return null;
    const range = document.createRange();
    range.setStart(el, 0);
    range.setEnd(pos.offsetNode, pos.offset);
    return range.toString().length;
  }
  $effect(() => {
    const field = titleField;
    if (!field || ws?.sel.rowTitleFocus !== task.id) return;
    untrack(() => {
      ws.sel.rowTitleFocus = null;
      field.focus({ preventScroll: true });
      const text = field.firstChild;
      const at = Math.min(caretAt ?? Infinity, text?.textContent?.length ?? 0);
      caretAt = null;
      if (text) getSelection()?.collapse(text, at);
    });
  });
  /** Typed, not saved yet (saved after a pause, on leaving the field, or going away) */
  let typed: string | null = null;
  let typedTimer: ReturnType<typeof setTimeout> | undefined;
  function saveTitle() {
    // (Called as every row goes: a timer call per row added up to ~35 ms when a list of 75 rows
    // left, at 4× CPU, Vdj17aCJ.)
    if (typedTimer !== undefined) {
      clearTimeout(typedTimer);
      typedTimer = undefined;
    }
    const title = typed;
    typed = null;
    if (title !== null && title !== task.title) ws?.act.change(task.id, { title });
  }
  $effect(() => () => saveTitle());
  $effect(() => (titleHere ? holdUnsaved(saveTitle) : undefined));
  // The field gone without a blur (closed, the row away): the row needn't keep its place any more.
  $effect(() => {
    if (!titleHere) return;
    return () => {
      if (ws?.sel.titleTyping === task.id) ws.sel.titleTyping = null;
    };
  });
  // Its text: the task's, unless being typed in (a change from the panel or elsewhere shows).
  $effect(() => {
    const title = oneLine(task.title);
    const field = titleField;
    if (field && document.activeElement !== field && field.textContent !== title)
      field.textContent = title;
  });
  /** Who it's assigned to, if that's a member of its (shared) list. */
  const assignee = $derived(app.assigneeOf(task));
  /** How far its files on their way are (0 to 1), null when none are */
  const coming = $derived(uploadProgress(task.id));
  /**
   * Rows that can't be dragged here (sorted, completed): trying to says why, once the mouse has
   * moved a little with the button down, as a drag would.
   */
  let pressedAt: { x: number; y: number } | null = null;
  /**
   * The same on touch: where the finger went down, and whether it was held long enough to select
   * the task (as it starts a drag where dragging works). Moving on from there says why it doesn't.
   */
  let touchAt: { x: number; y: number; held: boolean } | null = null;
  /**
   * Hidden by the page filter (in a short list the row stays, hidden): it folds away and open
   * with a change of the filter's tags or Completed (motion.svelte.ts foldHidden).
   */
  let rowEl = $state<HTMLLIElement>();
  let hiddenNow = $state(untrack(() => filter?.hides(task.id) ?? false));
  let folding: { cancel(): void } | null = null;
  $effect(() => {
    const hide = filter?.hides(task.id) ?? false;
    untrack(() => {
      // Changed back meanwhile: it stays as it is now.
      folding?.cancel();
      folding = null;
      if (hide === hiddenNow) return;
      if (!rowEl) hiddenNow = hide;
      else folding = foldHidden(rowEl, hide, () => (hiddenNow = hide));
    });
  });

  function triedDrag(e: PointerEvent) {
    if (!pressedAt || !dragDisabled || card) return;
    if (Math.hypot(e.clientX - pressedAt.x, e.clientY - pressedAt.y) < 8) return;
    pressedAt = null;
    feedback.note(m.drag_disabled({ reason: dragDisabled }));
  }

  function triedTouchDrag(e: TouchEvent) {
    const t = e.touches[0];
    if (!touchAt?.held || !dragDisabled || !t) return;
    if (Math.hypot(t.clientX - touchAt.x, t.clientY - touchAt.y) < 8) return;
    touchAt = null;
    feedback.note(m.drag_disabled({ reason: dragDisabled }));
  }
</script>

{@render row(menu ? { oncontextmenu: openMenu } : {})}

{#snippet row(props: Record<string, unknown>)}
  <!-- (listitem said outright: a long list draws its rows in blocks, WindowedRows.) -->
  <li
    {...props}
    role="listitem"
    class={cn(
      // Cards scroll the board sideways and are dragged as a whole; rows swipe sideways.
      'group relative rounded-md',
      // Touch: a long press selects the task or starts a drag, never the text (nor iOS's callout).
      'pointer-coarse:select-none pointer-coarse:touch-callout-none',
      !card && 'touch-pan-y',
      card
        ? // Plain rows like the list's (no edges); the column's heading line keeps columns apart.
          'focus-ring mb-0.5 rounded-lg'
        : // No lines between tasks: spacing keeps them apart.
          '',
      shown && 'overflow-hidden after:hidden',
      // The placeholder; a copy follows the pointer (MainApp's DragOverlay).
      placeholder && 'opacity-40',
      nest === 'target' && 'ring-state/60 bg-accent/60 ring-2 after:hidden',
    )}
    data-testid="task"
    data-board-card={card || undefined}
    data-task-id={task.id}
    hidden={hiddenNow || undefined}
    bind:this={rowEl}
    data-checking={(checking.has(task.id) && !task.completedAt) || undefined}
    in:taskMotion|global={still ? '' : task.id}
    out:taskMotion|global={still ? '' : task.id}
    data-selected={selected || undefined}
    data-float-lit={litRows.has(task.id) || undefined}
    data-menu-open={menuOpen || undefined}
    data-dragging={sortable?.isDragging || undefined}
    data-stays-put={(!!dragDisabled && !card) || undefined}
    data-nest-source={(sortable?.isDragging && nest === 'source') || undefined}
    {@attach sortable?.attach}
    {@attach card ? undefined : swipeRow}
  >
    {#if shown && shown.value !== 'none'}
      <div
        class={cn(
          'absolute inset-0 flex items-center rounded-md px-4 text-sm font-medium text-white transition-opacity',
          shown.bg,
          swipe.dx > 0 ? 'justify-start' : 'justify-end',
          !swipe.armed && 'opacity-60',
        )}
        data-testid="swipe-action"
        aria-hidden="true"
      >
        {#if shown.value === 'select'}<ListChecks class="mr-2 size-4" />{/if}{shown.label()}
      </div>
    {/if}
    {#if hoverParts && !placeholder && !shown && (!selected || colourFades) && !(checking.has(task.id) && !task.completedAt)}
      <!-- The hover wash, wide enough for the grip and ⋯ beside the row (A23); absolute, so
           nothing moves when it shows. Opened, it fades out as the selection's colour fades in
           over it: gone at once, the row dipped to the page's colour in between (IBFfyGAR).
           Selected, the hover's classes go rather than being overruled with !important: Chrome
           plays no transition of an !important property on the compositor (ABX7CmlI). -->
      <span
        class={cn(
          'bg-accent/60 pointer-events-none absolute inset-y-0 -right-7 rounded-md opacity-0 transition-opacity',
          grip ? '-left-6' : 'left-0',
          selected
            ? 'duration-(--motion-morph) ease-(--ease-in-out)'
            : 'duration-(--motion-fade) group-hover:opacity-100 group-data-menu-open:opacity-100',
        )}
        aria-hidden="true"
        data-testid="row-hover-band"
      ></span>
    {/if}
    {#if hoverParts && !placeholder && !shown}
      <!-- The selection's colour while it fades in or out: a layer whose opacity the compositor
           plays, as it does the hover wash's under it. The row's own background-color, which the
           main thread plays, fell behind the wash while opening a task kept that thread busy: the
           wash went, the colour hadn't come, and the row dipped to the page's colour between
           (IBFfyGAR, notebook.spec on CI). Shown only while it fades; the row's own colour, the
           same, before and after. Only with the wash: without one (phones, a board's cards) the
           row's own colour fades, with no layer more in every row. -->
      <span
        class={cn(
          'pointer-events-none absolute inset-0 rounded-md transition-opacity duration-(--motion-morph) ease-(--ease-in-out)',
          card ? 'bg-accent' : 'bg-selection',
          selected ? 'opacity-100' : 'opacity-0',
          // (Being checked off: the wash behind it shows, as the row's own colour goes then.)
          (!colourFades || (checking.has(task.id) && !task.completedAt)) && 'invisible',
        )}
        aria-hidden="true"
        data-testid="row-selection-fade"
      ></span>
    {/if}
    <!-- The title is the row's button for the keyboard; this only widens what a click hits. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div
      class={cn(
        // Long titles wrap: the checkbox and the details stay on the first line (--line high).
        // Desktop: a little smaller text, as desktop apps have.
        'relative flex items-start gap-[0.6875rem] md:gap-2.5 rounded-md px-2 pt-(--task-row-pt) pb-(--task-row-pb) [--line:var(--row-line)]',
        // All of it opens the task, so all of it shows the pointer (with a mouse).
        'pointer-fine:cursor-pointer',
        // Being checked off: the wash behind it shows (layout.css [data-checking]).
        (checking.has(task.id) && !task.completedAt) || (hoverParts && colourFades && !shown)
          ? 'bg-transparent'
          : selected && card
            ? 'bg-accent'
            : selected
              ? 'bg-selection'
              : shown
                ? 'bg-background'
                : !hoverParts && 'group-hover:bg-accent/60 group-data-menu-open:bg-accent/60',
        // Snapping back is a move.
        !swipe.active && 'transition-transform duration-(--motion-move) ease-(--ease-out)',
      )}
      style:transform={swipe.dx ? `translateX(${swipe.dx}px)` : undefined}
      style:transition={colourFades && !hoverParts
        ? [
            !swipe.active && 'transform var(--motion-move) var(--ease-out)',
            'background-color var(--motion-morph) var(--ease-in-out)',
          ]
            .filter(Boolean)
            .join(', ')
        : undefined}
      onpointerdown={(e) =>
        (pressedAt =
          e.pointerType === 'mouse' && e.button === 0 ? { x: e.clientX, y: e.clientY } : null)}
      onpointermove={triedDrag}
      onpointerup={() => (pressedAt = null)}
      ontouchstart={(e) => {
        const t = e.touches.length === 1 ? e.touches[0] : undefined;
        touchAt =
          t && dragDisabled && !sortable ? { x: t.clientX, y: t.clientY, held: false } : null;
      }}
      ontouchmove={triedTouchDrag}
      ontouchend={() => (touchAt = null)}
      ontouchcancel={() => (touchAt = null)}
      onmousedown={(e) => {
        // Shift/Ctrl/⌘-click picks tasks: no text selected from the last click to this one, and
        // no focus either (the held key makes the browser draw the focus ring as if typed).
        const t = e.target as Element;
        if (
          e.button === 0 &&
          (e.shiftKey || e.ctrlKey || e.metaKey) &&
          !t.closest('input, textarea')
        )
          e.preventDefault();
      }}
      onclick={(e) => {
        // The row's empty space opens the task too, beside the title's paragraph as well (the
        // title is the button for the keyboard). Its buttons, links and fields do their own thing.
        const own = (el: Element | null) =>
          !!el && el !== e.currentTarget && e.currentTarget.contains(el);
        const t = e.target as Element;
        if (
          own(
            t.closest(
              'button, a, input, textarea, label, [role=button], [role=checkbox], [contenteditable=true]',
            ),
          )
        )
          return;
        if (own(t.closest('[data-testid=task-meta]'))) return;
        onselect(e);
      }}
    >
      {#if tint}
        <span
          class="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-full {colorBg(tint)}"
          data-testid="list-tint"
          aria-hidden="true"
        ></span>
      {/if}
      {#if task.kind === 'note'}
        <span class={ROW_CHECK_LINE} data-testid="note-icon" data-note-icon>
          <NoteMark priority={task.priority} aria-label={m.note()} class={ROW_NOTE_MARK} />
        </span>
      {:else}
        <span class={ROW_CHECK_LINE}>
          <TaskCheckbox
            mark={readonly}
            checked={!!task.completedAt || checking.has(task.id)}
            cancelled={task.cancelled}
            onchange={readonly ? undefined : ontoggle}
            onhold={menu?.onwontdo
              ? (at) => {
                  actionLabel('task-menu');
                  if (menu) taskMenu.current = { ...menu, task, ontoggle, close: true, ...at };
                }
              : undefined}
            aria-label={named(
              task.cancelled
                ? m.wontdo_reopen()
                : task.completedAt
                  ? m.mark_not_done()
                  : m.mark_done(),
              hasLinks ? plainTitle(task.title) : task.title,
            )}
            class={cn(
              // Done tasks are muted, checkbox included.
              TASK_CHECKBOX,
              ROW_CHECKBOX,
              task.priority &&
                !task.completedAt &&
                `${priority(task.priority).border} ${priority(task.priority).fill}`,
            )}
            data-priority={task.priority || undefined}
          />
        </span>
      {/if}
      {#snippet titleEditor()}
        <!-- Plain text only: no line breaks, formatting or pasted markup. -->
        <span
          bind:this={titleField}
          contenteditable="true"
          role="textbox"
          tabindex="0"
          aria-label={m.title()}
          spellcheck="false"
          class={cn(
            'inline cursor-text rounded-sm text-left outline-none',
            'empty:before:text-muted-foreground empty:before:content-[attr(data-placeholder)]',
            // A long title keeps the row's lines and scrolls inside them, so the rows below
            // don't move while it's typed (RHudcbpZ).
            'in-data-clamped:block in-data-clamped:max-h-[calc(var(--title-lines)*1lh)] in-data-clamped:overflow-y-auto in-data-clamped:scrollbar-none',
            (task.completedAt || checking.has(task.id)) && 'text-muted-foreground',
            task.cancelled && WONTDO_TITLE,
          )}
          data-placeholder={m.title()}
          data-scroll-bare
          data-testid="task-title"
          data-row-title-field
          {@attach (field) => {
            // Once, as it appears: an attachment re-runs when what it reads changes, and the
            // title saved while typing put the caret back at the start (RHudcbpZ).
            field.textContent = untrack(() => oneLine(task.title));
          }}
          onbeforeinput={(e) => {
            if (
              e.inputType.startsWith('format') ||
              /^insert(Paragraph|LineBreak)$/.test(e.inputType)
            )
              e.preventDefault();
          }}
          onpaste={(e) => {
            e.preventDefault();
            const text = oneLine(e.clipboardData?.getData('text/plain') ?? '');
            document.execCommand('insertText', false, text);
          }}
          ondrop={(e) => e.preventDefault()}
          oninput={(e) => {
            typed = oneLine(e.currentTarget.textContent ?? '');
            clearTimeout(typedTimer);
            typedTimer = setTimeout(saveTitle, 300);
          }}
          onfocus={() => ws && (ws.sel.titleTyping = task.id)}
          onblur={() => {
            saveTitle();
            if (ws?.sel.titleTyping === task.id) ws.sel.titleTyping = null;
          }}
          onkeydown={(e) => {
            // As in the details' title: Enter saves and closes the task (Escape closes it too,
            // WindowShortcuts; what's typed is saved as the field goes).
            if (e.key === 'Enter' && !e.isComposing) {
              e.preventDefault();
              saveTitle();
              if (ws) {
                ws.sel.selectedId = null;
                ws.shell.expandedId = null;
              }
            }
          }}
        ></span>
      {/snippet}
      {#snippet titlePart(inline = false)}
        <!-- With links in it, not a button: links can't be inside one. In a row's paragraph,
             a span: a button can't flow as text (it stays a box as wide as its lines). -->
        {@const plain = hasLinks || inline}
        {#if titleHere && inline}
          {@render titleEditor()}
        {:else}
          <svelte:element
            this={inline ? 'span' : hasLinks ? 'div' : 'button'}
            type={plain ? undefined : 'button'}
            role={plain ? 'button' : undefined}
            tabindex={plain ? 0 : undefined}
            onkeydown={plain
              ? (e: KeyboardEvent) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    (e.currentTarget as HTMLElement).click();
                  }
                }
              : undefined}
            class={cn(
              inline
                ? 'inline text-left in-data-clamped:line-clamp-(--title-lines)'
                : `line-clamp-12 min-w-0 flex-1 py-1 text-left wrap-anywhere ${ROW_TITLE}`,
              (task.completedAt || checking.has(task.id)) && 'text-muted-foreground',
              task.cancelled && WONTDO_TITLE,
              !task.title && 'text-muted-foreground italic',
            )}
            onclick={(e: MouseEvent) => {
              // A link opens itself, but not on a phone: a tap on the row opens the task wherever
              // it lands (9nnzFzh1; an open task's links open, TaskDetail).
              if ((e.target as Element).closest('a') && !touchOnly()) return;
              caretAt = clickedAt(e, e.currentTarget as HTMLElement);
              onselect(e);
            }}
            aria-keyshortcuts={!sortable || task.parent
              ? undefined
              : card
                ? CARD_MOVE_KEYS
                : MOVE_KEYS}
            data-testid="task-title"
            data-title-area={inline ? undefined : ''}
          >
            {#if task.title}<TitleText
                title={task.title}
                linksOpen={!touchOnly()}
              />{:else}{m.untitled()}{/if}
          </svelte:element>
        {/if}
      {/snippet}
      {#snippet meta(inline = false)}
        {@const has = (part: (typeof shows)[number]) => !card || shows.includes(part)}
        <!-- One date: the deadline once it's 3 days away or closer, else the start. -->
        {@const nearDeadline = !!task.deadline && task.deadline.date <= addDays(today, 3)}
        {@const showStart = !!task.start && has('date') && !(task.deadline && nearDeadline)}
        {@const showDeadline = !!task.deadline && has('date') && (!task.start || nearDeadline)}
        {@const checklistDone =
          task.checklistMode && task.checklist.length && has('counts')
            ? { done: task.checklist.filter((i) => i.done).length, total: task.checklist.length }
            : null}
        <!-- A click on the counts opens the task like one on its title (the keyboard has the
             title for that); the subtask count is its own button. With a mouse, a date, tag,
             the avatar, list or section opens its own menu there (V0Tfz1RQ; RowMetaMenu), with a
             finger the task. -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <span
          class={cn(
            // Right after the title's last word (rows and cards), as one block: if it doesn't
            // fit there, all of it goes to a line of its own, flush left. One line, in a fixed
            // order (date first, tags last): what can shrink (list, section, tags) truncates,
            // so rows keep a steady height (D3Z5jj6w). The space before it (see the callers) vanishes at a
            // line start, unlike a margin. Hidden with nothing in it: `empty:` never matches
            // (Svelte leaves spaces between its blocks), and an empty box after a title whose
            // last line is full would take a line of its own (jE1JhQfg).
            // Beside the title or on a line of their own: lib/details-place.ts decides.
            'row-details',
            // (One room between all of them, the marks' too: 10 px)
            inline
              ? 'inline-flex max-w-full items-center gap-x-[10px] align-middle tabular-nums not-has-[>*]:hidden'
              : 'flex max-w-full items-center gap-x-[10px] has-[>*]:pb-1 tabular-nums not-has-[>*]:hidden',
          )}
          data-testid="task-meta"
          onclick={(e) => {
            const t = e.target as Element;
            if (t.closest('button, a')) return;
            const part = t.closest<HTMLElement>('[data-meta]');
            if (part && !readonly && !touchOnly() && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
              rowMeta.current = { task, part: part.dataset.meta as RowMetaPart, at: part };
              return;
            }
            onselect(e);
          }}
        >
          {#if up}
            {@const name = plainTitle(up.title) || m.untitled()}
            <span
              class="text-muted-foreground flex max-w-40 min-w-0 items-center text-row-meta md:text-xs"
              aria-label={m.drag_subtask_of({ parent: name })}
              data-testid="task-up"
              ><span class="truncate"><span aria-hidden="true">↰&nbsp;</span>{name}</span></span
            >
          {/if}
          {#if task.start && showStart && !(sameDay(task.start) && !task.start.time && !task.repeat && !task.reminders.length && !task.deadlineReminders.length)}
            {@const open = !task.completedAt}
            {@const said = sameDay(task.start)
              ? task.start.time
                ? timeLabel(task.start.time)
                : ''
              : dueLabel(task.start, today)}
            {@const late = open && task.start.date < today}
            <span
              class={cn(
                META,
                'flex shrink-0 items-center gap-1 text-row-meta md:text-xs',
                // Started today: Today in blue, whatever the accent. Started on an earlier day: that
                // day in red like a missed deadline, Today's Overdue group too (RlOgrnxn).
                late
                  ? 'text-destructive font-medium'
                  : open && task.start.date === today
                    ? 'text-info font-medium'
                    : 'text-muted-foreground',
              )}
              data-testid="due"
              data-meta="start"
            >
              <!-- Its icon: the repeat's when it repeats, else a calendar -->
              {#if task.repeat}<RepeatIcon
                  class="size-3 opacity-70"
                  aria-label={m.repeats()}
                />{:else if said}<CalendarDays class="size-3 opacity-70" aria-hidden="true" />{/if}
              {#if task.reminders.length || task.deadlineReminders.length}<Bell
                  class="size-3 opacity-70"
                  aria-label={m.reminder()}
                />{/if}
              {said}
            </span>
          {/if}
          {#if showStart && showDeadline}
            <!-- From its start to its deadline -->
            <span class="text-muted-foreground -mx-0.5 text-row-meta md:text-xs" aria-hidden="true"
              >→</span
            >
          {/if}
          {#if task.deadline && showDeadline}
            {@const date = dueLabel(task.deadline, today)}
            {@const countdown = deadlineLabel(task.deadline, today)}
            <span
              class={cn(
                META,
                'flex shrink-0 items-center gap-1 text-row-meta md:text-xs',
                !task.completedAt && task.deadline.date <= today
                  ? 'text-destructive font-medium'
                  : 'text-muted-foreground',
              )}
              {...tip(countdown !== date ? date : undefined)}
              aria-label={m.deadline_label({
                when: countdown !== date ? `${date}, ${countdown}` : date,
              })}
              data-testid="deadline"
              data-meta="deadline"
            >
              {#if !showStart && task.deadlineReminders.length}<Bell
                  class="size-3 opacity-70"
                  aria-label={m.reminder()}
                />{/if}
              <Hourglass class="size-3" aria-hidden="true" />
              {countdown}
            </span>
          {/if}
          {#if subtasks || checklistDone}
            <!-- One progress for both: the subtasks and the checklist's items (D3Z5jj6w). -->
            {@const done = (subtasks?.done ?? 0) + (checklistDone?.done ?? 0)}
            {@const total = (subtasks?.total ?? 0) + (checklistDone?.total ?? 0)}
            {#if subtasks}
              <button
                type="button"
                class="text-muted-foreground hover:text-foreground hover:bg-accent flex shrink-0 items-center gap-0.5 rounded-pill px-1 text-row-meta md:text-xs tabular-nums"
                aria-label={checklistDone
                  ? m.progress_toggle({ done, total })
                  : m.subtasks_toggle({ done, total })}
                aria-expanded={!subtasks.folded}
                data-testid="subtask-count"
                onclick={subtasks.ontoggle}
              >
                <ChevronRight class="size-3 motion-chevron {subtasks.folded ? '' : 'rotate-90'}" />
                <span aria-hidden="true">{done}/{total}</span>
              </button>
            {:else}
              <span
                class="text-muted-foreground flex shrink-0 items-center gap-0.5 text-row-meta md:text-xs tabular-nums"
                role="img"
                aria-label={m.checklist_progress({ done, total })}
                data-testid="checklist-count"
              >
                <!-- The ring the open card shows by its title (TjCIRQjx). -->
                <ProgressRing {done} {total} class="size-3" />
                {done}/{total}
              </span>
            {/if}
          {/if}
          {#if list}
            <!-- (The Notes view, 1Gbh2nbZ: a small chip in the list's colour.) -->
            <span
              class={cn(
                META,
                'flex max-w-32 min-w-0 items-center gap-1 text-row-meta md:text-xs',
                noteChip && ['rounded-full px-1.5', chipClass(list.color)],
              )}
              data-testid="task-list"
              data-meta="list"
            >
              <ListIcon {list} class="size-3 text-row-meta md:text-xs" />
              <span class="truncate"
                >{noteChip
                  ? list.name
                  : (list.label ??
                    areaLabel(ws.data.view.lists, { id: task.listId, name: list.name }))}</span
              >
            </span>
          {/if}
          {#if sectionName}
            <span
              class={cn(META, 'flex max-w-32 min-w-0 items-center gap-1 text-row-meta md:text-xs')}
              aria-label={m.task_in_section({ section: sectionName })}
              data-testid="task-section"
              data-meta="list"
            >
              <SectionIcon class="size-3 shrink-0 opacity-70" aria-hidden="true" />
              <span class="truncate">{sectionName}</span>
            </span>
          {/if}
          {#if task.tags.length && has('tags')}
            <!-- Tagged: the first tag as in the filter chips (its colour's dot, its name), "+N" for
                 the others (A5); all names are in the label and tip, and a click opens the tag
                 picker. -->
            <span
              class={cn(META, 'flex max-w-32 min-w-0 items-center gap-1 text-row-meta md:text-xs')}
              role="img"
              aria-label={m.task_tags({ tags: task.tags.join(', ') })}
              {...tip(task.tags.join(', '))}
              data-testid="task-tags"
              data-meta="tags"
              ><span
                class="size-1.5 shrink-0 rounded-full {colorBg(app.tagColor(task.tags[0]!))}"
                aria-hidden="true"
              ></span><span class="truncate" aria-hidden="true">{task.tags[0]}</span
              >{#if task.tags.length > 1}<span class="shrink-0" aria-hidden="true"
                  >+{task.tags.length - 1}</span
                >{/if}</span
            >
          {/if}
          {#if assignee && has('people')}
            <span
              {...tip(m.assigned_to({ name: app.nameOf(assignee.id, assignee.email) }))}
              aria-label={m.assigned_to({ name: app.nameOf(assignee.id, assignee.email) })}
              data-testid="task-assignee"
              data-meta="assignee"
              class={readonly
                ? 'relative flex rounded-full'
                : 'pointer-fine:cursor-pointer hover:ring-accent relative flex rounded-full hover:ring-2'}
            >
              <!-- In full colour (grey for a few hours, a veil of the
                   background before). -->
              <MemberAvatar
                userId={assignee.id}
                email={assignee.email}
                class="size-4"
                fallbackClass={AVATAR_INITIALS}
              />
            </span>
          {/if}
          {#if (task.comments.length || task.attachments.length || coming !== null || (task.body.trim() && !description)) && has('counts')}
            <!-- Marks without text (comments, files, notes): together at the end, as far apart as
                 the other details. Numbers are in their labels. -->
            <span
              class="text-muted-foreground flex shrink-0 items-center gap-x-[10px]"
              data-testid="task-marks"
            >
              {#if task.comments.length && has('counts')}
                {@const unread = app.guest ? 0 : unreadComments(task, app.me?.id).length}
                <span
                  class="flex shrink-0 items-center"
                  role="img"
                  aria-label={unread
                    ? m.comments_badge_unread({ count: task.comments.length, unread })
                    : m.comments_badge({ count: task.comments.length })}
                  data-testid="comment-count"
                  data-unread={unread || undefined}
                >
                  <!-- Unread: the bubble has a dot in the accent colour. -->
                  {#if unread}
                    <MessageSquareDot
                      class="size-3 opacity-85 [&_circle]:fill-state [&_circle]:stroke-state"
                      aria-hidden="true"
                    />
                  {:else}
                    <MessageSquare class="size-3 opacity-70" aria-hidden="true" />
                  {/if}
                </span>
              {/if}
              {#if (task.attachments.length || coming !== null) && has('counts')}
                <span
                  class="flex shrink-0 items-center gap-0.5"
                  aria-label={task.attachments.length
                    ? m.attachments_count({ count: task.attachments.length })
                    : undefined}
                  data-testid="attachment-count"
                >
                  <FileIcon class="size-3 opacity-70" aria-hidden="true" />
                  {#if coming !== null}
                    <!-- Files still on their way (the card closed before they were up): a small
                         ring filling as they go, quiet like the marks around it. -->
                    <svg
                      viewBox="0 0 12 12"
                      class="size-2.5 -rotate-90 opacity-60"
                      role="progressbar"
                      aria-label={m.attachments_uploading()}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(coming * 100)}
                      data-testid="row-upload"
                    >
                      <circle
                        cx="6"
                        cy="6"
                        r="4.5"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.5"
                        opacity="0.3"
                      />
                      <circle
                        cx="6"
                        cy="6"
                        r="4.5"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.5"
                        stroke-linecap="round"
                        pathLength="100"
                        stroke-dasharray="{Math.max(4, coming * 100)} 100"
                        class="transition-[stroke-dasharray] duration-(--motion-move) ease-(--ease-out)"
                      />
                    </svg>
                  {/if}
                </span>
              {/if}
              {#if task.body.trim() && has('counts') && !description}
                <!-- It has notes: a small mark, the notes are in the details. -->
                <span
                  class="flex shrink-0 items-center"
                  {...tip(m.has_notes())}
                  data-testid="notes-mark"
                >
                  <TextAlignStart class="size-3 opacity-70" role="img" aria-label={m.has_notes()} />
                </span>
              {/if}
            </span>
          {/if}
        </span>
      {/snippet}
      {#snippet descriptionPart()}
        {#if description}
          <!-- The view option: the description's start, one line right under the title (above the
               details when they have a line of their own; layout.css). -->
          {#if inNotebook && noteLines}
            <!-- A notebook's note: up to three lines of its body, each on its own line, wrapping -->
            <p
              class="row-details text-muted-foreground line-clamp-3 max-w-full pt-0.5 text-meta leading-5 font-normal whitespace-pre-line md:text-xs md:leading-4"
              data-testid="task-description"
            >
              {noteLines.join('\n')}
            </p>
          {:else}
            {#each noteLines ?? [description] as line, i (i)}
              <p
                class="row-details text-muted-foreground max-w-full truncate pt-0.5 text-meta leading-5 font-normal md:text-xs md:leading-4"
                data-testid="task-description"
              >
                {line}
              </p>
            {/each}
          {/if}
        {/if}
      {/snippet}
      {#if card}
        <!-- Like a row: the details beside the title or below it. -->
        <div class="flex min-w-0 flex-1 flex-col">
          <div
            class="min-w-0 py-1 wrap-anywhere {ROW_TITLE}"
            style:--title-lines={lines}
            data-title-area
            data-details-own-line={detailsOwnLine || undefined}
            data-described={(detailsOwnLine && !!description) || undefined}
            {@attach clampTitle(lines)}
            {@attach placeDetails}
          >
            {@render titlePart(true)}
            {@render meta(true)}
            {@render descriptionPart()}
            <!-- A cut title's last line, drawn on its own (lib/details-place.ts) -->
            <span data-cut-line aria-hidden="true"></span>
          </div>
        </div>
      {:else}
        <div class="flex min-w-0 flex-1 flex-col">
          <!-- The title, its details and description are one paragraph: the details right after
               the title when they fit beside it, else on a line of their own (details-place.ts). -->
          <div
            class="min-w-0 py-1 wrap-anywhere {ROW_TITLE}"
            style:--title-lines={lines}
            data-title-area
            data-details-own-line={detailsOwnLine || undefined}
            data-described={(detailsOwnLine && !!description) || undefined}
            {@attach clampTitle(lines)}
            {@attach placeDetails}
          >
            {@render titlePart(true)}
            {@render meta(true)}
            {@render descriptionPart()}
            <!-- A cut title's last line, drawn on its own (lib/details-place.ts) -->
            <span data-cut-line aria-hidden="true"></span>
          </div>
        </div>
      {/if}
      {#if pickBox && !placeholder}
        <!-- Round, so it's not taken for the task's own checkbox; the row's click skips it
             ([role=checkbox]). -->
        <span class={ROW_CHECK_LINE}>
          <button
            type="button"
            role="checkbox"
            aria-checked={selected}
            aria-label={m.swipe_select()}
            data-checked={selected || undefined}
            data-testid="pick-box"
            class={cn(
              'relative flex size-tick shrink-0 items-center justify-center rounded-full',
              'inset-ring-foreground/30 inset-ring-[1.5px] transition-colors duration-(--motion-fade)',
              'data-checked:bg-state data-checked:text-state-foreground data-checked:inset-ring-transparent',
              // A finger-sized target, into the row's padding
              'after:absolute after:-inset-x-[10px] after:-inset-y-[8px]',
            )}
            onclick={() => onpick?.()}
            oncontextmenu={(e) => {
              // A long press on it is no hold on the row: only its tap picks.
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            {#if selected}<Check class="size-3.5" strokeWidth={3} aria-hidden="true" />{/if}
          </button>
        </span>
      {/if}
    </div>
    {#if grip && !placeholder}
      <!-- Pressed, it's the row that's dragged (the row is the sortable); a click does nothing. -->
      <span
        class={cn(
          HOVER_PART,
          '-left-5 w-5 cursor-grab hover:text-foreground active:cursor-grabbing',
        )}
        aria-hidden="true"
        data-testid="row-grip"
        {...tip(m.drag_reorder())}
      >
        <GripVertical class="size-4" />
      </span>
    {/if}
    {#if hoverParts && !placeholder}
      <button
        type="button"
        class={cn(
          HOVER_PART,
          'hover:text-foreground hover:bg-accent focus-ring -right-6 w-6 cursor-pointer focus-visible:opacity-100 group-data-menu-open:opacity-100',
        )}
        aria-label={m.more()}
        tabindex={-1}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        data-testid="row-more"
        {...tip(m.more(), undefined, 'bottom')}
        onclick={openMore}
      >
        <Ellipsis class="size-4" />
      </button>
    {/if}
    {#if flashing.has(task.id)}
      <span
        class="row-flash bg-state/12 dark:bg-state/18 pointer-events-none absolute inset-0 rounded-inherit"
        data-testid="row-flash"
        data-lit={flashLit.has(task.id) || undefined}
        aria-hidden="true"
      ></span>
    {/if}
  </li>
{/snippet}
