import { OWN_EDIT_FIELDS, OWN_EDIT_LIVE_MS } from '../data/own-edits';
export { OWN_EDIT_FIELDS, OWN_EDIT_LIVE_MS };
import type { HistoryKind } from './history';
import type { Received } from './sync/engine';
/** One thing that changed, in the history's terms (lib/history.ts on the web describes it) */
export interface OwnChange {
  kind: HistoryKind;
  /** edited and assigned: which field, with its values before and after */
  field?: string;
  old?: unknown;
  new?: unknown;
  /** moved: the list it went to */
  to?: string;
}
export interface OwnEdit {
  /** The device it was made on (its ID, as in the view's `devices`) */
  device: string;
  listId: string;
  itemId: string;
  /** When it was made there (ms) */
  at: number;
  changes: OwnChange[];
}
/**
 * The edits in records a sync brought in that one of the user's other devices (`devices`, not
 * `here`) made within `liveMs` of `now`, and not before `since` (ms; when the app opened here: what
 * a first sync brings in is catch-up, however new). One per record, its newest change's device
 * and time.
 */
export declare function ownEditsFrom(
  received: Received[],
  devices: ReadonlyMap<string, string>,
  here: string,
  now?: number,
  liveMs?: number,
  since?: number,
): OwnEdit[];
/**
 * Edits folded together (edits a few seconds apart are one card): by task, in the order they
 * first came, each field's first value before and last after. A change undone in the meantime
 * (Fri → Tue → Fri) is left out; a task's last device and time count.
 */
export declare function foldOwnEdits(edits: OwnEdit[]): OwnEdit[];
