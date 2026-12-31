import { addedAs, type SyncEngine } from '@ensydo/kernel';

/** The IDs of the tasks a try to add was begun for (the newest last) */
const BEGUN = 'addsBegun';
const KEEP_BEGUN = 200;

/** (Marks that can't be read are none: they never hold up an add.) */
function idsOf(kept: string | undefined): string[] {
  try {
    const ids: unknown = JSON.parse(kept ?? '[]');
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * The ID of the task that's there from an earlier try to add it under `id` (its own, or the one it
 * has since a move to another list); undefined where there's none: then this counts as a try, so
 * call it right before adding. Only a second try looks for a moved one: that reads every record.
 */
export async function addedBefore(engine: SyncEngine, id: string): Promise<string | undefined> {
  if (await engine.storage.get(id)) return id;
  let again = false;
  await engine.storage.updateMeta(BEGUN, (kept) => {
    const begun = idsOf(kept);
    again = begun.includes(id);
    return again ? undefined : JSON.stringify([...begun, id].slice(-KEEP_BEGUN));
  });
  return again ? addedAs(engine, id) : undefined;
}
