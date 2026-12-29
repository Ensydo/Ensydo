import { oneLine } from '#lib/one-line.js';
import { holdUnsaved } from '#lib/unsaved.js';
import { mergeTyped } from '@ensydo/kernel';
import { untrack } from 'svelte';
import type { DetailProps } from './props.js';

const SAVE_DELAY_MS = 300;

/**
 * A task's title and description as typed in its details (TaskDetail): saved after a pause in
 * typing, when the field is left, when another task is shown in the same details, when they
 * close, and before the page goes away (holdUnsaved). What comes in from elsewhere shows unless
 * it's being typed in; then it shows once the field is left. A description that came in while
 * typing is merged with what was typed when that's saved, line by line as sync merges it, so
 * nobody's lines are lost; a title is last-write-wins (GtVBqv8a).
 */
export function createEditBuffer(
  p: Pick<
    DetailProps,
    'task' | 'onchange' | 'draft' | 'draftFilled' | 'onsubmit' | 'ondone' | 'onclose'
  >,
  /** A description written by an earlier checklist toggle, coming in late (checklist) */
  stale: (text: string) => boolean,
) {
  // Local drafts, so remote updates don't fight with typing. They follow the task while the
  // field isn't focused.
  // The task's own from the first render: filled in by the effect below, the card was drawn
  // empty for a frame as it opened, then grew, and a title with links swapped its field for the
  // links' element, after the card's motion had measured them (CpuTJZ63).
  // (A title is one paragraph: typing turns a line break into a space. One that came with line
  // breaks (written elsewhere: the CLI, an import) is shown so in the field too, as its links'
  // element shows it: it read differently once clicked. Saved so only once typed in.)
  let title = $state(untrack(() => oneLine(p.task.title)));
  let body = $state(untrack(() => p.task.body));
  let editing = $state<'title' | 'body' | null>(null);
  let shownId = untrack(() => p.task.id);
  /** The task's title and description as last seen */
  let seenTitle = untrack(() => p.task.title);
  let seenBody = untrack(() => p.task.body);
  /**
   * The newest title and description the task has as far as the details know: the last that
   * came in, or what they saved since (which may not be back through the view yet).
   */
  let knownTitle = seenTitle;
  let knownBody = seenBody;
  /**
   * The description the field's text was written from: what's typed since is the user's own,
   * merged with what came in meanwhile (knownBody) when it's saved.
   */
  let baseBody = seenBody;
  let timer: ReturnType<typeof setTimeout> | undefined;

  $effect(() => {
    // Moved to another list, here or on another device, it's the same task under a new ID: what's
    // being typed goes on, saved to the copy and merged with what that has. Started over, the
    // next key would save the field's text (still the one from before: it isn't changed under the
    // cursor) as if everything it lacks had been deleted (wfgdxuBA).
    if (p.task.id !== shownId && p.task.formerIds?.includes(shownId)) {
      if (pendingId === shownId) pendingId = p.task.id;
      shownId = p.task.id;
    }
    if (p.task.id !== shownId) {
      flush();
      shownId = p.task.id;
      title = seenTitle = knownTitle = p.task.title;
      body = seenBody = knownBody = baseBody = p.task.body;
      return;
    }
    // Changed (here or on another device): shown, unless being typed in. Only on a change: right
    // after typing stops, the task doesn't have what was typed yet (it's being saved), and showing
    // what it has would bring back the text from before.
    if (p.task.title !== seenTitle) {
      seenTitle = knownTitle = p.task.title;
      if (untrack(() => editing) !== 'title') title = oneLine(p.task.title);
    }
    if (p.task.body !== seenBody) {
      seenBody = p.task.body;
      if (!stale(p.task.body)) {
        knownBody = p.task.body;
        if (untrack(() => editing) !== 'body') body = baseBody = p.task.body;
      }
    }
  });
  let pending: { title?: string; body?: string } = {};
  let pendingId = '';
  /** Typed text not handed on yet; everything else is saved right away. */
  function flush() {
    clearTimeout(timer);
    if (!Object.keys(pending).length) return;
    const changes = pending;
    pending = {};
    if (changes.title !== undefined) knownTitle = changes.title;
    let was: string | undefined;
    if (changes.body !== undefined) {
      // What came in since the field's text was written from (another device's lines) stays: the
      // write merges the two (`was`), with what's stored by then, shown here already or not.
      const typed = changes.body;
      was = baseBody;
      knownBody = mergeTyped(knownBody, was, typed);
      baseBody = typed;
      // (A new task isn't stored: it's the draft that gets this.)
      if (p.draft) changes.body = knownBody;
    }
    return p.onchange(pendingId, changes, was);
  }
  /**
   * A field left: saved, and it shows what the task has now, what came in while it was typed in
   * included (merged, for the description).
   */
  function left(field: 'title' | 'body') {
    flush();
    if (field === 'title') title = oneLine(knownTitle);
    else body = baseBody = knownBody;
  }
  /**
   * Ctrl/⌘+Enter in the title or description: saves and closes the task, or adds a new one (with
   * a title, or anything else written: qTu0DKlU). `again`: Shift+Enter in a new task's title, which
   * goes on to the next new task (QAot4uCi).
   */
  function finish(again = false) {
    flush();
    if (p.draft) {
      if (title.trim() || p.draftFilled) {
        if (p.onsubmit) p.onsubmit(again);
        else p.ondone?.();
      }
    } else (p.ondone ?? p.onclose)?.();
  }
  function queue(changes: { title?: string; body?: string }) {
    if (pendingId !== shownId) flush();
    pendingId = shownId;
    pending = { ...pending, ...changes };
    clearTimeout(timer);
    timer = setTimeout(flush, SAVE_DELAY_MS);
  }

  $effect(() => () => flush());
  // The page hidden or reloaded for an update before the debounce ran out.
  $effect(() => holdUnsaved(flush));
  return {
    get title() {
      return title;
    },
    set title(v) {
      title = v;
    },
    get body() {
      return body;
    },
    set body(v) {
      body = v;
    },
    get editing() {
      return editing;
    },
    /** The field being typed in; leaving one shows what the task has now. */
    set editing(v) {
      const was = editing;
      editing = v;
      if (was && was !== v) left(was);
    },
    /**
     * Before an action that rewrites the description (checklist mode): what's typed is saved, and
     * the description is what the task has now, what came in while it was typed in included.
     */
    settle() {
      left('body');
    },
    /** A description written here other than by typing (checklist mode): shown, and saved. */
    wrote(text: string) {
      body = baseBody = knownBody = text;
    },
    flush,
    finish,
    queue,
  };
}

export type EditBuffer = ReturnType<typeof createEditBuffer>;
