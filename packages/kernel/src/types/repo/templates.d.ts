import { type TemplateContent, type TemplateFields } from '../schema';
import type { SyncEngine } from '../sync/engine';
export type TemplateValues = Required<TemplateFields>;
/** Adds a list template, in the personal space. Returns its ID. */
export declare function createTemplate(
  engine: SyncEngine,
  values: Pick<TemplateValues, 'name' | 'order' | 'content'> & Partial<TemplateValues>,
): Promise<string>;
/** Changes a template (renames it, or removes it with `deletedAt`). */
export declare const updateTemplate: (
  engine: SyncEngine,
  id: string,
  changes: Partial<TemplateValues>,
) => Promise<void>;
/**
 * A list as a template: its look, sections and open tasks and notes (completed and trashed ones
 * stay behind; a subtask of one that stays behind goes to the top). Dates are kept as they are,
 * with today as the day they're relative to.
 */
export declare function listContent(
  engine: SyncEngine,
  listId: string,
  today?: string,
): Promise<TemplateContent>;
/**
 * Makes a new list from a template's content (or a list's, to duplicate it): its sections, then
 * its tasks, parents before their subtasks, with the dates moved by as many days as lie between
 * the content's `base` and `today`. Returns the new list's ID.
 */
export declare function createListFrom(
  engine: SyncEngine,
  values: {
    name: string;
    order: string;
    icon?: string | null;
  },
  content: TemplateContent,
  today?: string,
): Promise<string>;
/** What a list's copy got (open tasks) and what stayed in the original, as counts. */
export interface DuplicateSummary {
  copied: number;
  done: number;
  comments: number;
  files: number;
  assigned: number;
}
/**
 * Duplicates a list as `name`: a new one with its look, the view type picked for it, sections and open
 * tasks, right after it (the Inbox's copy goes at the end). Returns the copy's ID and what was copied and left behind (done tasks,
 * comments, files, assignees).
 */
export declare function duplicateList(
  engine: SyncEngine,
  listId: string,
  name: string,
): Promise<{
  id: string;
  summary: DuplicateSummary;
}>;
