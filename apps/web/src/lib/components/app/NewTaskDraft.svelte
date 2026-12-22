<script lang="ts">
  import type { QuickDraft } from '#lib/new-task.js';
  import { actionLabel } from '#lib/telemetry-span.js';
  import type { ChecklistValues, Due, RepeatRule } from '@ensydo/kernel';
  import { dateSpans, parseMarks, parseQuickAdd, wordsToKeep } from '#lib/quickadd.js';
  import { parseNoteMarks } from '@ensydo/kernel';
  import { NOTE_PREFIX } from '#lib/workspace/views.js';
  import { getWorkspace, type Workspace } from '#lib/workspace/workspace.svelte.js';
  import { tips } from '#lib/tips.svelte.js';
  import type { List, Task } from '#lib/tasks.js';
  import TaskDetail from './TaskDetail.svelte';
  import type { NewTask, Place } from '#lib/new-task.js';
  import {
    hasContent,
    keptDrafts,
    type DraftContents,
    type DraftHandoff,
    type KeptDraft,
  } from '#lib/kept-draft.svelte.js';
  import { onDestroy, onMount, untrack } from 'svelte';
  import { feedback } from '#lib/feedback.svelte.js';
  import { m } from '#lib/i18n.js';
  import { reportError } from '#lib/report.js';
  import { addStep, reportAddLoss } from '#lib/add-trail.js';
  import { holdUnsaved, saveUnsaved } from '#lib/unsaved.js';

  /**
   * A task that doesn't exist yet, written in TaskDetail's draft layout: in the phone's new-task
   * sheet, and on desktop as a card in place in the list (a section's +, T over a task). Dates,
   * #tags and !priority typed in the title are read as they're typed, unless picked with the
   * buttons; marked words that are clicked stay text. Given up before it's added (Escape, the
   * phone's sheet closed, a card closed without a title), what's written is kept on the device, and the next new task starts with it (#lib/kept-draft); its trash button
   * throws it away for good. While it's written, it's saved there as it changes, so a reload for
   * an update or the app being killed doesn't lose it either.
   */
  let {
    lists,
    tags,
    listId,
    place = null,
    kind: startKind = 'task',
    defaultDue,
    defaultDuration = null,
    onadd,
    onadded,
    ondone,
    onsubmit,
    oncancel,
    inline = false,
    rowTitle = false,
    touch = false,
    from = null,
    closing = false,
    onexpand,
    expanded,
    oninline,
    closeButton = false,
    needsTitle = false,
    onclose,
    warm = false,
  }: {
    /** All lists, the Inbox included */
    lists: List[];
    /** Every tag in use, for suggestions */
    tags: string[];
    /** Where the task goes unless another list is picked */
    listId: string;
    /** Where in that list; null: the top of its first section */
    place?: Place | null;
    /** A note (N): no date or reminders (a priority it may have), and it opens once added */
    kind?: 'task' | 'note';
    /** The date a task without one gets (Today and Tomorrow) */
    defaultDue: Due | null;
    /** Its length in minutes to start with (the calendar: dragged over) */
    defaultDuration?: number | null;
    /**
     * Adds it. What it returns may be the save (a promise of the new task's id): if that fails or
     * gives no id, what was written is kept for the next new task, with a warning. Nothing
     * written may get lost (lJpkbOZ4).
     */
    onadd: (task: NewTask) => unknown;
    /** It was added (Enter, send, or a card closed with a title) */
    onadded?: () => void;
    /** Phones: the sheet's layout; Enter in the title or its send button adds it. */
    ondone?: () => void;
    /** Desktop: Enter in the title adds it (`again`: Shift+Enter, the next card follows). */
    onsubmit?: (again?: boolean) => void;
    /** Its trash button: thrown away */
    oncancel: () => void;
    /** Desktop: a card in place in the list */
    inline?: boolean;
    /** Its title as a row's (TaskDetail): in place, where it turns into the new row */
    rowTitle?: boolean;
    /** Phones: touch sizes, and sheets instead of menus (TaskDetail) */
    touch?: boolean;
    /** Carries on with what another one handed over (`handOff`): moved into or out of the side panel */
    from?: DraftHandoff | null;
    /**
     * Its card is going (folding away) while it's still on the page: done with now, as if it were
     * gone (FloatNewCards).
     */
    closing?: boolean;
    /** Its enlarge button, as an open task's (TaskDetail): into the side panel, or its card full screen (phones) */
    onexpand?: () => void;
    /** Its card is full screen (FloatTaskCard): the enlarge button shrinks it then */
    expanded?: boolean;
    /** In the side panel: back in place */
    oninline?: () => void;
    /** In the side panel: its close button (adds what's written, as a click beside the card) */
    onclose?: () => void;
    closeButton?: boolean;
    needsTitle?: boolean;
    /**
     * Built ahead, unseen, and taken away again (WarmCard): nothing is read, kept, saved or
     * reported, so the first new task's card opens as quickly as the next ones.
     */
    warm?: boolean;
  } = $props();
  const unseen = untrack(() => warm);

  let count = 0;
  /** A task or a note: as it opened, or turned into the other with ⋯ (jlbkm46q) */
  let kind = $state<'task' | 'note'>(untrack(() => startKind));
  /** A save not done after this long is taken for stuck (what was written is kept meanwhile) */
  const SAVE_STUCK_MS = 10_000;
  const firstSection = (id: string) => lists.find((l) => l.id === id)?.sections[0]?.id ?? null;
  /**
   * The lists a task can go into, which "~name" names: never an area (it holds lists, no tasks),
   * so with an area and a list of one name, "~name" is the list; nor one made for a routine.
   */
  const targets = $derived(lists.filter((l) => l.kind !== 'area' && !l.forRoutine));
  let draft = $state<Task>(blank());
  /** Files to attach once it's added (dragged onto the app: those, kRyyv2ka) */
  let files = $state<File[]>(untrack(() => [...(place?.files ?? [])]));
  /** The date's from the date button instead of the title. */
  let picked = $state(false);
  /** Words of the title clicked to stay text (nothing is read from them) */
  let ignored = $state<string[]>([]);
  /** The title a link wrote: text as it is, tags too, until it's changed */
  let literal = $state<string | null>(null);
  /** Picked with the flag; else from "!high" in the title */
  let pickedPriority = $state<number | null>(null);
  /** The checklist's lines, deleted ones included (as the checklist editor changes them) */
  let lines = $state<Record<string, ChecklistValues>>({});
  /** Added already: closing the sheet adds what's written, but only once. The bar turns back then. */
  let added = $state(false);
  /** Done with: added, kept for the next one, or thrown away */
  let ended = false;
  /** Starts with the task given up last time (a chip offers to start empty) */
  let restored = $state(false);
  /**
   * The restored one as it came back, while it's untouched: its chip shows only until it's
   * changed (RQ4ZD01J), and doesn't come back when the change is undone.
   */
  let restoredAs = $state<string | null>(null);
  /** Doesn't take the kept one: it started from something else, or started empty on purpose */
  let ownStart = false;
  /**
   * What a link to the app wrote here (`QuickDraft.fromLink`), while the user hasn't changed it:
   * only Add saves that, and leaving it leaves nothing behind.
   */
  let linkAs: string | null = null;
  const fromLinkOnly = () => linkAs !== null && written() === linkAs;
  /** Its date, priority, tags or list were set by hand, not with marks in the title (tips.svelte.ts) */
  let byHand = false;
  // Moved here from another card (the side panel and back): it carries on as it was.
  untrack(() => from && takeOver(from));

  function blank(): Task {
    const target = targets.find((l) => l.id === listId) ?? targets.find((l) => l.inbox);
    const id = target?.id ?? listId;
    return {
      // New each time, so the details start over.
      id: `draft-${++count}`,
      kind: untrack(() => kind),
      listId: id,
      title: '',
      body: '',
      completedAt: null,
      cancelled: false,
      deletedAt: null,
      order: '',
      start: null,
      reminders: [],
      deadline: null,
      deadlineReminders: [],
      someday: false,
      duration: untrack(() => defaultDuration),
      evening: false,
      repeat: null,
      priority: 0,
      tags: [],
      section: place ? place.section : firstSection(id),
      parent: null,
      touched: '',
      checklistMode: false,
      checklist: [],
      pinnedAt: null,
      assignee: null,
      createdBy: null,
      assignedBy: null,
      completedBy: null,
      comments: [],
      readAt: null,
      attachments: [],
      formerIds: [],
    };
  }

  /**
   * Starts over with an empty task (the phone's sheet opening again), or the one given up last
   * time unless `restore` is false.
   */
  export function reset(restore = true) {
    draft = blank();
    files = [];
    picked = false;
    ignored = [];
    literal = null;
    pickedPriority = null;
    lines = {};
    added = false;
    ended = false;
    restored = false;
    restoredAs = null;
    ownStart = !restore;
    linkAs = null;
    byHand = false;
    clearTimeout(saveTimer);
    saved = false;
    restoreKept();
  }

  /** What's written, as plain values */
  function contents(): DraftContents {
    return $state.snapshot({
      title: draft.title,
      body: draft.body,
      listId: draft.listId,
      start: draft.start,
      reminders: draft.reminders,
      repeat: draft.repeat,
      deadline: draft.deadline,
      deadlineReminders: draft.deadlineReminders,
      someday: draft.someday,
      duration: draft.duration,
      evening: draft.evening,
      tags: draft.tags,
      assignee: draft.assignee,
      checklistMode: draft.checklistMode,
      completedAt: draft.completedAt,
      picked,
      ignored,
      literal,
      pickedPriority,
      lines,
    });
  }

  /**
   * Hands what's written on to the one taking its place (`from`): this one is done with, nothing
   * is kept or added when it goes.
   */
  export function handOff(): DraftHandoff {
    const fromLink = fromLinkOnly();
    // The database has all of it for the one taking over (which saves from then on).
    void save();
    ended = true;
    return {
      contents: contents(),
      files: [...files],
      kind,
      section: draft.section,
      restored,
      untouched: restoredAs !== null,
      fromLink,
    };
  }

  /** Starts with what was handed over (`from`): all of it, as it was. */
  function takeOver(h: DraftHandoff) {
    ownStart = true;
    restored = h.restored;
    kind = h.kind;
    apply(h.contents);
    // Kept (a restored one) also as it was: its listId and assignee come along too.
    draft.listId = h.contents.listId;
    draft.section = h.section;
    draft.assignee = h.contents.assignee;
    files = [...h.files];
    if (h.restored && h.untouched) restoredAs = written();
    if (h.fromLink) linkAs = written();
  }

  /** What was written, back into this one (a kept draft's, or one handed over) */
  function apply(c: DraftContents) {
    Object.assign(draft, {
      // Another one to the details, which then show its title even while the field has focus.
      id: `draft-${++count}`,
      kind,
      title: c.title,
      body: c.body,
      start: c.start,
      reminders: c.reminders,
      repeat: c.repeat,
      deadline: c.deadline,
      deadlineReminders: c.deadlineReminders,
      someday: c.someday,
      duration: c.duration,
      evening: c.evening,
      tags: c.tags,
      // Where it goes is this one's place; an assignee only where it was picked.
      assignee: c.listId === draft.listId ? c.assignee : null,
      checklistMode: c.checklistMode,
      completedAt: c.completedAt,
    });
    picked = c.picked;
    // Kept before words could stay text: none.
    ignored = c.ignored ?? [];
    literal = c.literal ?? null;
    pickedPriority = c.pickedPriority;
    lines = c.lines;
  }

  /** Takes the task given up last time, if there is one and nothing's written here yet. */
  function restoreKept() {
    const k: KeptDraft | null = keptDrafts.value;
    if (!k || ended || ownStart || restored || hasContent(contents(), files)) return;
    apply(k.contents);
    files = [...k.files];
    restored = true;
    restoredAs = written();
  }

  /** What's written, files and kind too, as one value to compare */
  function written() {
    return JSON.stringify([kind, contents(), files.map((f) => [f.name, f.size])]);
  }
  // The first change to the restored one (typing, a field, a file): its chip goes.
  $effect(() => {
    if (restoredAs !== null && written() !== untrack(() => restoredAs)) restoredAs = null;
  });

  /**
   * Given up without being added: what's written is kept for the next new task. Without text
   * or files nothing is kept (and a restored one that was emptied is dropped).
   */
  export function keep(why = 'given up') {
    if (ended || added) return;
    ended = true;
    clearTimeout(saveTimer);
    if (fromLinkOnly()) {
      if (saved) void keptDrafts.release();
      return;
    }
    const c = contents();
    if (hasContent(c, files)) reportAddLoss(`kept, not added (${why})`, addState());
    if (hasContent(c, files) || restored) keptDrafts.keep(c, [...files]);
    else if (saved) void keptDrafts.release();
  }

  /** Thrown away with its trash button: nothing is kept. */
  function drop() {
    if (hasContent(contents(), files)) reportAddLoss('thrown away', addState());
    clearTimeout(saveTimer);
    if (restored) keptDrafts.forget();
    else if (saved) void keptDrafts.release();
    ended = true;
    oncancel();
  }

  /** A pause in writing it before it's saved on the device */
  const SAVE_AFTER_MS = 300;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  /** Saved on the device at least once: the database holds this one until it's done with */
  let saved = false;
  /**
   * Saves what's written on the device as it is now (#lib/kept-draft `save`): a reload for an
   * update or the app being killed in the background mustn't lose it (GtVBqv8a). Nothing until
   * there's something written.
   */
  function save() {
    clearTimeout(saveTimer);
    if (ended || added || (!saved && fromLinkOnly())) return;
    const c = contents();
    if (!saved && !hasContent(c, files)) return;
    saved = true;
    return keptDrafts.save(c, [...files]);
  }
  // Every change, after a pause in typing (as comment drafts are).
  $effect(() => {
    if (unseen) return;
    void JSON.stringify(contents());
    void files;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, SAVE_AFTER_MS);
    return () => clearTimeout(saveTimer);
  });
  // Before the page goes away (hidden, an update's reload): after the title's buffer has handed
  // on what was typed last (its flush, run at the same moment: unsaved.ts).
  onMount(() => (unseen ? undefined : holdUnsaved(() => Promise.resolve().then(save))));

  /**
   * Where adding stands, for the reports of a new task that may be lost (lJpkbOZ4): lengths and
   * flags, never what was written.
   */
  function addState() {
    return {
      title: draft.title.length,
      body: draft.body.length,
      files: files.length,
      lines: Object.keys(lines).length,
      inline,
      touch,
      restored,
      added,
      ended,
      beside: !!place?.beside,
      otherList: goesTo !== listId,
      done: !!draft.completedAt,
      hidden: document.visibilityState === 'hidden',
    };
  }

  /** The restored task's chip: drops it, and this one starts empty. */
  function startEmpty() {
    keptDrafts.forget();
    reset(false);
  }

  onMount(() => {
    if (unseen) return;
    // (Moved here from another card: it has it already, as it was changed since.)
    if (place?.draft && !from) fill(place.draft);
    void keptDrafts.load();
  });
  // Read (or kept by another one) after this one opened.
  $effect(() => {
    if (!unseen && keptDrafts.value) untrack(restoreKept);
  });
  onMount(() => {
    if (!unseen) addStep('new task opened', { inline, touch, beside: !!place?.beside });
  });
  // Closed and gone without being added (Escape, a tap beside the card): kept. Once the update
  // that took it away is done: a teardown reads state as it was before that update, and the
  // title's blur as the card leaves the page hands on what was typed in the same one. Without
  // motion nothing waits for the card's fold: the title read as "" and nothing was kept (LndxeAQZ).
  onDestroy(() => {
    if (!unseen) queueMicrotask(() => keep('closed'));
  });
  // Its card closing without it being added (Escape, a tap beside it): kept now, not once the
  // card has folded away. A new task opened meanwhile starts with it then, and this one no longer
  // takes what's kept (it had, and the kept one came after what the new one wrote: iaKYTfKX). The
  // title's typing, not handed on yet, comes first.
  $effect(() => {
    if (!closing || unseen) return;
    untrack(() => {
      void saveUnsaved();
      keep('closed');
    });
  });

  /** Starts from what was written elsewhere (the Android app's quick add, "Open in the app"; a share). */
  export function fill(d: QuickDraft) {
    ownStart = true;
    // Another one to the details, which then show its title even while the field has focus.
    draft.id = `draft-${++count}`;
    draft.title = d.title;
    if (d.body) draft.body = d.body;
    ignored = [];
    literal = null;
    if (d.start) {
      draft.start = d.start;
      picked = true;
    }
    if (d.listId && targets.some((l) => l.id === d.listId)) {
      draft.listId = d.listId;
      draft.section = firstSection(d.listId);
    }
    if (d.priority) pickedPriority = d.priority;
    if (d.fromLink) {
      // A page's title and link are no quick add.
      literal = d.title;
      ignored = wordsToKeep(d.title, targets);
      linkAs = written();
    }
  }

  /**
   * A note's title keeps its words: no dates, priority or deadline
   * read from it ("note: …" too), only #tags and ~list
   */
  const noteTitle = $derived(kind === 'note' || NOTE_PREFIX.test(draft.title));
  const asText = $derived(literal !== null && draft.title === literal);
  const parsed = $derived(
    picked || noteTitle || asText
      ? null
      : parseQuickAdd(draft.title, undefined, undefined, targets, ignored),
  );
  /** Tags, the priority, "~list" and a "{fri}" deadline are read from the title even with a picked date. */
  const marks = $derived(
    asText
      ? { ...parseMarks(''), rest: draft.title }
      : noteTitle
        ? {
            ...parseNoteMarks(draft.title, targets, ignored),
            priority: 0,
            deadline: null,
            deadlineSpan: null,
          }
        : parseMarks(draft.title, targets, ignored),
  );
  /** The list it goes to: "~name" in the title, else the one picked */
  const goesTo = $derived(marks.rest.trim() && marks.listId ? marks.listId : draft.listId);
  /** Written into a notebook (1Gbh2nbZ) (picked, or "~name"), it's a note */
  const ws = getWorkspace() as Workspace | undefined;
  $effect(() => {
    if (kind !== 'note' && ws?.nav.isNotebook(goesTo)) kind = draft.kind = 'note';
  });
  /** Its section: the one picked, or the first of a list named with "~" */
  const goesToSection = $derived(goesTo === draft.listId ? draft.section : firstSection(goesTo));
  /** The draft as it would be added */
  const shown = $derived<Task>({
    ...draft,
    kind,
    listId: goesTo,
    section: goesToSection,
    start: kind === 'note' ? null : picked ? draft.start : (parsed?.when ?? defaultDue),
    repeat: picked ? draft.repeat : (parsed?.repeat ?? null),
    evening: picked ? draft.evening : (parsed?.evening ?? false),
    // One picked wins over "{fri}" in the title.
    deadline: draft.deadline ?? (marks.rest.trim() ? marks.deadline : null),
    priority: pickedPriority ?? marks.priority,
    tags: marks.rest.trim() ? [...new Set([...draft.tags, ...marks.tags])] : draft.tags,
    checklist: Object.entries(lines)
      .filter(([, l]) => !l.deletedAt)
      .map(([id, l]) => ({ id, text: l.text, done: l.done, order: l.order }))
      .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0)),
  });

  function changeLines(changes: Record<string, Partial<ChecklistValues>>) {
    for (const [id, c] of Object.entries(changes))
      lines[id] = { text: '', done: null, deletedAt: null, order: '', ...lines[id], ...c };
  }

  function change(c: {
    title?: string;
    body?: string;
    start?: Due | null;
    reminders?: number[];
    repeat?: RepeatRule | null;
    deadline?: Due | null;
    deadlineReminders?: number[];
    someday?: boolean;
    duration?: number | null;
    evening?: boolean;
    priority?: number;
    tags?: string[];
    section?: string | null;
    assignee?: string | null;
    checklistMode?: boolean;
    kind?: 'task' | 'note';
  }) {
    if (
      c.start !== undefined ||
      c.deadline !== undefined ||
      c.priority !== undefined ||
      c.tags !== undefined
    )
      byHand = true;
    if (c.checklistMode !== undefined) draft.checklistMode = c.checklistMode;
    if (c.kind) kind = draft.kind = c.kind;
    if (c.deadline !== undefined) draft.deadline = c.deadline;
    if (c.deadlineReminders) draft.deadlineReminders = c.deadlineReminders;
    if (c.someday !== undefined) draft.someday = c.someday;
    if (c.duration !== undefined) draft.duration = c.duration;
    if (c.evening !== undefined) draft.evening = c.evening;
    if (c.title !== undefined) draft.title = c.title;
    if (c.body !== undefined) draft.body = c.body;
    if (c.start !== undefined || c.reminders || c.repeat !== undefined) {
      const { start, repeat } = shown;
      draft.start = c.start !== undefined ? c.start : start;
      draft.repeat = c.repeat !== undefined ? c.repeat : repeat;
      // Another day is not this evening any more.
      draft.evening = c.evening ?? (shown.evening && draft.start?.date === start?.date);
      if (c.reminders) draft.reminders = c.reminders;
      picked = true;
    }
    if (c.priority !== undefined) pickedPriority = c.priority;
    // Without the ones from the title, which come back from there.
    if (c.tags) draft.tags = c.tags.filter((t) => !marks.tags.includes(t));
    if (c.section !== undefined) draft.section = c.section;
    if (c.assignee !== undefined) draft.assignee = c.assignee;
  }

  /**
   * The save failed (or gave no task): what was written is kept for the next new task, wherever
   * it's started (it may be gone from the screen by now), and a banner says so.
   */
  function notSaved(title: string, written: DraftContents, writtenFiles: File[]) {
    const kept = keptDrafts.keep(written, writtenFiles);
    feedback.warn({
      key: 'task-not-saved',
      message: m.task_not_saved({ title }),
      detail: m.task_not_saved_detail(),
    });
    return kept;
  }

  /**
   * Something written in it besides a title: a description, checklist lines, files. Without a
   * title it's added as "Unnamed task" (qTu0DKlU); dates, tags and the like picked alone aren't.
   */
  const filled = $derived(
    !!draft.body.trim() ||
      files.length > 0 ||
      (!!draft.checklistMode && Object.values(lines).some((l) => !l.deletedAt && l.text.trim())),
  );

  /**
   * Adds what's written, once; without a title, as "Unnamed task" (in the user's language, a title
   * like any other) if anything else is written, else nothing. Then `onadded`. Whether it was added.
   * `leaving`: its card is only closing (a click beside it, another card), which doesn't add what
   * a link wrote.
   */
  export function submit(leaving = false): boolean {
    if (added) return true;
    if (ended || (leaving && fromLinkOnly())) return false;
    // #tags, !priority, ~list, {deadline} and the date words come out (QuickAdd.text).
    const title =
      (parsed?.text || marks.rest.trim() || draft.title).replace(/\s+/g, ' ').trim() ||
      (filled ? (kind === 'note' ? m.unnamed_note() : m.unnamed_task()) : '');
    if (!title) return false;
    actionLabel('add-enter');
    // As written, in case the save fails.
    const written = contents();
    const writtenFiles = [...files];
    // Plain values: state proxies can't be stored.
    const saving = onadd({
      ...$state.snapshot({
        title,
        listId: goesTo,
        start: shown.start,
        reminders: draft.reminders,
        repeat: shown.repeat,
        deadline: shown.deadline,
        deadlineReminders: draft.deadlineReminders,
        ...(draft.someday && !shown.start ? { someday: true } : {}),
        ...(draft.duration ? { duration: draft.duration } : {}),
        ...(shown.evening && shown.start ? { evening: true } : {}),
        tags: shown.tags,
        priority: shown.priority,
        body: draft.body,
        section: goesToSection,
        assignee: draft.assignee,
        ...(draft.completedAt ? { completedAt: draft.completedAt } : {}),
        ...(kind === 'note' ? { kind: 'note' as const } : {}),
        ...(place?.beside ? { beside: place.beside } : {}),
        // Written in the list's Pinned: pinned, at its end (unless it went to another list); in a
        // view's Pinned, which shows every list's, whatever list it goes to (xjJHQeZp).
        ...(place?.pinned && (place.pinned === 'view' || goesTo === listId)
          ? { pinnedAt: new Date().toISOString() }
          : {}),
        ...(draft.checklistMode
          ? {
              checklistMode: true,
              checklist: Object.fromEntries(
                Object.entries(lines).filter(([, l]) => !l.deletedAt && l.text.trim()),
              ),
            }
          : {}),
      }),
      // Not a snapshot: Files are kept as they are.
      ...(files.length ? { files: [...files] } : {}),
    });
    added = true;
    clearTimeout(saveTimer);
    const state = addState();
    const started = performance.now();
    addStep('saving', state);
    if (saving instanceof Promise) {
      /** A save that never ends would take what was written with it: kept after a while. */
      let stuck: KeptDraft | null = null;
      const watch = setTimeout(() => {
        reportAddLoss('save still running', {
          ...state,
          ms: Math.round(performance.now() - started),
        });
        stuck = notSaved(title, written, writtenFiles);
      }, SAVE_STUCK_MS);
      saving.then(
        (id) => {
          clearTimeout(watch);
          const ms = Math.round(performance.now() - started);
          if (!id) {
            reportAddLoss('save gave no task', { ...state, ms });
            if (!stuck) notSaved(title, written, writtenFiles);
            return;
          }
          addStep('saved', { ms });
          if (!stuck) return;
          // Saved after all: what was kept for it isn't needed (unless it's in a new one by now).
          reportAddLoss('save ended late', { ...state, ms });
          if (keptDrafts.value === stuck) keptDrafts.forget();
        },
        (err: unknown) => {
          clearTimeout(watch);
          reportError('add task', err);
          reportAddLoss('save failed', {
            ...state,
            ms: Math.round(performance.now() - started),
            error: err instanceof Error ? err.name : typeof err,
          });
          if (!stuck) notSaved(title, written, writtenFiles);
        },
      );
    } else addStep('added', { promise: false });
    // Marks in the title are the fast way; picking the same by hand, the slow one.
    if (marks.tags.length || marks.priority || marks.listId || marks.deadline || parsed?.match)
      tips.learned('quick-add');
    else if (byHand) tips.slow('quick-add');
    if (restored) keptDrafts.forget();
    else if (saved) void keptDrafts.release();
    onadded?.();
    return true;
  }
</script>

<TaskDetail
  task={shown}
  {lists}
  {tags}
  draft
  lends={!added && !unseen}
  {warm}
  {inline}
  {rowTitle}
  {touch}
  marks={(title) =>
    noteTitle || title === literal
      ? []
      : picked
        ? [parseMarks(title, targets, ignored).deadlineSpan].filter((s) => !!s)
        : dateSpans(title, undefined, undefined, targets, ignored)}
  onunmark={(words) => {
    if (!ignored.includes(words.toLowerCase())) ignored = [...ignored, words.toLowerCase()];
  }}
  onchange={(_, c) => change(c)}
  onchecklist={(_, c) => changeLines(c)}
  ontoggle={(done) => (draft.completedAt = done ? new Date().toISOString() : null)}
  ondelete={drop}
  onrestart={restoredAs !== null ? startEmpty : undefined}
  onmove={(id, section) => {
    byHand = true;
    draft.listId = id;
    draft.section = section !== undefined ? section : firstSection(id);
    draft.assignee = null;
  }}
  {ondone}
  {onsubmit}
  ondismiss={oncancel}
  draftFilled={filled}
  {onexpand}
  {expanded}
  {oninline}
  {onclose}
  {closeButton}
  {needsTitle}
  {files}
  onfiles={(picked) => (files = [...files, ...picked])}
  onunfile={(i) => (files = files.filter((_, j) => j !== i))}
  onrefile={(old, now) => (files = files.map((f) => (f === old ? now : f)))}
/>
