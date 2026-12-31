<script lang="ts">
  import { newDrawingFile, openDrawing } from '#lib/drawing/drawings.js';
  import { inViewWithin, scrollWithin } from '#lib/scroll-within.js';
  import { glideScroll } from '#lib/scroll-motion.svelte.js';
  import { tip } from '#lib/tip.js';
  import { touchOnly } from '#lib/pointer.js';
  import { formatDateTime } from '#lib/format.svelte.js';
  import { m } from '#lib/i18n.js';
  import { unnamed } from '#lib/people.js';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import { onDestroy, tick, untrack } from 'svelte';
  import { openViewer, type ViewerItem } from '#lib/viewer.js';
  import { app } from '#lib/app.svelte.js';
  import { timeAgo } from '#lib/devices.js';
  import { undoable } from '#lib/undo.js';
  import { unreadComments, type Task } from '#lib/tasks.js';
  import {
    commentPayload,
    createComment,
    deleteComment,
    editComment,
    markRead,
    mergeTyped,
    newIdNow,
    newRecord,
  } from '@ensydo/kernel';
  import { reportError } from '#lib/report.js';
  import {
    download,
    fileErrorMessage,
    formatProgress,
    formatSize,
    isImage,
    type Attachment,
  } from '#lib/attachments.js';
  import { editAttached } from '#lib/edit-attached.js';
  import { feedback } from '#lib/feedback.svelte.js';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Paperclip from '@lucide/svelte/icons/paperclip';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import Signature from '@lucide/svelte/icons/signature';
  import { pickAttachments } from '#lib/attach-source.svelte.js';
  import X from '@lucide/svelte/icons/x';
  import Pencil from '@lucide/svelte/icons/pencil';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import Link2 from '@lucide/svelte/icons/link-2';
  import Check from '@lucide/svelte/icons/check';
  import { aimedComment, commentHash, shownComment } from '#lib/comment-links.svelte.js';
  import { copyLink } from '#lib/copy.svelte.js';
  import { shareUrl } from '#lib/routes.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import AttachmentList from './AttachmentList.svelte';
  import type { Editor } from '@tiptap/core';
  import { cn } from '#lib/utils.js';
  import { loadMarkdownEditor } from '#lib/markdown-editor.svelte.js';
  import { afterMotion } from '#lib/calm.js';
  import MarkdownEditor from './LazyMarkdownEditor.svelte';
  import MemberAvatar from './MemberAvatar.svelte';
  import { notePreview } from '#lib/notes.js';
  import {
    commentDraft,
    commentEdits,
    dropCommentEdit,
    dropSavedEdit,
    dropSentDraft,
    editedComment,
    editKey,
    keepCommentDraft,
    keepCommentEdit,
    onCommentSent,
    type CommentEdit,
  } from '#lib/comment-drafts.js';
  import { keptEdits } from '#lib/kept-edits.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { offsetHeight } from '#lib/observed-size.js';

  /**
   * A task's comments, oldest first, and a field to add one. Opening them marks them read
   * (synced, per user); the ones that were new stay marked while the task is open.
   * Without `composer` (the details pass it in shared lists, dz8wcSxX), the field only shows
   * after `start` (⋯ → Add a comment, the comment chip), or once there are comments to reply to.
   * While the latest comment is out of view, a strip with it sticks to the bottom of the
   * scrolling details (they must render this directly in their scroll area), so comments are
   * seen; it scrolls down to them.
   * While a comment is being written, and whenever there's one to reply to, its field sticks to
   * the bottom of the same scroll area (the strip waits right above it), so the description and
   * the other comments can be read meanwhile.
   */
  let {
    task,
    composer = true,
    pinLatest = true,
    stickAlways = true,
    surface = 'bg-background',
  }: {
    task: Task;
    composer?: boolean;
    /**
     * The newest comment waits at the bottom while none are on screen. Only where the details
     * scroll by themselves (sheet, panel): open in place, it would stick to the list's bottom.
     */
    pinLatest?: boolean;
    /**
     * The field sticks to the bottom whenever there's a comment to reply to; without, only while
     * writing (a phone's card, hBvJP1vi: the comment chip starts a reply, dz8wcSxX)
     */
    stickAlways?: boolean;
    /** The details' background, which what sticks to the bottom covers the text with */
    surface?: string;
  } = $props();

  // None on a list's read-only page (app.guest): comments are only read there.
  const data = (getWorkspace() as ReturnType<typeof getWorkspace> | undefined)?.data;

  let started = $state(false);
  /** Only to look at (TZUZD20X): nothing to write here, nor to change of what this user wrote */
  const looks = $derived(!!task.lookOnly);
  const own = (author: string) => author === me && !looks;
  /** The field's editor, and the one of a comment being edited */
  let fieldEditor = $state<Editor | null>(null);
  let editEditor = $state<Editor | null>(null);
  /** The field has the focus */
  let focused = $state(false);
  /** Touch screens: bigger buttons, Enter is a new line */
  const touch = touchOnly();
  /** The field's buttons on phones: 36 px to fit the 44 px pill, tapped as 44 px (the inset
   * counts from inside the 1 px border) */
  const TAP = 'relative size-9 after:absolute after:-inset-[5px]';
  /** How long a comment a link opened stays lit (longer than a row's: it was scrolled to) */
  const LIT_MS = 1600;
  // Hidden again for another task, not when this one changes.
  let startedFor = '';
  $effect(() => {
    if (task.id === startedFor) return;
    // (Moved to another list while it's open, it has a new ID: still the same.)
    const moved = untrack(formerIds).includes(startedFor);
    startedFor = task.id;
    if (moved) return;
    started = false;
    opened = false;
  });
  /** The field opened from its "Add a comment" button, or written in (fIfRS3I6) */
  let opened = $state(false);
  let section = $state<HTMLElement | null>(null);
  /** The task whose first new comment `reveal` went to */
  let revealedFor = '';
  /**
   * The bottom row's comment chip (dz8wcSxX), inside the details only (not the list around
   * them): to the first comment that was new, once (unless it's in full view already); then down
   * to the end with the cursor in the reply field (it sticks to the bottom while written in).
   * Only to read (app.guest): the newest.
   */
  export async function reveal() {
    const first = task.comments.find((c) => fresh.has(c.id));
    const el =
      first &&
      revealedFor !== task.id &&
      section?.querySelector<HTMLElement>(`[data-comment-id="${CSS.escape(first.id)}"]`);
    if (el && !inViewWithin(el)) {
      revealedFor = task.id;
      scrollWithin(el, 'start');
    } else if (app.guest) {
      if (latestEl) scrollWithin(latestEl, 'end');
    } else {
      revealedFor = task.id;
      await start();
      if (fieldEnd) scrollWithin(fieldEnd, 'end');
    }
  }

  /**
   * Being written in, with files allowed (DALDjTS1): files dropped anywhere on the details go
   * into this comment instead of onto the task.
   */
  export function takesFiles(): boolean {
    return filesOn && writing;
  }
  /** Files dropped on the details while writing: they go with the comment. */
  export function dropFiles(files: File[]) {
    addFiles(files);
    fieldEditor?.commands.focus('end');
  }

  /** The newest comment's element */
  let latestEl = $state<HTMLElement | null>(null);
  /** Whether any of the comments (from their hairline down) is on screen, above the field
   * where it sticks to the bottom (they'd be under it) */
  let commentsSeen = $state(true);
  $effect(() => {
    const el = section;
    if (!el) return;
    const under = sticks && !app.guest ? Math.ceil(barHeight) : 0;
    const io = new IntersectionObserver(([e]) => (commentsSeen = !!e?.isIntersecting), {
      rootMargin: `0px 0px -${under}px 0px`,
    });
    io.observe(el);
    return () => io.disconnect();
  });
  const latest = $derived(task.comments.at(-1) ?? null);
  /** The newest comment's text on one line, or its files' names */
  const latestText = $derived(
    latest
      ? notePreview(latest.body, 1)[0] || latest.attachments.map((a) => a.name).join(', ')
      : '',
  );
  /** Just below the field: off screen while the field is stuck to the bottom */
  let fieldEnd = $state<HTMLElement | null>(null);
  let stuck = $state(false);
  $effect(() => {
    const el = fieldEnd;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => (stuck = !e?.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  });
  /** Down to the newest comment: where the field sticks, to just below the field, which then
   * sits right under the comment instead of over it. */
  function showLatest() {
    const to = sticks && fieldEnd ? fieldEnd : latestEl;
    if (to) scrollWithin(to, 'end');
  }
  /** The comment a link to it just opened: lit up for a moment (row-flash) */
  let lit = $state<string | null>(null);
  let litTimer: ReturnType<typeof setTimeout> | undefined;
  // A link to one comment (comment-links, SK0cHicE): once the task is open and still, it scrolls
  // to the middle of the details and lights up.
  let aiming: string | null = null;
  $effect(() => {
    const id = aimedComment(task.id, task.comments);
    if (!id || aiming === id) return;
    aiming = id;
    void afterMotion().then(async () => {
      const find = () =>
        section?.querySelector<HTMLElement>(`[data-comment-id="${CSS.escape(id)}"]`);
      // A phone's sheet half open doesn't scroll: all the way up first (as jumpToComments).
      find()?.dispatchEvent(new CustomEvent('sheetexpand', { bubbles: true }));
      await tick();
      await afterMotion();
      aiming = null;
      const el = find();
      // Replaced meanwhile (the details moved to a sheet or panel): the new ones show it.
      if (!el?.isConnected) return;
      shownComment(id);
      if (!scrollWithin(el, 'center')) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      clearTimeout(litTimer);
      lit = null;
      queueMicrotask(() => (lit = id));
      litTimer = setTimeout(() => (lit = null), LIT_MS);
    });
  });
  onDestroy(() => clearTimeout(litTimer));

  /** The comment whose link was just copied: its button says so for a moment */
  let copiedId = $state<string | null>(null);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  async function copyCommentLink(id: string) {
    if (!data) return;
    const url = shareUrl(data.view.links, task.listId, task.id) + commentHash(id);
    if (!(await copyLink(url))) return;
    clearTimeout(copiedTimer);
    copiedId = id;
    copiedTimer = setTimeout(() => (copiedId = null), 1500);
  }
  onDestroy(() => clearTimeout(copiedTimer));

  /** Shows the field and puts the cursor in it. */
  export async function start() {
    started = true;
    opened = true;
    await loadMarkdownEditor();
    // The editor is made a moment after it shows.
    for (let i = 0; i < 20 && !fieldEditor; i++) await new Promise(requestAnimationFrame);
    fieldEditor?.commands.focus('end');
  }

  const me = $derived(app.me?.id);
  /** Emails of the people who can comment: this user and the list's members */
  const emailOf = (id: string) =>
    id === me
      ? (app.me?.email ?? null)
      : (app.membersOf(task.listId).find((u) => u.id === id)?.email ?? null);

  /** What was unread when the task was opened, by comment ID */
  const fresh = new SvelteSet<string>();
  let seenTask = '';
  $effect(() => {
    // Nobody signed in on a read-only link: nothing is anyone's to read.
    const unread = app.guest ? [] : unreadComments(task, me);
    if (task.id !== seenTask) {
      seenTask = task.id;
      fresh.clear();
    }
    for (const c of unread) fresh.add(c.id);
    if (!unread.length || !data?.reader()) return;
    // Up to the newest comment, even if its author's clock is ahead of ours.
    const newest = unread.at(-1)!.createdAt;
    const now = new Date().toISOString();
    // Its ID now: the details may close before the edit's turn comes (n9VRKRnK).
    const taskId = task.id;
    // Once the card has opened: the write, its read-back and the redraw it brings (every list's
    // unread counts) took the opening's frames on the phone (VRJNLnt6). The marks of what was new
    // are taken above, so nothing shown waits for it.
    void afterMotion().then(() =>
      data.edit(() => markRead(data.engine(), taskId, newest > now ? newest : now)),
    );
  });

  let draft = $state('');
  /** Files to send with the comment */
  let pending = $state<File[]>([]);
  /** What went wrong with the last send or files picked, under the field until the next try */
  let problem = $state<string | null>(null);
  let sending = $state(false);
  /** How far the files of the comment being sent are uploaded (0 to 1), null without files */
  let uploaded = $state<number | null>(null);
  let fileInput = $state<HTMLInputElement | null>(null);
  const filesOn = $derived(!!app.me?.files);
  const canSend = $derived(!sending && (!!draft.trim() || pending.length > 0));
  /** Being written in: the send button shows */
  const writing = $derived(focused || !!draft.trim() || pending.length > 0 || sending);
  /** A small "Add a comment" button in place of the field until it's wanted (fIfRS3I6) */
  const compact = $derived(!opened && !writing);
  /**
   * The field sticks to the bottom of what scrolls: while writing, and always once there's a
   * comment to reply to (zohMSSUC), unless only while writing (`stickAlways`: back from full
   * screen, it popped in at the card's bottom, hBvJP1vi).
   */
  const sticks = $derived(writing || (stickAlways && task.comments.length > 0));
  /** The field's height: the newest comment's strip waits right above it while it sticks */
  let barHeight = $state(0);
  /**
   * Empties the field (its editor keeps its own text while it has the focus). Without an update
   * event, which would save the empty field as the draft of whatever task is shown by then.
   */
  function emptyField() {
    typings++;
    draft = '';
    fieldEditor?.commands.clearContent(false);
  }
  /** Its kept draft goes too */
  function clearField() {
    emptyField();
    void keepCommentDraft(app.db, task.id, '', former);
  }
  /** Counts the changes of the field here, so that a draft read before one isn't shown after it */
  let typings = 0;
  /** Typed: kept on this device until it's sent or emptied (#lib/comment-drafts). */
  function typed(md: string) {
    typings++;
    draft = md;
    void keepCommentDraft(app.db, task.id, md, former);
  }
  /**
   * The IDs the task had before it moved to another list, for what was kept under them. (Not one
   * that's a task here: anyone in a shared list can write any ID there. The newest: each is looked
   * up.)
   */
  const formerIds = () => task.formerIds.slice(-20).filter((id) => !data?.view.tasks.has(id));
  /** The IDs it moved from while it's open here: still stored till the move is through */
  let movedFrom: string[] = [];
  /** The same, looked up: a long done or deleted task isn't in the view, only stored. */
  async function formerTasks(): Promise<string[]> {
    const ids = formerIds();
    const storage = data?.reader()?.storage;
    const stored = await Promise.all(ids.map((id) => storage?.get(id).catch(() => undefined)));
    return ids.filter((id, i) => {
      if (movedFrom.includes(id)) return true;
      const p = stored[i]?.payload;
      return !(p?.type === 'item' && (p.fields.completedAt || p.fields.deletedAt));
    });
  }
  /** Whose drafts go once this one is sent or emptied */
  let former: string[] = [];
  /** The details are closed: there's no task to read any more, nor a field */
  let closed = false;
  onDestroy(() => (closed = true));
  // Sent, its files up only now, and opened again meanwhile with its text. (Only the field: the
  // kept draft may be more by now, written in another tab.)
  onDestroy(
    onCommentSent((ids, body) => {
      if (ids.includes(task.id) && draft.trim() === body) emptyField();
    }),
  );
  // Another task: its own unsent comment, if one was kept (the field shows with it).
  let draftFor = '';
  $effect(() => {
    const id = task.id;
    if (id === draftFor) return;
    // Moved to another list while it's open: the same task, what's written stays in the field.
    const moved = untrack(formerIds).includes(draftFor);
    const switched = !!draftFor && !moved;
    movedFrom = moved ? [...movedFrom, draftFor] : [];
    // (The others only once they're looked up: one may be another task's.)
    former = movedFrom;
    draftFor = id;
    if (switched) {
      draft = '';
      pending = [];
      // Quietly: its update event was saved as the new task's draft, deleting the one kept there.
      fieldEditor?.commands.clearContent(false);
    }
    if (switched || moved) editingId = null;
    void showKeptDraft(id);
    void openKeptEdit(id);
  });
  async function showKeptDraft(id: string) {
    const before = typings;
    const ids = await formerTasks();
    if (draftFor !== id) return;
    former = ids;
    const kept = await commentDraft(app.db, id, ids);
    // (Written in, or emptied, since: that counts.)
    if (!kept || draftFor !== id || draft.trim() || typings !== before) return;
    draft = kept;
    started = true;
  }

  function addFiles(files: File[]) {
    const max = app.me?.files?.maxFileBytes;
    if (!max) return;
    problem = null;
    for (const file of files) {
      if (file.size > max)
        problem = m.attachment_too_big_size({ name: file.name, max: formatSize(max) });
      else pending = [...pending, file];
    }
  }
  /** A new drawing (wVmBOEc3), sent with the comment like a picked file */
  function draw() {
    void newDrawingFile(pending.map((f) => f.name)).then((file) => {
      if (file) addFiles([file]);
    });
  }
  function unpick(file: File) {
    pending = pending.filter((f) => f !== file);
  }

  /** Pictures picked to send, ready to show (an object URL and the size): thumbnails, viewer */
  const previews = new SvelteMap<File, ViewerItem>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const previewing = new Set<File>();
  $effect(() => {
    for (const file of pending) {
      if (!isImage(file) || previews.has(file) || previewing.has(file)) continue;
      previewing.add(file);
      const src = URL.createObjectURL(file);
      const img = new Image();
      img.src = src;
      img.decode().then(
        () => {
          if (pending.includes(file))
            previews.set(file, {
              src,
              width: img.naturalWidth,
              height: img.naturalHeight,
              alt: file.name,
            });
          else URL.revokeObjectURL(src);
        },
        () => URL.revokeObjectURL(src),
      );
    }
    // Gone from the picked files (removed, sent): let their pictures go.
    for (const [file, item] of previews)
      if (!pending.includes(file)) {
        URL.revokeObjectURL(item.src);
        previews.delete(file);
        previewing.delete(file);
      }
  });
  onDestroy(() => {
    for (const item of previews.values()) URL.revokeObjectURL(item.src);
  });

  /** Shows a picked picture full screen, in the viewer posted ones open in, with the others. */
  function viewPending(file: File) {
    const files = pending.filter((f) => previews.has(f));
    const index = files.indexOf(file);
    if (index < 0) return;
    void openViewer(
      files.map((f) => previews.get(f)!),
      index,
      {
        ondownload: (i) => void download(files[i]!, files[i]!.name),
        onremove: sending ? undefined : (i) => unpick(files[i]!),
      },
    );
  }

  let editingId = $state<string | null>(null);
  let editDraft = $state('');
  /** The edit kept on this device (#lib/comment-drafts), under the IDs it was begun with */
  let edit: CommentEdit | null = null;
  // Editing a comment: the cursor at its end. (Not one that was left open: it would bring up a
  // phone's keyboard as the task opens.)
  let focusEdit = $state(false);
  $effect(() => {
    if (editingId && editEditor && focusEdit) editEditor.commands.focus('end');
  });
  const mine = () => task.comments.filter((c) => c.author === me);
  const editsHere = async () => commentEdits(app.db, [task.id, ...(await formerTasks())]);

  /** An edit that was never saved opens with its task again. */
  async function openKeptEdit(id: string) {
    const kept = await editsHere();
    // (Closed meanwhile: there's no task any more.)
    if (closed || task.id !== id || editingId) return;
    for (const e of kept) {
      const c = editedComment(e, task.id, mine());
      if (c) {
        // (Saved after all, or the same on another device.)
        if (c.body === e.text.trim()) void dropCommentEdit(app.db, e);
        else return showEdit(c.id, e, false);
      }
    }
  }
  async function startEdit(c: { id: string; body: string }) {
    const fresh = { taskId: task.id, id: c.id, was: c.body, text: c.body };
    const kept = (await editsHere()).find((e) => editedComment(e, task.id, mine())?.id === c.id);
    showEdit(c.id, kept ?? fresh, true);
  }
  function showEdit(id: string, e: CommentEdit, focus: boolean) {
    edit = e;
    editDraft = e.text;
    focusEdit = focus;
    editingId = id;
  }
  function editTyped(md: string) {
    editDraft = md;
    if (!edit) return;
    edit = { ...edit, text: md };
    void keepCommentEdit(app.db, edit);
  }
  function cancelEdit() {
    editingId = null;
    if (edit) void dropCommentEdit(app.db, edit);
  }

  /** What scrolls around the field (open in place, that's the list) */
  function fieldScroller() {
    let box = fieldEnd?.parentElement;
    while (
      box &&
      !(/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)
    )
      box = box.parentElement;
    return box;
  }

  /**
   * After sending: the new comment comes up right above the field (still stuck to the bottom
   * while it has the focus), or it'd stay hidden under it. Not once it was scrolled up
   * meanwhile: the field sticks then too, and the glide pulled the details back down from the
   * description (v1UdiqHI).
   */
  async function showSent(before: number, from: HTMLElement | null | undefined, top: number) {
    try {
      await glideToSent(before, from, top);
    } finally {
      // Done (a glide may still run): what the tests wait for before they look.
      sentShown++;
    }
  }

  /** Sends whose showSent is done */
  let sentShown = $state(0);

  async function glideToSent(before: number, from: HTMLElement | null | undefined, top: number) {
    // (Till the details are closed: there's no task then.)
    for (let i = 0; i < 30 && section && task.comments.length <= before; i++)
      await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    // Scrolled to where the field sits below the comments. (Not by `stuck`: where what scrolls
    // runs on under the bottom row, the field's end can be in the scroller's box, under the row,
    // and not stuck; `delta` says it.)
    const box = fieldScroller();
    if (!fieldEnd || !box || (box === from && box.scrollTop < top - 1)) return;
    // (Its text runs on under the bottom row, the field sits above it: a phone's card's
    // `--under-foot`, elsewhere what reaches down to the row's line, TaskDetail `--foot-reach`.)
    const cs = getComputedStyle(box);
    const under =
      (parseFloat(cs.getPropertyValue('--under-foot')) || 0) +
      (parseFloat(cs.getPropertyValue('--foot-reach')) || 0);
    const delta =
      fieldEnd.getBoundingClientRect().bottom - (box.getBoundingClientRect().bottom - under);
    if (delta > 0) void glideScroll(box, { top: box.scrollTop + delta });
  }

  async function send() {
    const body = draft.trim();
    // Its ID now: the edit's turn may come once the details have closed (dldyHTzs).
    const taskId = task.id;
    const sentFormer = former;
    /** Still the task shown, under a new ID if it moved to another list meanwhile */
    const here = () => draftFor === taskId || formerIds().includes(taskId);
    const author = me;
    const before = task.comments.length;
    // Where the details were scrolled to: scrolled up from there meanwhile (while it's stored, or
    // while files upload), the sent comment isn't glided to (showSent).
    const from = fieldScroller();
    const top = from?.scrollTop ?? 0;
    const files = pending;
    if ((!body && !files.length) || !author || !data?.reader() || sending) return;
    problem = null;
    if (!files.length) {
      // Saved on this device first (it syncs later). Shown at once, under an ID chosen now: the
      // field empties with it, and gets the text back if it isn't saved. Then the next comment
      // can be sent while this one is stored: `sending` only while nothing shows yet (blocked,
      // a second comment sent right after the first was dropped, its text left in the field).
      const id = newIdNow();
      if (!id) sending = true;
      const createdAt = new Date().toISOString();
      const fields = { item: taskId, body, author, createdAt };
      const shows = id
        ? [
            {
              record: newRecord(
                { id, spaceId: task.listId, keyId: '' },
                commentPayload(fields, ''),
              ),
            },
          ]
        : undefined;
      const back = () => {
        if (!shows || !here() || draft.trim()) return;
        draft = body;
        started = true;
        void keepCommentDraft(app.db, task.id, body);
      };
      if (shows) {
        clearField();
        void showSent(before, from, top);
      }
      try {
        // Refused (too large to sync): data.edit says so, and the text stays.
        let elsewhere = () => false;
        const write = data.edit(
          async () => {
            if (elsewhere()) return id;
            return createComment(data.engine(), taskId, {
              body,
              author,
              createdAt,
              id: id ?? undefined,
            });
          },
          { shows },
        );
        // The tab closed right after sending it: added at the next start (wfgdxuBA).
        if (id && app.db)
          elsewhere = keptEdits.noteAct(
            app.db.name,
            { id: taskId, op: 'comment', comment: { id, body, author, createdAt } },
            write,
          );
        const sent = await write;
        if (sent && !shows) {
          if (draft.trim() === body) clearField();
          void showSent(before, from, top);
        }
        if (!sent) back();
      } catch (err) {
        reportError('comment', err);
        problem = m.comment_save_failed();
        back();
      } finally {
        if (!shows) sending = false;
      }
      return;
    }
    // With files it needs the server: keep the text and files until they're up.
    sending = true;
    uploaded = 0;
    try {
      const uploads = await Promise.all(
        files.map(async (f) => ({
          name: f.name,
          type: f.type,
          data: new Uint8Array(await f.arrayBuffer()),
        })),
      );
      // Long: the upload doesn't hold up other edits. A failed one says so (data.edit) and keeps
      // the text and files.
      const sent = await data.edit(
        () =>
          createComment(data.engine(), taskId, {
            body,
            author,
            files: uploads,
            onProgress: (fraction) => (uploaded = fraction),
          }),
        { long: true },
      );
      if (sent) {
        // Only what was sent goes: more may be written by now, or another task be open.
        pending = pending.filter((f) => !files.includes(f));
        if (!closed && here()) {
          if (draft.trim() === body) emptyField();
          void showSent(before, from, top);
        }
        // Its draft too, where the task was closed or just opened again, also if it moved to
        // another list since.
        const copies = [...data.view.tasks.values()].filter((t) => t.formerIds.includes(taskId));
        void dropSentDraft(app.db, taskId, body, [...sentFormer, ...copies.map((t) => t.id)]);
      }
    } catch (err) {
      problem = fileErrorMessage(err);
    } finally {
      sending = false;
      uploaded = null;
    }
  }

  async function saveEdit(id: string) {
    const typed = editDraft.trim();
    const was = edit;
    const old = task.comments.find((c) => c.id === id);
    // (Not typed in: another device's edit since stays.)
    if (!typed || !old || typed === old.body || typed === was?.was.trim()) return cancelEdit();
    const from = was?.was;
    // As it's stored: with what another device's edit brought since this one started
    const body = from === undefined ? typed : mergeTyped(old.body, from, typed);
    if (!data) return;
    editingId = null;
    const editedAt = new Date().toISOString();
    let elsewhere = () => false;
    const write = data.edit(
      async () => {
        if (!elsewhere()) await editComment(data.engine(), id, typed, editedAt, from);
        return true;
      },
      { shows: [{ id, fields: { body, editedAt } }] },
    );
    // The tab closed right after saving it: stored at the next start (wfgdxuBA).
    if (was && app.db)
      elsewhere = keptEdits.noteAct(
        app.db.name,
        {
          id: task.id,
          op: 'comment-edit',
          comment: { id, was: old.body, body, editedAt },
          draft: editKey(was),
        },
        write,
      );
    const saved = await write.catch((err: unknown) => {
      reportError('comment edit', err);
      problem = m.comment_save_failed();
      return false;
    });
    if (!was) return;
    if (saved) await dropSavedEdit(app.db, was, Date.parse(editedAt));
    // Not stored: the text is still there to save again.
    else if (!editingId && task.comments.some((c) => c.id === id)) showEdit(id, was, false);
  }

  /** A picture of comment `id` edited (from the viewer); the edited copy takes its place. */
  async function editPicture(id: string, a: Attachment) {
    const error = await editAttached({ id, taskId: task.id, listId: task.listId }, a);
    if (error) feedback.warn({ key: 'attachment', message: error });
  }

  async function remove(id: string) {
    if (!data) return;
    const gone = (deletedAt: string | null) =>
      data.edit(() => deleteComment(data.engine(), id, deletedAt), {
        shows: [{ id, fields: { deletedAt } }],
      });
    await gone(new Date().toISOString());
    undoable(m.toast_comment_deleted(), () => gone(null));
  }
</script>

<!-- Files or a new drawing (wVmBOEc3): a desktop's menu; phones choose in the paperclip's sheet. -->
{#snippet attach()}
  {#if touch}
    {@render attachButton({
      onclick: () => pickAttachments(fileInput, addFiles, undefined, draw),
    })}
  {:else}
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          {@render attachButton(props)}
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" side="top" class="min-w-40">
        <DropdownMenu.Item
          onSelect={() => pickAttachments(fileInput, addFiles)}
          data-testid="comment-attach-files"
        >
          <FolderOpen />
          {m.attach_files()}
        </DropdownMenu.Item>
        <DropdownMenu.Item onSelect={draw} data-testid="comment-attach-drawing">
          <Signature />
          {m.attach_drawing()}
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {/if}
{/snippet}

{#snippet attachButton(props: Record<string, unknown>)}
  <Button
    {...props}
    type="button"
    variant="ghost"
    size="icon"
    class={cn('text-muted-foreground shrink-0', touch && [TAP, 'rounded-full'])}
    aria-label={m.attach_file()}
    {...tip(m.attach_file())}
    disabled={sending}
    data-testid="comment-attach"
  >
    <Paperclip />
  </Button>
{/snippet}

<!-- Below everything else, set apart from the description. -->
{#if latest && pinLatest && !writing}
  <!-- While none of the comments are on screen, the newest one sits at the bottom, like it would
       below them (no hairline: the details' fade ends above it, qBxNA89g). It takes no room of its
       own, so nothing jumps. -->
  <div class="sticky z-10 h-0 shrink-0" style:bottom="{sticks && !app.guest ? barHeight : 0}px">
    {#if !commentsSeen}
      {@const email = emailOf(latest.author)}
      <button
        type="button"
        class="{surface} hover:bg-accent active:bg-accent absolute inset-x-0 bottom-0 flex gap-2.5 pt-3 pb-2 text-left"
        data-testid="comments-latest"
        data-sticky-bottom
        aria-label={m.comments_show({ count: task.comments.length })}
        onclick={showLatest}
      >
        <MemberAvatar userId={latest.author} {email} class="mt-0.5 size-6" />
        <span class="flex min-w-0 flex-1 flex-col">
          <span class="flex items-center gap-1.5 text-xs">
            <span class="font-medium"
              >{latest.author === me
                ? m.comment_you()
                : app.nameOf(latest.author, email) ||
                  unnamed(app, task.listId, latest.author)}</span
            >
            <span class="text-muted-foreground">{timeAgo(latest.createdAt)}</span>
            {#if fresh.size}
              <span class="bg-primary size-1.5 rounded-full" aria-label={m.comment_new()}></span>
            {/if}
            <span class="text-primary-text ml-auto font-medium tabular-nums"
              >{m.comments_count({ count: task.comments.length })}</span
            >
          </span>
          <span class="min-w-0 truncate text-sm">{latestText}</span>
        </span>
      </button>
    {/if}
  </div>
{/if}
{#if (composer && !app.guest) || (started && !looks) || task.comments.length}
  <section
    bind:this={section}
    class="mt-2 flex shrink-0 flex-col gap-3"
    aria-label={m.comments()}
    data-testid="comments"
  >
    {#if task.comments.length}
      <h3 class="text-muted-foreground text-xs font-medium">
        {m.comments_count({ count: task.comments.length })}
      </h3>
    {/if}
    {#each task.comments as c, i (c.id)}
      {@const email = emailOf(c.author)}
      <article
        class="group/comment relative flex gap-2.5"
        data-testid="comment"
        data-comment-id={c.id}
        {@attach (el) => {
          if (i !== task.comments.length - 1) return;
          latestEl = el;
          return () => {
            if (latestEl === el) latestEl = null;
          };
        }}
      >
        {#if lit === c.id}
          <span
            class="row-flash bg-state/12 dark:bg-state/18 pointer-events-none absolute -inset-x-2 -inset-y-1 rounded-surface"
            style:--flash-ms="{LIT_MS}ms"
            data-testid="comment-flash"
            aria-hidden="true"
          ></span>
        {/if}
        <MemberAvatar userId={c.author} {email} class="mt-0.5 size-6" />
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-1.5 text-xs">
            <span class="font-medium" data-testid="comment-author"
              >{c.author === me
                ? m.comment_you()
                : app.nameOf(c.author, email) || unnamed(app, task.listId, c.author)}</span
            >
            <span class="text-muted-foreground" {...tip(formatDateTime(new Date(c.createdAt)))}
              >{timeAgo(c.createdAt)}{c.editedAt ? ` · ${m.comment_edited()}` : ''}</span
            >
            {#if fresh.has(c.id)}
              <span class="bg-primary size-1.5 rounded-full" aria-label={m.comment_new()}></span>
            {/if}
            {#if data && !app.guest}
              <Button
                variant="ghost"
                size="icon-xs"
                class="text-muted-foreground ml-auto focus-visible:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover/comment:opacity-100 data-copied:opacity-100"
                data-testid="comment-link"
                data-copied={copiedId === c.id || undefined}
                aria-label={copiedId === c.id ? m.link_copied_short() : m.comment_copy_link()}
                {...tip(copiedId === c.id ? m.link_copied_short() : m.comment_copy_link())}
                onclick={() => void copyCommentLink(c.id)}
              >
                {#if copiedId === c.id}<Check />{:else}<Link2 />{/if}
              </Button>
            {/if}
            {#if own(c.author) && editingId !== c.id}
              <DropdownMenu.Root>
                <DropdownMenu.Trigger>
                  {#snippet child({ props })}
                    <Button
                      {...props}
                      variant="ghost"
                      size="icon-xs"
                      class={cn(
                        'data-[state=open]:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover/comment:opacity-100 focus-visible:opacity-100',
                        !(data && !app.guest) && 'ml-auto',
                      )}
                      aria-label={m.comment_menu()}
                    >
                      <Ellipsis />
                    </Button>
                  {/snippet}
                </DropdownMenu.Trigger>
                <DropdownMenu.Content align="end">
                  <DropdownMenu.Item onSelect={() => void startEdit(c)}>
                    <Pencil />
                    {m.comment_edit()}
                  </DropdownMenu.Item>
                  <DropdownMenu.Item variant="destructive" onSelect={() => void remove(c.id)}>
                    <Trash2 />
                    {m.comment_delete()}
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Root>
            {/if}
          </div>
          {#if editingId === c.id}
            <div
              class="border-ring/60 ring-ring/20 mt-1 rounded-surface border ring-3"
              data-testid="comment-edit"
            >
              <MarkdownEditor
                bind:editor={editEditor}
                value={editDraft}
                label={m.comment_edit()}
                class="max-h-60 min-h-10 overflow-y-auto px-3 py-2"
                onchange={editTyped}
                onsubmit={() => void saveEdit(c.id)}
                oncancel={cancelEdit}
              />
            </div>
            <div class="mt-1 flex justify-end gap-1">
              <Button variant="ghost" size="sm" onclick={cancelEdit}>{m.action_cancel()}</Button>
              <Button size="sm" onclick={() => void saveEdit(c.id)}>{m.action_save()}</Button>
            </div>
          {:else}
            {#if c.body}
              <div data-testid="comment-body">
                <MarkdownEditor value={c.body} label={m.comment()} readonly />
              </div>
            {/if}
            <!-- Pictures in your own comments can be edited, as their text (w0R3Voru). -->
            <AttachmentList
              attachments={c.attachments}
              listId={task.listId}
              onedit={own(c.author) ? (a) => void editPicture(c.id, a) : undefined}
              textOf={own(c.author) ? c.id : undefined}
              ondraw={own(c.author)
                ? (a) => void openDrawing({ id: c.id, taskId: task.id, listId: task.listId }, a)
                : undefined}
              small
            />
          {/if}
        </div>
      </article>
    {/each}
  </section>
  <!-- A list's read-only page (app.guest), or one to look at: nothing to write. -->
  {#if !app.guest && !looks}
    <!-- While writing it stays at the bottom of what scrolls (above the keyboard on phones, which
       the details end at), and goes back below the comments when done: same size either way, so
       nothing moves. No line above it while there's something under it: the details' fade ends
       above it (scrollFade, data-sticky-bottom), qBxNA89g. -->
    <div
      class={cn(
        'shrink-0 pb-1',
        task.comments.length && 'pt-3',
        sticks && ['sticky bottom-0 z-10', surface],
      )}
      {@attach offsetHeight((h) => (barHeight = h))}
      data-testid="comment-bar"
      data-stuck={(sticks && stuck) || undefined}
      data-sticky-bottom={sticks || undefined}
      data-sent-shown={sentShown || undefined}
    >
      <!-- One box: the text (Markdown, like the description, its shortcuts work), the files, the
           paperclip and while writing the send button beside it. At rest one line. -->
      {#if compact}
        <Button
          variant="muted"
          size="sm"
          class="-ms-2"
          data-testid="comment-open"
          onclick={() => void start()}
        >
          {m.comment_add()}
        </Button>
      {:else}
        <form
          class="flex items-start gap-2.5 p-0.5"
          data-comment-composer
          onsubmit={(e) => {
            e.preventDefault();
            void send();
          }}
          ondragover={(e) => {
            if (!filesOn || !e.dataTransfer?.types.includes('Files')) return;
            e.preventDefault();
            e.stopPropagation();
          }}
          ondrop={(e) => {
            if (!filesOn || !e.dataTransfer?.files.length) return;
            e.preventDefault();
            e.stopPropagation();
            addFiles([...e.dataTransfer.files]);
          }}
        >
          <!-- On phones a messenger's field: no avatar, a pill as tall as its buttons (44 px), text
           and placeholder centred in it, 16 px so the browser doesn't zoom in, growing to ~5
           lines with the buttons staying at the bottom. -->
          {#if !touch}
            <MemberAvatar userId={me} email={app.me?.email ?? null} class="mt-2 size-6" />
          {/if}
          <div
            class={cn(
              '@container flex min-w-0 flex-1 flex-col border transition-[background-color,border-color,box-shadow]',
              'rounded-surface',
              writing
                ? ['bg-background border-ring/60', !touch && 'ring-ring/20 ring-3']
                : 'bg-muted/40 border-input',
            )}
            data-testid="comment-box"
            onpastecapture={(e) => {
              // Files go with the comment (before the editor takes the paste).
              const files = [...(e.clipboardData?.files ?? [])];
              if (!filesOn || !files.length) return;
              e.preventDefault();
              e.stopPropagation();
              addFiles(files);
            }}
          >
            <div class="flex items-end">
              <MarkdownEditor
                bind:editor={fieldEditor}
                late={!started}
                value={draft}
                label={m.comment_add()}
                placeholder={task.comments.length ? m.comment_reply() : m.comment_placeholder()}
                class={cn(
                  'min-w-0 flex-1 overflow-y-auto',
                  touch ? 'comment-field-touch max-h-36 py-2.5 ps-4 pe-2' : 'max-h-60 px-3 py-2',
                )}
                onchange={typed}
                onfocus={() => (focused = true)}
                onblur={() =>
                  queueMicrotask(() => {
                    // Another window took the focus (a file dragged in from the desktop): it comes
                    // back to the field, which is still being written in.
                    if (document.hasFocus()) focused = false;
                    // Left empty for something else: the button again. Not for its own buttons
                    // (the paperclip and its menu), once the focus has landed; not as Send takes
                    // it (written in as it was left: it stays for the next).
                    if (focused || draft.trim() || pending.length) return;
                    setTimeout(() => {
                      const at = document.activeElement;
                      if (focused || draft.trim() || pending.length || !document.hasFocus()) return;
                      if (
                        at?.closest(
                          '[data-testid="comment-bar"], [data-slot=dropdown-menu-content]',
                        )
                      )
                        return;
                      opened = false;
                    });
                  })}
                onsubmit={() => void send()}
              />
              <!-- Keeps the editor's focus (a press here would take it). A touch on Send too:
               letting go of the field would drop the keyboard and move the card before the tap
               ends, which then lands beside the button (it closed the card in place, unsent). -->
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div
                class={cn('flex shrink-0 items-center', touch ? 'gap-1 p-1' : 'gap-0.5 p-0.5')}
                onmousedown={(e) => {
                  if (writing && !(e.target as Element).closest('button[type=submit]'))
                    e.preventDefault();
                }}
                onpointerdown={(e) => {
                  // (No mousedown follows, so the focus stays; the click still comes.)
                  if (writing && e.pointerType === 'touch') e.preventDefault();
                }}
              >
                {#if filesOn}{@render attach()}{/if}
                {#if writing}
                  <Button
                    type="submit"
                    size="icon"
                    class={cn('shrink-0 rounded-full', touch && TAP)}
                    disabled={!canSend}
                    aria-label={m.comment_send()}
                    {...tip(m.comment_send())}
                  >
                    {#if sending}<LoaderCircle class="animate-spin" />{:else}<ArrowUp />{/if}
                  </Button>
                {/if}
              </div>
            </div>
            {#if pending.length}
              <ul class="flex flex-wrap gap-1.5 px-2 pb-1.5" aria-label={m.attachments()}>
                {#each pending as file (file)}
                  {@const preview = previews.get(file)}
                  <li
                    class="bg-fill-quiet flex max-w-full items-center gap-1 rounded-md py-0.5 pr-0.5 pl-2 text-xs"
                    data-testid="comment-file"
                  >
                    {#if preview}
                      <button
                        type="button"
                        class="-ml-1.5 flex min-w-0 items-center gap-1.5 rounded-sm text-left"
                        aria-label={m.attachment_open({ name: file.name })}
                        {...tip(file.name)}
                        onclick={() => viewPending(file)}
                      >
                        <img
                          src={preview.src}
                          alt=""
                          class="size-5 shrink-0 rounded-sm object-cover"
                        />
                        <span class="min-w-0 truncate">{file.name}</span>
                      </button>
                    {:else}
                      <span class="min-w-0 truncate">{file.name}</span>
                    {/if}
                    <!-- A chip's ×: as small as the chip (YizmQ0qO) -->
                    <!-- eslint-disable ensydo-style/control-sizes -->
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      class="size-5"
                      aria-label={m.attachment_remove()}
                      disabled={sending}
                      onclick={() => unpick(file)}
                    >
                      <X />
                    </Button>
                    <!-- eslint-enable ensydo-style/control-sizes -->
                  </li>
                {/each}
              </ul>
            {/if}
            {#if uploaded !== null}
              {@const percent = Math.round(uploaded * 100)}
              <div class="flex items-center gap-2 px-2 pb-1.5">
                <span
                  class="bg-muted h-1 flex-1 overflow-hidden rounded-full"
                  role="progressbar"
                  aria-label={m.attachments_uploading()}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percent}
                  data-testid="upload-progress"
                >
                  <span
                    class={[
                      // motion-exception: a progress bar fills by its width; scaleX would squash the rounded end
                      'bg-state block h-full rounded-full transition-[width] duration-(--motion-move)',
                    ]}
                    style:width="{percent}%"
                  ></span>
                </span>
                <span class="text-muted-foreground shrink-0 text-xs tabular-nums"
                  >{formatProgress(uploaded)}</span
                >
              </div>
            {/if}
          </div>
          {#if filesOn}
            <input
              bind:this={fileInput}
              type="file"
              multiple
              class="hidden"
              data-testid="comment-attach-input"
              onchange={(e) => {
                const files = [...(e.currentTarget.files ?? [])];
                e.currentTarget.value = '';
                addFiles(files);
              }}
            />
          {/if}
        </form>
      {/if}
      {#if problem}
        <p class="text-destructive ps-10 text-sm" role="alert" data-testid="comment-error">
          {problem}
        </p>
      {/if}
    </div>
    <div bind:this={fieldEnd} class="-mt-px h-px shrink-0" aria-hidden="true"></div>
  {/if}
{/if}
