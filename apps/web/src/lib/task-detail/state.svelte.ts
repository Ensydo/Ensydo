import { foldTitle } from '#lib/fold-title.svelte.js';
import { localDate } from '#lib/dates.js';
import { flushSync, tick, untrack } from 'svelte';
import { holdUnsaved } from '#lib/unsaved.js';
import { afterFirstFrame } from '#lib/calm.js';
import { guide } from '#lib/guide.svelte.js';
import { tips } from '#lib/tips.svelte.js';
import { advance, follows, setFollow, type HistoryEvent } from '@ensydo/core';
import { unreadComments } from '#lib/tasks.js';
import { app } from '#lib/app.svelte.js';
import type TaskComments from '#lib/components/app/TaskComments.svelte';
import type TaskAttachments from '#lib/components/app/TaskAttachments.svelte';
import { pickAttachments } from '#lib/attach-source.svelte.js';
import { newDrawingFile } from '#lib/drawing/drawings.js';
import { priority } from '#lib/priority.js';
import { openTitle } from '#lib/task-title.js';
import { cardBar } from '#lib/card-bar.svelte.js';
import { detailActions } from '#lib/detail-actions.js';
import type { Editor } from '@tiptap/core';
import { historyIndex } from '#lib/history.js';
import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
import type { DetailProps } from './props.js';

/**
 * A task's details (TaskDetail) apart from the typed text (edit-buffer), the title's field (title)
 * and checklist mode (checklist): what it shows, which menus and sheets are open, the files and
 * comments, the history. Made first: its effects ran first in the component.
 */
export function detailState(p: DetailProps) {
  const ws = getWorkspace();
  /** The task whose title has the focus here: its row holds its place in a sorted view till left */
  let typingIn: string | null = null;
  function leftTitle() {
    if (ws && typingIn && ws.sel.titleTyping === typingIn) ws.sel.titleTyping = null;
    typingIn = null;
  }
  $effect(() => leftTitle);
  /** A repeating, open task that has a next occurrence to skip to */
  const canSkip = $derived(
    !!p.onskip &&
      !p.task.completedAt &&
      !!p.task.start &&
      !!p.task.repeat &&
      !!advance(p.task.start.date, p.task.repeat, ws?.nav.today ?? localDate()),
  );

  /** Files picked, dropped or pasted: attached, or for a draft kept until it's added. */
  function attach(picked: File[]) {
    if (!picked.length) return;
    if (p.draft) p.onfiles?.(picked);
    else void attachments?.add(picked);
  }
  let draftInput = $state<HTMLInputElement | null>(null);
  /**
   * Where the focus goes back once the picker is done: the title, if it was being written in
   * (detailTitle sets it). The paperclip's button or menu took it meanwhile (031Mddhb).
   */
  let titleBack: (() => (() => void) | null) | null = null;
  /** `withDrawing`: as TaskAttachments' `pick` */
  function pickFiles(withDrawing = true) {
    const back = titleBack?.() ?? undefined;
    if (p.draft) pickAttachments(draftInput, attach, back, withDrawing ? draw : undefined);
    else attachments?.pick(back, withDrawing);
  }

  /**
   * A new drawing (XHNK3oSe): a desktop's paperclip menu; phones choose it in the paperclip's
   * sheet. A new task keeps it with its other files until it's added (wVmBOEc3).
   */
  function draw() {
    if (!p.draft) {
      attachments?.draw();
      return;
    }
    void newDrawingFile(p.files.map((f) => f.name)).then((file) => {
      if (file) attach([file]);
    });
  }

  /** Phones (the sheet and the new-task sheet): bigger targets, the sheets instead of menus */
  /** The title when it isn't the row's (`rowTitle`): the open title's size (openTitle) */
  const bigTitle = $derived(openTitle(p.touch));
  let newSubtask = $state('');
  /** The field for a new subtask: rarely used, so only shown when asked for in ⋯. */
  let addingSubtask = $state(false);
  let subtaskInput = $state<HTMLInputElement | null>(null);
  async function startSubtask() {
    addingSubtask = true;
    await tick();
    subtaskInput?.focus();
    // The first subtask: what it is, and when a checklist fits better (Qa09AQO3).
    explain('subtask', subtaskInput);
  }
  /**
   * The first checklist or subtask (Qa09AQO3): a tip on what it is, at its field, after the tap's
   * frame. Not while the guide shows something (one bubble at a time), and not for someone who has
   * used them before (looked at once: then it counts as seen).
   */
  function explain(kind: 'checklist' | 'subtask', field: HTMLElement | null) {
    if (guide.active || guide.offer) return;
    const shown = p.task.id;
    const id = `explain-${kind}` as const;
    if (!tips.on || tips.seen(id)) return;
    void afterFirstFrame(async () => {
      const { EXPLAIN_TEXT } = await import('#lib/explain-tips.js');
      tips.explain(id, field, EXPLAIN_TEXT[id], () => {
        if (kind === 'subtask') {
          for (const kids of ws.data.subtasks.values()) if (kids.length) return true;
          return false;
        }
        for (const t of ws.data.view.tasks.values())
          if (t.checklistMode && t.id !== shown) return true;
        return false;
      });
    });
  }
  const taskId = $derived(p.task.id);
  /** A note: no checkbox, date, assignee, checklist or subtasks (a priority it has) */
  const note = $derived(p.task.kind === 'note');
  /** A checklist's ring by the title (TjCIRQjx), from the first ticked item: at 0 % it looked like a
   * stray radio button (the row's 0/3 says as much) */
  const ringed = $derived(p.task.checklistMode && !note && p.task.checklist.some((i) => i.done));
  /**
   * Adds the subtask typed in the field, if any, to the task shown (or `parentId`: the one shown
   * before a switch), and empties the field. Enter adds it; so does leaving the field, switching to
   * another task, closing the details or the page being hidden, as the title and description are
   * kept (V9nQEOhm, from Qa09AQO3: typed and closed without Enter, it was lost).
   */
  function addTypedSubtask(parentId = p.task.id, add = p.onaddsubtask) {
    const text = newSubtask.trim();
    newSubtask = '';
    if (text) add?.(text, parentId);
  }
  // Another task, the details closing or the page hidden: what was typed goes to the task it was
  // typed for, and the field closes.
  $effect(() => {
    void taskId;
    const [id, add] = untrack(() => [p.task.id, p.onaddsubtask] as const);
    const keep = () => {
      addTypedSubtask(id, add);
      addingSubtask = false;
    };
    // Hidden: the field also lets go of the focus (with subtasks it stays on screen), so typing on
    // after coming back doesn't start a second subtask from the rest of the words.
    const unhold = holdUnsaved(() => {
      keep();
      subtaskInput?.blur();
    });
    return () => {
      unhold();
      keep();
    };
  });
  const taskList = $derived(p.lists.find((l) => l.id === p.task.listId));
  const taskSections = $derived(taskList?.sections ?? []);
  /** None for a pinned task: it's in Pinned, whichever section it was in (FPCGJqIc). */
  const taskSection = $derived(
    p.task.pinnedAt ? null : (taskSections.find((s) => s.id === p.task.section) ?? null),
  );
  /**
   * Phones, in place: where it is ("List › Section" above the title) only when that's not where
   * the card is on screen: another view (Today, a search), or a new task going to another list or
   * section (TcqLlDZh; added always in qqQIPupP, the user didn't want it there).
   */
  const placeLine = $derived(
    ws.nav.list?.id !== p.task.listId ||
      (p.placeSection !== undefined && p.placeSection !== (p.task.section ?? null)),
  );
  /** Members of its list, if the list is shared: then the task can be assigned to one. */
  const members = $derived(app.membersOf(p.task.listId));
  /** Others' activity on it is told (lib/activity.ts): it concerns this user, or they chose to */
  const following = $derived(
    !!app.me && follows(ws.data.view, ws.data.view.tasks.get(p.task.id) ?? p.task, app.me.id),
  );
  let activityOpen = $state(false);
  let tagsOpen = $state(false);
  const toggleFollow = () => {
    // Now: the details (and `p.task`) may be gone when the edit's turn comes (n9VRKRnK).
    const [id, follow] = [p.task.id, !following];
    void ws.data.edit(() => setFollow(ws.data.engine(), id, follow));
  };
  const assigneeMember = $derived(members.find((u) => u.id === p.task.assignee) ?? null);
  const currentPriority = $derived(priority(p.task.priority));
  /** The sheet open over the details on phones */
  /** The footer's date menu is open: it stays there while a date is picked, then the chip takes over. */
  let footerDueOpen = $state(false);
  let chipDueOpen = $state(false);
  let footerDeadlineOpen = $state(false);
  /** Something for the When chip: a start, Someday or a deadline */
  const hasWhen = $derived(!!p.task.start || !!p.task.someday || !!p.task.deadline);
  /** The actions also shown as icons in the bottom row (Settings → Appearance) */
  const quick = $derived(detailActions(app.synced.detailActions.current));
  /** Opens the bottom row's date or deadline menu, also when it isn't in the row */
  function openFooterDate(kind: 'due' | 'deadline') {
    if (kind === 'due') footerDueOpen = true;
    else footerDeadlineOpen = true;
  }
  let phoneSheet = $state<'priority' | 'assignee' | 'place' | 'tags' | 'more' | null>(null);
  /** A picker opened from the ⋯ sheet, over it: the ⋯ sheet stays (Xt2CW60h) */
  let phoneOver = $state<'priority' | 'assignee' | 'place' | 'tags' | null>(null);
  /**
   * Phones, open in place: the card holds all its buttons, as a desktop's does, and the bottom
   * bar steps aside meanwhile (lib/card-bar, MobileNav). A new task's card too (iDcuiHdM).
   */
  const inPlace = $derived(p.touch && p.inline);
  $effect(() => {
    // The warm-up copy of the very task tapped open would put the bar away for a card not there
    // (LXVaCDu3).
    if (!inPlace || p.warm || !p.lends) return;
    const bar = { id: p.task.id, draft: p.draft };
    cardBar.current = bar;
    return () => {
      if (cardBar.current === bar) cardBar.current = null;
    };
  });
  /**
   * Save at the end of the bottom row: a card in place on a desktop, the phone's sheet (W53piEAC);
   * a phone's card in place (a new one's too) has a round ✓ there (iDcuiHdM). Changes are saved as
   * they're made anyway; it closes, as Escape (or Back) would. A desktop's new task has it wherever
   * it is, the same as an open one's card (it adds it there; dP0QxUCv).
   */
  const saveButton = $derived(
    inPlace ||
      (p.touch ? !p.draft && !p.inline && !!p.ondone : p.inline || (p.draft && !!p.onsubmit)),
  );
  /**
   * A new task in the phone's sheet (QuickAddSheet): a round send button at the end of the bottom
   * row adds it, as Enter does. Closing the sheet keeps it as a draft instead (GVsdnlWm).
   */
  const sendButton = $derived(p.touch && p.draft && !p.inline);
  let moreOpen = $state(false);
  /** The phone's ⋯ sheet's More is open: the rarely used groups show too. */
  let moreExpanded = $state(false);
  /** Opens or closes More; on phones the sheet stays scrolled to its bottom, under the thumb. */
  async function expandMore(open: boolean) {
    moreExpanded = open;
    await tick();
    const scroller = document.querySelector<HTMLElement>(
      '[data-testid=more-sheet] [data-sheet-scroll]',
    );
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }
  /** Something shows its history (or its count): worked out only then, all events are costly */
  const historyShown = $derived(
    activityOpen || moreOpen || phoneSheet === 'more' || quick.has('activity'),
  );
  /** The last history worked out, kept while the Activity dialog closes */
  let lastEvents: { id: string; events: HistoryEvent[] } | null = null;
  /** Its history, minus the comments it shows itself: ⋯ → Activity */
  const events = $derived.by(() => {
    if (!app.me || p.draft) return [];
    if (!historyShown) return lastEvents?.id === p.task.id ? lastEvents.events : [];
    const id = p.task.id;
    const events = historyIndex(
      ws.data,
      app.me.id,
      Object.keys(app.members).filter((m) => app.members[m]?.length),
    )
      .of(id)
      .filter((e) => e.kind !== 'comment');
    lastEvents = { id, events };
    return events;
  });
  let comments = $state<ReturnType<typeof TaskComments> | null>(null);
  /** It had unread comments when opened (they're marked read right away), or got new ones since. */
  let hadUnread = $state(false);
  let unreadFor = '';
  $effect(() => {
    const n = app.guest ? 0 : unreadComments(p.task, app.me?.id).length;
    if (p.task.id !== unreadFor) {
      unreadFor = p.task.id;
      hadUnread = n > 0;
    } else if (n) hadUnread = true;
  });
  /** The comment chip (TaskComments.reveal); on phones the sheet goes full screen first, so there's room to scroll. */
  async function jumpToComments(from: HTMLElement) {
    from.dispatchEvent(new CustomEvent('sheetexpand', { bubbles: true }));
    await tick();
    await comments?.reveal();
  }

  /** The description's editor, to put the cursor in it */
  let descriptionEditor = $state.raw<Editor | null>(null);
  /** The description is wanted now (Tab, a click below it): built if it was waiting (`late`) */
  let describeNow = $state(false);
  function description() {
    if (!descriptionEditor && !describeNow) {
      describeNow = true;
      flushSync();
    }
    return descriptionEditor;
  }
  /** The sheet's content box (see its scroller) */
  let sheetContent = $state<HTMLElement | null>(null);

  /** A click in the room below the description: the cursor goes to its end. */
  function writeOn(e: MouseEvent) {
    const ed = !p.task.checklistMode && description();
    if (!ed) return;
    e.preventDefault();
    ed.commands.focus('end');
    ed.view.focus(); // now: Tiptap focuses a frame later
  }
  let attachments = $state<ReturnType<typeof TaskAttachments> | null>(null);
  /**
   * Files are being dragged over the details: onto the task, or into the comment being written
   * (DALDjTS1)
   */
  let dropping = $state<'task' | 'comment' | null>(null);
  /** In place: a title taller than the card has room for scrolls on its own */
  let titleScrolls = $state(false);
  /** Phones, open in place: its title scrolled out of the card, a line of it at the top (qqQIPupP) */
  const folded = foldTitle();
  let root = $state<HTMLElement | null>(null);
  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
  /** From the ⋯ sheet to another: one after the other, so Back stays in step. */
  function fromMore(next: 'priority' | 'assignee' | 'place') {
    phoneOver = next;
  }
  return {
    ws,
    get typingIn() {
      return typingIn;
    },
    set typingIn(v) {
      typingIn = v;
    },
    leftTitle,
    get canSkip() {
      return canSkip;
    },
    attach,
    set titleBack(v: (() => (() => void) | null) | null) {
      titleBack = v;
    },
    get draftInput() {
      return draftInput;
    },
    set draftInput(v) {
      draftInput = v;
    },
    pickFiles,
    draw,
    get bigTitle() {
      return bigTitle;
    },
    get newSubtask() {
      return newSubtask;
    },
    set newSubtask(v) {
      newSubtask = v;
    },
    get addingSubtask() {
      return addingSubtask;
    },
    set addingSubtask(v) {
      addingSubtask = v;
    },
    get subtaskInput() {
      return subtaskInput;
    },
    set subtaskInput(v) {
      subtaskInput = v;
    },
    startSubtask,
    explain,
    addTypedSubtask,
    get taskId() {
      return taskId;
    },
    get note() {
      return note;
    },
    get ringed() {
      return ringed;
    },
    get taskList() {
      return taskList;
    },
    get taskSection() {
      return taskSection;
    },
    get placeLine() {
      return placeLine;
    },
    get members() {
      return members;
    },
    get following() {
      return following;
    },
    get activityOpen() {
      return activityOpen;
    },
    set activityOpen(v) {
      activityOpen = v;
    },
    get tagsOpen() {
      return tagsOpen;
    },
    set tagsOpen(v) {
      tagsOpen = v;
    },
    toggleFollow,
    get assigneeMember() {
      return assigneeMember;
    },
    get currentPriority() {
      return currentPriority;
    },
    get footerDueOpen() {
      return footerDueOpen;
    },
    set footerDueOpen(v) {
      footerDueOpen = v;
    },
    get chipDueOpen() {
      return chipDueOpen;
    },
    set chipDueOpen(v) {
      chipDueOpen = v;
    },
    get footerDeadlineOpen() {
      return footerDeadlineOpen;
    },
    set footerDeadlineOpen(v) {
      footerDeadlineOpen = v;
    },
    get hasWhen() {
      return hasWhen;
    },
    get quick() {
      return quick;
    },
    openFooterDate,
    get phoneSheet() {
      return phoneSheet;
    },
    set phoneSheet(v) {
      phoneSheet = v;
      if (!v) phoneOver = null;
    },
    get phoneOver() {
      return phoneOver;
    },
    set phoneOver(v) {
      phoneOver = v;
    },
    /** Whether this picker is open, by itself or over the ⋯ sheet */
    picker(id: 'priority' | 'assignee' | 'place' | 'tags') {
      return phoneSheet === id || phoneOver === id;
    },
    /** Opens or closes this picker; closed over ⋯, ⋯ stays */
    setPicker(id: 'priority' | 'assignee' | 'place' | 'tags', open: boolean) {
      if (open) phoneSheet = id;
      else if (phoneOver === id) phoneOver = null;
      else if (phoneSheet === id) phoneSheet = null;
    },
    get inPlace() {
      return inPlace;
    },
    get saveButton() {
      return saveButton;
    },
    get sendButton() {
      return sendButton;
    },
    get moreOpen() {
      return moreOpen;
    },
    set moreOpen(v) {
      moreOpen = v;
    },
    get moreExpanded() {
      return moreExpanded;
    },
    set moreExpanded(v) {
      moreExpanded = v;
    },
    expandMore,
    get events() {
      return events;
    },
    get comments() {
      return comments;
    },
    set comments(v) {
      comments = v;
    },
    get hadUnread() {
      return hadUnread;
    },
    set hadUnread(v) {
      hadUnread = v;
    },
    jumpToComments,
    get descriptionEditor() {
      return descriptionEditor;
    },
    set descriptionEditor(v) {
      descriptionEditor = v;
    },
    get describeNow() {
      return describeNow;
    },
    set describeNow(v) {
      describeNow = v;
    },
    description,
    get sheetContent() {
      return sheetContent;
    },
    set sheetContent(v) {
      sheetContent = v;
    },
    writeOn,
    get attachments() {
      return attachments;
    },
    set attachments(v) {
      attachments = v;
    },
    get dropping() {
      return dropping;
    },
    set dropping(v) {
      dropping = v;
    },
    get titleScrolls() {
      return titleScrolls;
    },
    set titleScrolls(v) {
      titleScrolls = v;
    },
    folded,
    get root() {
      return root;
    },
    set root(v) {
      root = v;
    },
    hasFiles,
    fromMore,
  };
}

export type DetailState = ReturnType<typeof detailState>;
