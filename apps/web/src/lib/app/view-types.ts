import { moveListLayouts, type SyncEngine, type ViewType } from '@ensydo/kernel';
import { viewTypesToMove } from '../workspace/notebooks';
import type { ListLooks } from '../workspace/list-looks';

/** Where Navigation keeps this device's looks (its PersistedState) */
export const LOOKS_KEY = 'ensydo:list-looks';
/**
 * Set once this device's view types from before were carried over: once per device, like the
 * looks they come from, by the first account that syncs here. The looks don't say whose they
 * were, so another account on this device carries none over (its lists still show them here).
 */
export const MOVED_KEY = 'ensydo:view-types-moved';

type Store = Pick<Storage, 'getItem' | 'setItem'>;
type Move = (engine: SyncEngine, layouts: Record<string, ViewType>) => Promise<string[]>;

/**
 * The view types this device chose before they synced (6zRmgfRH): carried over into the user's
 * own records once per device, after a sync (or, without an account, in its place), under an old stamp
 * (moveListLayouts: a pick made anywhere wins, a list that has one already keeps it). A device
 * that never chose one writes nothing. Whether anything was written.
 */
export async function moveViewTypes(
  engine: SyncEngine,
  store: Store = localStorage,
  move: Move = moveListLayouts,
): Promise<boolean> {
  if (store.getItem(MOVED_KEY)) return false;
  let looks: ListLooks = {};
  try {
    looks = (JSON.parse(store.getItem(LOOKS_KEY) ?? '{}') as ListLooks | null) ?? {};
  } catch {
    // Nothing readable kept: nothing to carry over.
  }
  const types = viewTypesToMove(looks);
  const wrote = Object.keys(types).length ? await move(engine, types) : [];
  store.setItem(MOVED_KEY, '1');
  return wrote.length > 0;
}
