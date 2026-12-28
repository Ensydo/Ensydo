import type { LocalRecord, SpaceInfo } from '@ensydo/kernel';
import { localDate } from '../dates';
import { getLocale } from '../i18n';
import { native } from './bridge';
import { buildSnapshot } from './snapshot';

/**
 * Hands the extension what its popup shows (today's tasks, the lists, saved links); `spaces` (the
 * last sync's) tell the user's own lists from those shared with them, for the lists' areas.
 *
 * Once per change: an edit asks for it shortly after (snapshotSoon) and again after the sync it
 * starts, which stores the records it sent anew (same contents, new objects). The same contents,
 * settings and day as the last one written here, a little while ago: nothing to do (d9VL1pbI).
 */
export async function writeSnapshot(
  records: LocalRecord[],
  spaces: SpaceInfo[],
  now = Date.now(),
): Promise<void> {
  const key = JSON.stringify([getLocale(), localDate(new Date(now)), spaces]);
  if (last && last.key === key && now - last.at < FRESH_MS && sameRecords(last.records, records))
    return;
  last = null;
  await native.setSnapshot(buildSnapshot(records, { spaces, now }));
  last = { key, at: now, records: new Map(records.filter(read).map((r) => [r.id, r])) };
}

/** The last snapshot written from this page: its settings, when, and the records it was from */
let last: { key: string; at: number; records: Map<string, LocalRecord> } | null = null;
/** Written again after this long anyway (what's due moves on with the clock) */
const FRESH_MS = 5 * 60_000;

/** What buildSnapshot reads; not the history a sync stores anew (log records) */
const READ = new Set(['item', 'list', 'placement']);
const read = (r: LocalRecord) => READ.has(r.payload?.type ?? '');

/** The same records with the same contents (most the very same objects: the view keeps those) */
function sameRecords(before: Map<string, LocalRecord>, records: LocalRecord[]): boolean {
  let n = 0;
  for (const r of records) {
    if (!read(r)) {
      if (before.has(r.id)) return false;
      continue;
    }
    n++;
    const b = before.get(r.id);
    if (b === r) continue;
    if (!b || b.spaceId !== r.spaceId || JSON.stringify(b.payload) !== JSON.stringify(r.payload))
      return false;
  }
  return n === before.size;
}
