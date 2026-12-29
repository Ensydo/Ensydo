import { type FilterFields } from '../schema';
import type { SyncEngine } from '../sync/engine';
export type FilterValues = Required<FilterFields>;
/** Adds a saved filter, in the personal space. Returns its ID. */
export declare function createFilter(
  engine: SyncEngine,
  values: Pick<FilterValues, 'name' | 'order' | 'rules'> & Partial<FilterValues>,
): Promise<string>;
/**
 * Changes a saved filter; removing one sets deletedAt. `was`: its fields as the screen that made the
 * changes had them: only what it changed since is written, a rule at a time.
 */
export declare const updateFilter: (
  engine: SyncEngine,
  id: string,
  changes: Partial<FilterValues>,
  was?: Partial<FilterValues>,
) => Promise<void>;
