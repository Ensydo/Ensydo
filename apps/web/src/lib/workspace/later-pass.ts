/**
 * The records left out of the start's read (ZnGKmo13: history chunks, comments of tasks done
 * before the cold cutoff; DexieStorage.later), read in idle moments after the first screen, a few
 * ms at a time, into a map that the workspace's next read shows in one update
 * (lib/workspace/data.svelte.ts).
 */
import type { LocalRecord } from '@ensydo/core';

/** Records per database read */
export const LATER_PAGE = 100;
/** The longest a slice of the reading takes before the page gets its turn again */
export const LATER_SLICE_MS = 8;

export interface LaterPass {
  storage: {
    laterIds(): Promise<string[]>;
    getMany(ids: string[]): Promise<(LocalRecord | undefined)[]>;
  };
  /** In the view already (read at start, or by a read since): not read again, not replaced */
  has(id: string): boolean;
  /** Waits for an idle moment */
  idle(): Promise<void>;
  /** Still wanted: false stops the pass (a newer one, the page went) */
  live(): boolean;
  /** Where what was read goes; a read of the view since may take records out again */
  into: Map<string, LocalRecord>;
  page?: number;
  sliceMs?: number;
}

/**
 * Reads them all into `into`: the number of records it looked for, or null when stopped before
 * the end (what it read so far stays in `into`). Records gone meanwhile are left out.
 */
export async function readLater(o: LaterPass): Promise<number | null> {
  const page = o.page ?? LATER_PAGE;
  const sliceMs = o.sliceMs ?? LATER_SLICE_MS;
  await o.idle();
  if (!o.live()) return null;
  const ids = (await o.storage.laterIds()).filter((id) => !o.has(id));
  let at = 0;
  while (at < ids.length) {
    if (!o.live()) return null;
    const until = performance.now() + sliceMs;
    do {
      const got = await o.storage.getMany(ids.slice(at, (at += page)));
      if (!o.live()) return null;
      for (const rec of got) if (rec && !o.has(rec.id)) o.into.set(rec.id, rec);
    } while (at < ids.length && performance.now() < until);
    if (at < ids.length) await o.idle();
  }
  return o.live() ? ids.length : null;
}

/** Records of the later pass shown per read of the view: thousands at once are a long frame */
export const LATER_SHOWN = 500;

/**
 * Moves up to `max` records the later pass read (`read`) into the view (`view`), leaving out the
 * ones the view has already (a read since had them). Returns those that went in; what's left in
 * `read` waits for the next read (a0A0osC8: ~10k history chunks and comments on a phone were
 * one 150–300 ms frame).
 */
export function showLater(
  read: Map<string, LocalRecord>,
  view: Map<string, LocalRecord>,
  max = LATER_SHOWN,
): LocalRecord[] {
  const shown: LocalRecord[] = [];
  for (const [id, rec] of read) {
    if (shown.length >= max) break;
    read.delete(id);
    if (view.has(id)) continue;
    view.set(id, rec);
    shown.push(rec);
  }
  return shown;
}
