import { addedAs, type SyncEngine } from '@ensydo/kernel';

/** The IDs of the tasks a try to add was begun for (the newest last) */
const BEGUN = 'addsBegun';
const KEEP_BEGUN = 200;

/**
 * The ID of the task that's there from an earlier try to add it under `id` (its own, or the one it
 * has since a move to another list); undefined where there's none: then this counts as a try, so
 * call it right before adding. Only a second try looks for a moved one: that reads every record.
 */
export async function addedBefore(engine: SyncEngine, id: string): Promise<string | undefined> {
  if (await engine.storage.get(id)) return id;
  const begun = JSON.parse((await engine.storage.getMeta(BEGUN)) ?? '[]') as string[];
  if (begun.includes(id)) return addedAs(engine, id);
  await engine.storage.setMeta(BEGUN, JSON.stringify([...begun, id].slice(-KEEP_BEGUN)));
}
