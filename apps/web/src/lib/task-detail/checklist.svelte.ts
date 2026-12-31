import { m } from '#lib/i18n.js';
import { tick } from 'svelte';
import {
  newId,
  ordersBetween,
  type ChecklistChange,
  type ChecklistItem,
  type ChecklistValues,
} from '@ensydo/kernel';
import { joinChecklist, splitChecklist, withChanges } from '#lib/checklist.js';
import { undoable } from '#lib/undo.js';
import type { DetailProps } from './props.js';
import type { DetailState } from './state.svelte.js';
import type { EditBuffer } from './edit-buffer.svelte.js';

/**
 * Checklist mode: the description's checkbox lines ("- [ ] milk") become the checklist. Back
 * to text, the checklist goes to the end of the description the same way, so nothing is lost.
 */
export function checklistMode(p: DetailProps, d: DetailState, edit: EditBuffer) {
  /**
   * The checklist modes asked for whose writes the view hasn't shown yet, the oldest first, and
   * the descriptions written since the first of them. Toggled again before the view had the last
   * one (off and on at once), it went by the view's old mode and turned it off twice (A2UeaoMz).
   * One goes only when the view changes to it, not when the view merely equals the newest: off
   * and on again, the view still on from before (the off not in yet) looked as if the on had
   * landed, and the next toggle went by it and made the lines into a checklist a second time; and
   * the off's description, coming in after the on had emptied it, showed the lines again
   * (Z8eNLuTu).
   */
  let askedMode: { id: string; modes: boolean[]; bodies: string[] } | null = null;
  let viewMode: { id: string; on: boolean } | null = null;
  $effect(() => {
    const [id, on] = [p.task.id, p.task.checklistMode];
    const changed = viewMode?.id === id && viewMode.on !== on;
    viewMode = { id, on };
    if (!askedMode) return;
    if (askedMode.id !== id) askedMode = null;
    else if (changed) {
      // In up to this one: writes that came in together skip the ones between.
      const n = askedMode.modes.indexOf(on) + 1;
      askedMode.modes.splice(0, n);
      if (!askedMode.modes.length) askedMode = null;
    }
  });
  /** An earlier toggle's description coming in after a later toggle's: not shown again. */
  const stale = (text: string) =>
    askedMode?.id === p.task.id &&
    askedMode.bodies.includes(text) &&
    askedMode.bodies.at(-1) !== text;

  async function toggleChecklist() {
    edit.settle();
    const id = p.task.id;
    // What the new description is made from: lines that came in since stay in the write (xPVCgqqw).
    const was = edit.body;
    const asked =
      askedMode?.id === id ? askedMode : { modes: [] as boolean[], bodies: [] as string[] };
    const on = asked.modes.at(-1) ?? p.task.checklistMode;
    const ask = (text: string) =>
      (askedMode = { id, modes: [...asked.modes, !on], bodies: [...asked.bodies, text] });
    if (on) {
      // The line just typed or added (written as the toggle took the focus) may not be in
      // the view yet.
      const lines = withChanges(p.task.checklist, unseen.id === id ? unseen.changes : {});
      const text = joinChecklist(was, lines);
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a value to write, not state
      const now = new Date().toISOString();
      ask(text);
      setMode(
        id,
        false,
        was,
        text,
        Object.fromEntries(lines.map((i) => [i.id, { deletedAt: now }])),
      );
      edit.wrote(text);
      return;
    }
    const split = splitChecklist(was);
    ask(split.body);
    const last = p.task.checklist.at(-1)?.order ?? null;
    const orders = ordersBetween(last, null, split.items.length);
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a value to write, not state
    const now = new Date().toISOString();
    const changes: Record<string, Partial<ChecklistValues>> = {};
    for (const [i, item] of split.items.entries())
      changes[await newId()] = { text: item.text, done: item.done ? now : null, order: orders[i]! };
    setMode(id, true, was, split.body, changes);
    // Another task shown by now: its own description stays. The details may also be closed (it's
    // written all the same): the task is gone from the props then (AfgZ1ESQ).
    const shown = () => (p.task as DetailProps['task'] | undefined)?.id === id;
    if (shown()) edit.wrote(split.body);
    // Straight to writing the next line.
    await tick();
    if (!shown()) return;
    const add = d.root?.querySelector<HTMLTextAreaElement>('[data-testid=checklist-add]');
    add?.focus();
    // The first checklist: what it is, and when a subtask fits better (Qa09AQO3).
    d.explain('checklist', add ?? null);
  }

  function deleteLine(item: { id: string }) {
    const id = p.task.id;
    const line = item.id;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a value to write, not state
    changeLine(id, { op: 'delete', line }, { [line]: { deletedAt: new Date().toISOString() } });
    undoable(
      m.toast_checklist_deleted(),
      () => changeLine(id, { op: 'restore', line }, { [line]: { deletedAt: null } }),
      { short: m.undo_item_deleted() },
    );
  }

  /**
   * Checklist changes written but maybe not back through the view yet, so turning the
   * checklist off right after typing a line doesn't lose it.
   */
  let unseen: {
    id: string;
    changes: Record<string, Partial<ChecklistValues>>;
    /** Where the lines were before. */
    orders: Record<string, string | undefined>;
    /** Those made of the notes' boxes: one the checklist had before gets its old ID instead. */
    boxes?: string[];
  } = { id: '', changes: {}, orders: {} };
  function note(id: string, changes: Record<string, Partial<ChecklistValues>>) {
    if (unseen.id !== id) unseen = { id, changes: {}, orders: {} };
    // (A line is also written as the details close; the task may be gone from the props by then.)
    const shown = (p.task as DetailProps['task'] | undefined)?.checklist ?? [];
    for (const [line, c] of Object.entries(changes)) {
      unseen.changes[line] = { ...unseen.changes[line], ...c };
      unseen.orders[line] = shown.find((i) => i.id === line)?.order;
    }
  }
  /**
   * Whether the view's line has a change. The core stamps a tick and places a line itself, so
   * those needn't be the values written here: ticked or not, and no longer where it was. (Waiting
   * for the exact ones kept a change for good, and it came back over another device's newer one.)
   */
  function has(now: ChecklistItem, line: string, c: Partial<ChecklistValues>) {
    return (
      (c.text === undefined || now.text === c.text) &&
      (c.done === undefined || !now.done === !c.done) &&
      (c.order === undefined || now.order === c.order || now.order !== unseen.orders[line])
    );
  }
  function editLines(id: string, changes: Record<string, Partial<ChecklistValues>>) {
    note(id, changes);
    p.onchecklist(id, changes);
  }
  /**
   * One change to a line: the core's Event for a saved task (DR-2), the lines it changes for a
   * draft's; either way kept as not seen yet, as `editLines` does. A saved task's ends once it's
   * back in the view.
   */
  function changeLine(
    id: string,
    change: ChecklistChange,
    lines: Record<string, Partial<ChecklistValues>>,
  ): Promise<unknown> | undefined {
    if (!p.onchecklistchange) return void editLines(id, lines);
    note(id, lines);
    return p.onchecklistchange(id, change);
  }
  /**
   * The mode set, with the notes that go with it and what becomes of the lines: the core's Event for
   * a saved task, which goes by the lines that are stored. One that another device just added or
   * changed may not be in the view yet: made from the view, it was left out of the notes (eSh4AABt).
   */
  function setMode(
    id: string,
    on: boolean,
    was: string,
    text: string,
    lines: Record<string, Partial<ChecklistValues>>,
  ) {
    if (!p.onchecklistmode) {
      if (Object.keys(lines).length) editLines(id, lines);
      p.onchange(id, { body: text, checklistMode: on }, was);
      return;
    }
    note(id, lines);
    if (on) unseen.boxes = Object.keys(lines);
    const picked = Object.entries(lines).map(([line, c]) => ({ id: line, text: c.text ?? '' }));
    p.onchecklistmode(id, { on, body: was, was, ...(on ? { lines: picked } : {}) }, text);
  }
  // What the view shows is the view's again (its newer remote edits win).
  $effect(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- read once, not state
    const lines = new Map(p.task.checklist.map((i) => [i.id, i]));
    const on = p.task.checklistMode;
    if (unseen.id !== p.task.id) return;
    for (const [line, c] of Object.entries(unseen.changes)) {
      // Turned into text on another device: a line typed since went into the notes (the kernel's
      // changeChecklist), so it's not added to them again by turning this off later.
      if (!on && !askedMode && !c.deletedAt) {
        delete unseen.changes[line];
        continue;
      }
      const now = lines.get(line);
      // As many lines as boxes: it's one of them, under its old ID. (The view has the mode before
      // it's stored, the lines only with it.)
      const boxes = unseen.boxes ?? [];
      if (on && !askedMode && !now && boxes.includes(line) && lines.size >= boxes.length) {
        delete unseen.changes[line];
        continue;
      }
      if (c.deletedAt ? !now : now && has(now, line, c)) delete unseen.changes[line];
    }
  });
  return {
    stale,
    toggleChecklist,
    deleteLine,
    editLines,
    changeLine,
  };
}

export type ChecklistMode = ReturnType<typeof checklistMode>;
