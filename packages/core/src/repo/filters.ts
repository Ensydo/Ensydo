/**
 * Saved filters.
 * Split out of repo.ts, which re-exports all of them.
 */
import { newId } from '../ids';
import { FIELD_DEFAULTS, PAYLOAD_SCHEMA, type FilterFields, type FilterPayload } from '../schema';
import type { SyncEngine } from '../sync/engine';
import { fresh, updateFields } from './write';

export type FilterValues = Required<FilterFields>;

/** Adds a saved filter, in the personal space. Returns its ID. */
export async function createFilter(
  engine: SyncEngine,
  values: Pick<FilterValues, 'name' | 'order' | 'rules'> & Partial<FilterValues>,
): Promise<string> {
  const id = await newId();
  const t = engine.now();
  const all: FilterValues = { icon: null, description: '', deletedAt: null, ...values };
  const payload: FilterPayload = {
    type: 'filter',
    schema: PAYLOAD_SCHEMA,
    ...fresh<FilterFields>(all, t, FIELD_DEFAULTS.filter),
  };
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, () => payload);
  return id;
}

/** Changes a saved filter; removing one sets deletedAt. */
export const updateFilter = (engine: SyncEngine, id: string, changes: Partial<FilterValues>) =>
  updateFields(engine, 'filter', id, changes);
