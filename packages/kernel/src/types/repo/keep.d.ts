import { KEEP_MAX_FILES, KEEP_MAX_NOTE_FILE } from '../../data/repo/keep';
export { KEEP_MAX_FILES, KEEP_MAX_NOTE_FILE };
import type { SyncEngine } from '../sync/engine';
/** What the shell read from a Google Takeout: the kernel has no zip. */
export interface KeepInput {
  /** The `.json` files that look like notes (`isKeepNote`), by their place in the zip */
  files: { name: string; text: string }[];
  /** Every other file of the zip, with the size the zip says */
  entries: { name: string; size?: number }[];
  /** The words to write: the list, the archived notes' list, and a note with only pictures */
  words: { list: string; archive: string; picture: string };
  /** The largest file that can be attached; left out when files can't be kept here */
  maxFileBytes?: number;
}
export type KeepLeftWhy =
  | 'trashed'
  | 'empty'
  | 'twice'
  | 'broken'
  | 'tooLong'
  | 'filesOff'
  | 'fileMissing'
  | 'fileTooBig'
  | 'labels'
  | 'colours'
  | 'formatting'
  | 'people'
  | 'reminders';
/** What doesn't come in for one reason: how many, and the first few by name */
export interface KeepLeft {
  why: KeepLeftWhy;
  count: number;
  names: string[];
}
/** What a file holds; `archived` and `pinned` are of the notes and checklists together */
export interface KeepPreview {
  notes: number;
  checklists: number;
  archived: number;
  pinned: number;
  labels: number;
  pictures: number;
  files: number;
  left: KeepLeft[];
}
/** A file the shell attaches after the import. */
export interface KeepAttach {
  item: string;
  list: string;
  /** Its place in the zip */
  entry: string;
  name: string;
  kind: string;
  /** Says which file it is, so none comes twice */
  addedAt: string;
}
export interface KeepMade {
  lists: number;
  /** The list to open afterwards: where the new notes went, else the last import's */
  list: string | null;
  notes: number;
  /** Notes that were here already */
  already: number;
  attach: KeepAttach[];
}
/** Whether a `.json` file may be a note of Google Keep's */
export declare function isKeepNote(text: string): boolean;
/** What a Takeout holds of Google Keep's notes, or null for nothing */
export declare function keepPreview(input: KeepInput): KeepPreview | null;
/**
 * Brings Google Keep's notes in: only adds, and a second time only what isn't here yet.
 * `progress` hears how many of how many notes are in.
 */
export declare function importKeep(
  engine: SyncEngine,
  input: KeepInput,
  progress?: (done: number, total: number) => void,
): Promise<KeepMade>;
