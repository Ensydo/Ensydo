import { PRUNED, TRASH_DAYS } from '../../data/repo/write';
export { PRUNED, TRASH_DAYS };
/**
 * Writing fields and entries: fresh HLC stamps, defaults left out, tombstones for pruned entries.
 * Split out of repo.ts, which re-exports all of them.
 */
import { type Stamped, type FieldPayload } from '../schema';
import type { SyncEngine } from '../sync/engine';
/** A new record's or entry's values, all stamped `t`; those at their default are left out. */
export declare function fresh<F extends object>(
  values: object,
  t: string,
  defaults: object,
): Stamped<F>;
/** A record with `asked` set (and what an item's change also sets: `editedBy`). */
export declare const withChanges: <P extends FieldPayload>(
  engine: SyncEngine,
  cur: P,
  asked: Record<string, unknown>,
  next: (previous: string) => string,
) => P;
/** `withChanges` by the user `me` (a personal space ID), without an engine (repo/shown.ts) */
export declare function changedBy<P extends FieldPayload>(
  me: string,
  cur: P,
  asked: Record<string, unknown>,
  next: (previous: string) => string,
): P;
/**
 * Changes entries of `checklist`, `attachments` (an item's or a comment's) or `checkins`, each
 * property with a fresh timestamp (unchanged values are skipped). A missing entry is created from `create` (null: it
 * can't be). Entries deleted more than TRASH_DAYS ago become tombstones (`prune`).
 */
export declare function updateEntries(
  engine: SyncEngine,
  id: string,
  field: 'checklist' | 'attachments' | 'checkins' | 'joined',
  changes: Record<string, Record<string, unknown>>,
  create: (change: Record<string, unknown>) => Record<string, unknown> | null,
  now: number,
): Promise<void>;
