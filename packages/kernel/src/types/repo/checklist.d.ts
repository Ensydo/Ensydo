import type { SyncEngine } from '../sync/engine';
/**
 * One change to a task's checklist (the kernel half of the core's `checklist` Events, DR-2:
 * docs/decisions/2026-12-21-every-user-change-is-a-core-event.md). Lines are named by their ID.
 */
export type ChecklistChange =
  /** A new line after the open line `after` (none: after all); `line` its ID, when picked ahead
   * (then also an empty one: a line to type into). */
  | { op: 'add'; text: string; after?: string | null; line?: string | null }
  /** A line's box. */
  | { op: 'tick'; line: string; done: boolean }
  /** A line's text (a line break becomes a space). */
  | { op: 'edit'; line: string; text: string }
  /** An open line to place `to` among the open lines (counted without it). */
  | { op: 'move'; line: string; to: number }
  /** Deletes a line; `restore` is its Undo. */
  | { op: 'delete'; line: string }
  /** Puts a deleted line back. */
  | { op: 'restore'; line: string };
/**
 * Applies `change` to task `id`'s checklist: the line it wrote, or null when there was nothing to
 * do (the task or line is gone, an Add of nothing, a Move to where it is, the same text).
 */
export declare function changeChecklist(
  engine: SyncEngine,
  id: string,
  change: ChecklistChange,
  now?: number,
): Promise<string | null>;
/** A task's notes becoming a checklist, or its checklist going back to the end of its notes. */
export type ChecklistMode = {
  on: boolean;
  /** The notes as the editor has them, typed over `was` (none: the stored ones). */
  body?: string;
  was?: string;
  /** The IDs picked for the new lines, by what they say (others get new ones, lines it had before their old ones). */
  lines?: { id: string; text: string }[];
};
/**
 * Turns task `id`'s notes into a checklist or back, by what's stored rather than what the screen
 * shows; false when there was nothing to do (gone, that already, a note).
 */
export declare function setChecklistMode(
  engine: SyncEngine,
  id: string,
  mode: ChecklistMode,
  now?: number,
): Promise<boolean>;
