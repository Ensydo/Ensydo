<script lang="ts">
  import { onDestroy } from 'svelte';
  import { moveDir } from '#lib/move-key.js';
  import { copyLink } from '#lib/copy.svelte.js';
  import { shareUrl } from '#lib/routes.js';
  import { taskKeyOf } from '#lib/task-keys.js';
  import { closeOnBack } from '#lib/back.svelte.js';
  import { closedAPeek } from '#lib/task-peek.js';
  import { ui } from '#lib/ui.svelte.js';
  import { tips } from '#lib/tips.svelte.js';
  import { addKey } from '#lib/add-key.svelte.js';
  import { taskCommands } from '#lib/workspace/commands.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import { actionLabel } from '#lib/telemetry-span.js';
  import { PINNED } from '#lib/arrange.js';

  const ws = getWorkspace();
  const { nav, sel, shell, addBar, filter, lists, model } = ws;

  /** What only working without a mouse needs (lib/keys-only): loaded with the first Tab */
  let keysOnly: Promise<unknown> | undefined;
  let stopKeysOnly: (() => void) | undefined;
  let gone = false;
  /** The last such key until it's loaded: a move pressed meanwhile is made then */
  let firstKey: KeyboardEvent;
  const startKeysOnly = () =>
    import('#lib/keys-only.js').then(
      (k) => {
        if (!gone) stopKeysOnly = k.keysOnly(ws, firstKey);
      },
      // (Not there, a release came meanwhile: the next Tab asks again.)
      () => (keysOnly = undefined),
    );
  onDestroy(() => {
    gone = true;
    stopKeysOnly?.();
  });

  /** A press's click is being dropped (swallowClick) */
  let swallowing = false;

  /** A menu or dialog that has the keys (bits-ui's AlertDialogs are role=alertdialog). Not one
   *  still fading out after it closed (data-state closed): a key pressed just after closing it (T
   *  after a new list's dialog) is a shortcut. Nor focus inside any modal, whatever its role: a
   *  letter there never acts on the task behind it. A closing one keeps the focus on its button
   *  while it fades out: that doesn't count either (/ right after Create habit, cTEScFnI). Nor
   *  focus inside an open popover (the view options): it holds on to it, so a new task's card
   *  opened behind it got none of the keys typed into it (wfgdxuBA). */
  const overlayOpen = () =>
    !!document.querySelector(
      '[role=dialog]:not([data-state=closed]),[role=alertdialog]:not([data-state=closed]),[role=menu]:not([data-state=closed])',
    ) ||
    !!document.activeElement?.closest(
      '[aria-modal=true]:not([data-state=closed]),[data-bits-floating-content-wrapper]:not(:has(> [data-state=closed]))',
    );

  /** Drops the click that ends this press (only that one: the next press lets go of it). */
  function swallowClick() {
    swallowing = true;
    const stop = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      done();
    };
    const done = () => {
      swallowing = false;
      removeEventListener('click', stop, true);
      removeEventListener('pointerdown', done, true);
    };
    addEventListener('click', stop, true);
    setTimeout(() => addEventListener('pointerdown', done, true));
  }

  // Phones: Back closes a new task's card first (adding what's written, as a tap beside it does).
  closeOnBack(
    () => !!addBar.newCard,
    () => addBar.closeNewCard(),
  );

  /** Where the pointer last was (desktop: T over a board's column) */
  let pointer: { x: number; y: number } | null = null;
  $effect(() => {
    const at = (e: PointerEvent) => (pointer = { x: e.clientX, y: e.clientY });
    addEventListener('pointermove', at, { passive: true, capture: true });
    return () => removeEventListener('pointermove', at, { capture: true });
  });

  /** The board's column under the pointer: below its heading, anywhere down the board in its width */
  function columnAtPointer(): string | undefined {
    const board = ws.board.boardEl;
    if (!board?.matches(':hover')) return undefined;
    const over = board.querySelector<HTMLElement>('[data-testid=column]:hover');
    if (over) return over.dataset.columnSection;
    if (!pointer) return undefined;
    const { x, y } = pointer;
    const col = [...board.querySelectorAll<HTMLElement>('[data-testid=column]')].find((c) => {
      const r = c.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top;
    });
    return col?.dataset.columnSection;
  }

  /** A card open in place, or (desktops) the card beside its task */
  const open = () => ws.cardOpen || (shell.besideCard && !!sel.selectedId);
  const close = () => {
    actionLabel('close-outside');
    if (addBar.newCard) addBar.closeNewCard();
    else sel.selectedId = null;
  };

  /** What a press outside the card does (null: nothing). */
  function outside(e: PointerEvent): (() => void) | null {
    // A press outside the card open in place folds it back, like Escape (TaskDetail saves on
    // close). Not for the card itself, its menus and pickers (portalled by bits-ui), another
    // task (that opens instead, and a drag starts there), the add field (it opens its own card) or
    // the Undo button.
    if (!open()) return null;
    if (e.button !== 0) return null;
    // (It closed a task's peek, as a press beside a popover only closes that.)
    if (closedAPeek(e)) return null;
    const t = e.target as HTMLElement | null;
    if (!t?.isConnected) return null;
    // Nor for what goes to another view (the sidebar's lists, views and tools): its click
    // shows that at once, the card going with the old view. Closed by the press, a mouse's
    // press and click apart, it closed first and then went.
    if (
      !shell.phone &&
      t.closest('[data-sidebar=menu-button],[data-sidebar=menu-sub-button],[data-tool-link]')
    )
      return null;
    // A checkbox beside it (another task's, a subtask's, a checklist line's) doesn't tick: the
    // press only closes the card, as one on empty space does, and its click is dropped.
    if (
      t.closest('[role=checkbox]') &&
      !t.closest(
        '[data-float-card],[data-testid=new-task-card],[role=dialog],[role=alertdialog],[role=menu],[data-bits-floating-content-wrapper]',
      )
    ) {
      return () => {
        close();
        swallowClick();
      };
    }
    // A press on another task while a new one is being written only closes the new one (adding
    // what's written): the click that follows doesn't open that task too.
    if (
      addBar.newCard &&
      t.closest('[data-testid=task]') &&
      !t.closest('[data-testid=new-task-card]')
    ) {
      return () => {
        addBar.closeNewCard();
        swallowClick();
      };
    }
    if (
      t.closest(
        '[data-float-card],[data-testid=float-scrim],[data-testid=new-task-card],[data-keeps-card],[data-add-row],[data-testid=task],main [data-task-id],[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[data-bits-floating-content-wrapper],[data-feedback],[data-notice]',
      ) ||
      // (A tooltip isn't something open: TipHost. Nor a menu still fading out: a press right after
      // Escape closed the card's ⋯ menu did nothing, layout.spec.)
      document.querySelector(
        '[role=dialog]:not([data-state=closed]),[role=alertdialog]:not([data-state=closed]),[role=menu]:not([data-state=closed]),[data-bits-floating-content-wrapper]:not(:has([data-testid=tip],> [data-state=closed]))',
      )
    )
      return null;
    return () => {
      close();
      // Phones: the press only closes it, what's under it (a section heading, the header's
      // buttons) doesn't act too. The round buttons do: they're for going on from here.
      if (shell.phone && !t.closest('[data-fabs]')) swallowClick();
    };
  }

  /**
   * A touch closes it once it ends as a tap, not as it starts: Android's Back gesture (a swipe in
   * from the screen's edge) starts as a touch on the page, which the system then takes over
   * (pointercancel); closing at once, the card closed and Back went back as well. A swipe that
   * scrolls the list leaves it open too.
   */
  /**
   * Desktops: a click outside the tasks lets go of the ones selected, like Escape. Not one on a
   * task (that picks or drags), with Ctrl/⌘ or Shift held (still picking), or on the selection's
   * bar, its menus and dialogs (they act on the tasks). Phones keep it until Back or Cancel.
   */
  function unpick(e: PointerEvent) {
    if (!sel.picked.size || shell.phone || e.pointerType === 'touch') return;
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const t = e.target as HTMLElement | null;
    if (!t?.isConnected) return;
    if (
      t.closest(
        '[data-testid=task],[data-testid=batch-bar],[data-testid=detail-panel],[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[data-bits-floating-content-wrapper],[data-feedback],[data-notice]',
      ) ||
      document.querySelector(
        '[role=dialog]:not([data-state=closed]),[role=alertdialog]:not([data-state=closed]),[role=menu]:not([data-state=closed]),[data-bits-floating-content-wrapper]:not(:has([data-testid=tip],> [data-state=closed]))',
      )
    )
      return;
    sel.picked.clear();
  }

  function pressed(e: PointerEvent) {
    unpick(e);
    const act = outside(e);
    if (!act) return;
    if (e.pointerType !== 'touch') return act();
    const { pointerId, clientX: x, clientY: y } = e;
    const end = (u: PointerEvent) => {
      if (u.pointerId !== pointerId) return;
      removeEventListener('pointerup', end, true);
      removeEventListener('pointercancel', end, true);
      if (u.type !== 'pointerup' || Math.hypot(u.clientX - x, u.clientY - y) >= 10 || !open())
        return;
      act();
      // A menu's button (a section's ⋯, the header's) opens as the finger lifts, before the
      // click (bits-ui): that doesn't reach it either. Only there: drag handles end on it.
      if (swallowing && (u.target as Element | null)?.closest?.('[aria-haspopup]'))
        u.stopPropagation();
    };
    addEventListener('pointerup', end, true);
    addEventListener('pointercancel', end, true);
  }
</script>

<svelte:window
  onpointerdown={pressed}
  onkeydown={(e) => {
    if (!stopKeysOnly && (e.key === 'Tab' || moveDir(e))) {
      firstKey = e;
      keysOnly ??= startKeysOnly();
    }
    // Escape lets go of the selected tasks, unless a menu or dialog has it (the batch bar's ⋯;
    // not one still fading out after an item that kept the selection).
    if (
      e.key === 'Escape' &&
      sel.picked.size &&
      !e.defaultPrevented &&
      !document.querySelector(
        '[role=dialog],[role=alertdialog],[role=menu]:not([data-state=closed])',
      )
    )
      sel.picked.clear();
    // Escape throws a new task in place away (unless a menu or dialog has it; not one still
    // fading out: T just after a new list's dialog closed opened the card, its Escape didn't go).
    else if (
      e.key === 'Escape' &&
      addBar.newCard &&
      !e.defaultPrevented &&
      !overlayOpen() &&
      !document.querySelector('[data-state=open][role=listbox]')
    ) {
      addBar.dropNewCard();
    }
    // Escape closes the open task's details: a card in place folds back into its row, and on
    // desktop the side panel or floating card goes (phone sheets close themselves). Unless a
    // menu, popover or dialog has it. Typing in a field doesn't matter: Escape there means close.
    // Not one still fading out: right after a task menu's item, Escape did nothing (LndxeAQZ).
    else if (
      e.key === 'Escape' &&
      sel.selectedId &&
      (shell.floatCard || !shell.phone) &&
      !e.defaultPrevented &&
      !document.querySelector(
        '[role=dialog]:not([data-state=closed]),[role=alertdialog]:not([data-state=closed]),[role=menu]:not([data-state=closed]),[data-state=open][role=listbox],[data-bits-floating-content-wrapper]:not(:has([data-testid=tip],> [data-state=closed]))',
      )
    ) {
      actionLabel('close-escape');
      sel.selectedId = null;
    }
    // …and an open habit's (desktop: the panel; its sheets close themselves).
    else if (
      e.key === 'Escape' &&
      ws.habits.openId &&
      !shell.phone &&
      !e.defaultPrevented &&
      !document.querySelector(
        // (Not a dialog still fading out: the editor just closed.)
        '[role=dialog]:not([data-state=closed]),[role=alertdialog]:not([data-state=closed]),[role=menu]:not([data-state=closed]),[data-state=open][role=listbox],[data-bits-floating-content-wrapper]:not(:has([data-testid=tip],> [data-state=closed]))',
      )
    ) {
      ws.habits.openId = null;
    }
    // Ctrl+K (⌘K on Apple devices) jumps to search from anywhere.
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      actionLabel('search');
      nav.searching = true;
    }
    // "/" too, unless typing or another menu or dialog is open.
    if (
      e.key === '/' &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.defaultPrevented &&
      !(e.target as HTMLElement | null)?.closest(
        'input, textarea, select, [contenteditable=true]',
      ) &&
      !overlayOpen()
    ) {
      e.preventDefault();
      actionLabel('search');
      nav.searching = true;
    }
    // T: a new task, N: a new note (the header's +), unless typing or a menu or dialog is open.
    const t = e.target as HTMLElement | null;
    if (
      (e.key === 't' || e.key === 'n') &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.defaultPrevented &&
      !t?.closest('input, textarea, select, [contenteditable=true]') &&
      !overlayOpen()
    ) {
      tips.learned('add-key');
      if (e.key === 't') addKey.used();
      // (T makes a note too in a notebook and the Notes view: 1Gbh2nbZ.)
      const kind = e.key === 'n' || nav.notesOnly ? ('note' as const) : undefined;
      const how = kind ? { kind } : {};
      // Below the task under the pointer (desktop), else below the open one, in a list, a board
      // or a view of tasks from several lists (in its group, with its date).
      // (In a shopping list the word finds the group, not where the pointer happens to be:
      // MwduwHc4.)
      const sorts = !!nav.list?.shopping && !kind;
      const near = (!shell.phone ? addBar.hoveredTask() : null) ?? addBar.openTask();
      const over = sorts && !near?.pinnedAt ? null : near;
      // A pinned task in a list: below it in Pinned, in Pinned's group (added pinned, as dropped
      // there). As below, the card went into its section, where the task isn't shown: none showed
      // (bMqfyM8p).
      if (over?.pinnedAt && nav.list && !nav.board) {
        e.preventDefault();
        const { place, listId, group } = addBar.dropPlace(over.id, false);
        addBar.openNewCard(place, {
          ...how,
          ...(group ? { group } : {}),
          ...(listId ? { listId } : {}),
        });
        return;
      }
      if (over && nav.list) {
        e.preventDefault();
        addBar.openNewCard({ section: over.section, beside: { id: over.id, before: false } }, how);
        return;
      }
      if (over && !nav.list && addBar.openBelowInView(over.id, kind)) {
        e.preventDefault();
        return;
      }
      // Over a section's heading (desktop): a new one at the top of that section.
      const section =
        nav.list && !sorts && !nav.board && !shell.phone
          ? document.querySelector<HTMLElement>('main [data-testid=section]:hover')?.dataset
              .sectionId
          : undefined;
      // Over Pinned's heading (a list by section): a new one at Pinned's end, added pinned, as its
      // Add a task does (bMqfyM8p).
      if (
        nav.list &&
        !nav.board &&
        !shell.phone &&
        model.bySection &&
        document.querySelector('main [data-testid=pinned-group]:hover')
      ) {
        e.preventDefault();
        const fold = `${nav.list.id}:${model.config.group}:${PINNED}`;
        if (lists.collapsed.current.includes(fold)) lists.toggleCollapsed(fold);
        addBar.openNewCard({ section: null, pinned: true }, how);
        return;
      }
      if (section) {
        e.preventDefault();
        if (lists.collapsed.current.includes(section)) lists.toggleCollapsed(section);
        addBar.openNewCard({ section }, how);
        return;
      }
      // Over a board's column (desktop): a new one at the top of that column. Its whole width
      // down the board: a column is only as tall as its cards, and below a short one the pointer
      // missed it, so the card went to the first column, scrolled out of sight (8JcpedDy).
      const column =
        nav.list && !sorts && nav.board && !shell.phone ? columnAtPointer() : undefined;
      if (column !== undefined) {
        e.preventDefault();
        addBar.openNewCard({ section: column || null }, how);
        return;
      }
      // Elsewhere in a list (desktop): at its top.
      if (nav.list && !nav.board && !shell.phone) {
        e.preventDefault();
        addBar.withKind(kind, addBar.openCardAtTop);
        return;
      }
      // Where the header has its + (its menu's Task and Note do the same).
      if (!shell.phone && document.querySelector('[data-testid=header-add]')) {
        e.preventDefault();
        addBar.addFromHeader(kind);
      }
    }
    // I: a new task for the Inbox (desktop), in a card in the middle of the screen, wherever you
    // are (the Inbox's + in the sidebar does the same).
    if (
      e.key === 'i' &&
      !shell.phone &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.defaultPrevented &&
      !t?.closest('input, textarea, select, [contenteditable=true]') &&
      !overlayOpen()
    ) {
      e.preventDefault();
      actionLabel('new-inbox');
      addBar.openInInbox();
    }
    // H: a new habit (desktop), going into the list shown when it can have habits (the header's
    // + menu's Habit does the same).
    if (
      e.key === 'h' &&
      !shell.phone &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.defaultPrevented &&
      !t?.closest('input, textarea, select, [contenteditable=true]') &&
      !overlayOpen()
    ) {
      e.preventDefault();
      ws.habits.create(nav.list?.id);
    }
    // S: a new section at the end of a list shown by its sections (also a board's), when no task
    // is open (then S dates it today); the header's + menu's Section does the same.
    if (
      e.key === 's' &&
      !sel.selected &&
      !sel.picked.size &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.defaultPrevented &&
      !t?.closest('input, textarea, select, [contenteditable=true]') &&
      !overlayOpen() &&
      lists.addsSection
    ) {
      e.preventDefault();
      void lists.addSection();
    }
    // F: filters the tasks shown (a field in the header), unless typing or a menu or dialog is open.
    if (
      e.key === 'f' &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.defaultPrevented &&
      !t?.closest('input, textarea, select, [contenteditable=true]') &&
      !overlayOpen() &&
      filter.available
    ) {
      e.preventDefault();
      filter.open();
    }
    // L / B: the list (or smart view) shown as a list or as a board (its view options' Layout
    // does the same), unless typing or a menu or dialog is open. (The calendar takes L for its
    // layers first.)
    if (
      (e.key === 'l' || e.key === 'b') &&
      nav.layout &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.defaultPrevented &&
      !t?.closest('input, textarea, select, [contenteditable=true]') &&
      !overlayOpen()
    ) {
      e.preventDefault();
      const layout = e.key === 'b' ? 'board' : 'list';
      // (A notebook's preset gives way: 1Gbh2nbZ.)
      if (nav.preset) nav.choosePreset(layout);
      else nav.chooseLayout(layout);
    }
    // ?: the overview of these shortcuts, unless typing or a menu or dialog is open.
    if (
      e.key === '?' &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.defaultPrevented &&
      !t?.closest('input, textarea, select, [contenteditable=true]') &&
      !overlayOpen()
    ) {
      e.preventDefault();
      ui.shortcuts = true;
    }
    // The open task: C completes it, T / Shift+T set its date to today / tomorrow, 0-3 its
    // priority (the palette's commands, workspace/commands.svelte.ts), and M finds a list to
    // move it to in the palette. Unless typing or a menu or dialog is open.
    if (
      sel.selected &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.defaultPrevented &&
      !t?.closest('input, textarea, select, [contenteditable=true]') &&
      !overlayOpen()
    ) {
      const cmds = taskCommands(ws);
      if (cmds.length && e.key === 'm') {
        e.preventDefault();
        nav.searchText = '>move to ';
        nav.searching = true;
      } else {
        const cmd = cmds.find((c) => c.key === e.key);
        // The menu's other keys (lib/task-keys.ts, xwLID0Cr): the open task's details run them,
        // as its ⋯ menu would.
        const id = cmd ? null : taskKeyOf(e);
        if (cmd) {
          e.preventDefault();
          actionLabel(
            cmd.id === 'complete'
              ? 'complete-key'
              : cmd.id.startsWith('priority')
                ? 'priority-key'
                : cmd.id.startsWith('move-')
                  ? 'move-key'
                  : 'task-key',
          );
          cmd.run();
        } else if (
          id &&
          sel.selectedId &&
          !sel.picked.size &&
          id !== 'move' &&
          id !== 'assignee' &&
          !t?.closest('[role=listbox], [role=dialog], [role=alertdialog]')
        ) {
          e.preventDefault();
          const task = sel.selected!;
          // The link now, while the key still counts as the user's: a copy later may be refused.
          if (id === 'link') void copyLink(shareUrl(ws.data.view.links, task.listId, task.id));
          else sel.startPart = { id: sel.selectedId, part: id, at: performance.now() };
        }
      }
    }
    // Ctrl+, (⌘, on Apple devices) opens Settings, as in most desktop apps.
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key === ',') {
      e.preventDefault();
      ui.settings = true;
    }
    // Ctrl+Z (⌘Z): the last change that still shows its Undo (newest first). Not while typing:
    // a field undoes its own text.
    if (
      (e.metaKey || e.ctrlKey) &&
      !e.altKey &&
      !e.shiftKey &&
      e.key.toLowerCase() === 'z' &&
      !e.defaultPrevented &&
      !(e.target as HTMLElement | null)?.closest(
        'input, textarea, select, [contenteditable=true]',
      ) &&
      !overlayOpen() &&
      feedback.undoLatest()
    ) {
      e.preventDefault();
    }
  }}
/>
