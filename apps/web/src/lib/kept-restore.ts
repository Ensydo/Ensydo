import {
  createComment,
  mergeTyped,
  RecordTooLargeError,
  updateItem,
  type SyncEngine,
} from '@ensydo/kernel';
import type { SentAct, TextEdit, TypedDraft } from './kept-edits';
import { getSealedItem, setSealedItem } from './sealed-local';

/**
 * Writes what pages that went away hadn't stored (kept-edits.ts `restore`, which loads this only
 * when there's something kept), by the keys it's under. One that fails stays for the next start;
 * the others are written all the same.
 */
export async function restoreKept(
  keys: { drafts: string[]; sent: string[]; typed: string[] },
  engine: SyncEngine,
  putDraft?: PutDraft,
): Promise<void> {
  let failed: unknown;
  const attempt = async (write: Promise<void>) => {
    try {
      await write;
    } catch (err) {
      failed ??= err;
    }
  };
  // First: a comment that can't be added puts its text back over a draft emptied for it.
  if (putDraft) await attempt(restoreDrafts(keys.drafts, putDraft));
  for (const key of keys.sent) await attempt(restoreSent(key, engine, putDraft));
  for (const key of keys.typed) await attempt(restoreKey(key, engine));
  if (failed) throw failed;
}

type PutDraft = (typed: TypedDraft) => Promise<unknown>;

/** Of what several pages left, only the newest of each: one emptied later stays so. */
async function restoreDrafts(keys: string[], put: PutDraft) {
  const opened = keys.flatMap((key) => {
    const kept = getSealedItem(key);
    return kept === null ? [] : [{ key, drafts: JSON.parse(kept) as TypedDraft[] }];
  });
  const newest = new Map<string, TypedDraft>();
  for (const typed of opened.flatMap((o) => o.drafts))
    if (typed.at >= (newest.get(typed.key)?.at ?? 0)) newest.set(typed.key, typed);
  for (const typed of newest.values()) await put(typed);
  for (const { key } of opened) setSealedItem(key, null);
}

async function restoreSent(key: string, engine: SyncEngine, putDraft?: PutDraft) {
  const kept = getSealedItem(key);
  if (kept === null) return;
  const left: SentAct[] = [];
  let failed: unknown;
  for (const act of JSON.parse(kept) as SentAct[]) {
    const { id, ...comment } = act.comment;
    try {
      // Stored after all (also one deleted since), or its task is gone
      if (await engine.storage.get(id)) continue;
      if ((await engine.storage.get(act.id))?.payload?.type !== 'item') continue;
      await createComment(engine, act.id, { ...comment, id });
    } catch (err) {
      failed ??= err;
      // One too large never fits: its text goes back into the field, as in a page that's open.
      if (!(err instanceof RecordTooLargeError)) left.push(act);
      else await putDraft?.({ key: `comment:${act.id}`, draft: comment.body, at: Date.now() });
    }
  }
  setSealedItem(key, left.length ? JSON.stringify(left) : null);
  if (failed) throw failed;
}

/** The newest title typed over the one the task has `now` (or after one it has), or that */
function titleOf(now: string, edits: TextEdit[]): string {
  const at = edits.findLastIndex((e) => e.to === now || e.from === now);
  return at < 0 ? now : edits.at(-1)!.to;
}

/** How many lines two texts don't share, in their order */
function apart(a: string, b: string): number {
  const [x, y] = [a.split('\n'), b.split('\n')];
  let row = new Array<number>(y.length + 1).fill(0);
  for (const line of x) {
    const next = [0];
    for (const [i, other] of y.entries())
      next.push(line === other ? row[i]! + 1 : Math.max(row[i + 1]!, next[i]!));
    row = next;
  }
  return x.length + y.length - 2 * row.at(-1)!;
}

/** What `edits` of a description make of the one the task has `now`, some of them stored maybe */
function descriptionOf(now: string, edits: TextEdit[]): string {
  const at = edits.findLastIndex((e) => e.to === now || e.made === now);
  // From the last text they were typed over on, not from a failed edit before it.
  const run = edits.findLastIndex(
    (e, i) => i === 0 || ![edits[i - 1]!.to, edits[i - 1]!.made].includes(e.from),
  );
  // One text typed on, save after save, is one change; another once the field had been left.
  const typed: { from: string; to: string[] }[] = [];
  for (const [i, e] of edits.slice(at < 0 ? run : at + 1).entries()) {
    const last = typed.at(-1);
    if (i && last?.to.at(-1) === e.from) last.to.push(e.to);
    else typed.push({ from: e.from, to: [e.to] });
  }
  if (!typed.length) return now;
  // The newest that's stored: making its change again changes nothing, and what's there now is
  // nearer to it than to the others. One typed after another also needs what that one did: what
  // was added since the first is there, and what was taken out isn't.
  const first = typed[0]!.from;
  const lines = (text: string) => new Set(text.split('\n'));
  const [had, there] = [lines(first), lines(now)];
  let stored = { at: 0, text: first, away: apart(first, now) };
  for (const [at, { from, to }] of typed.entries())
    for (const text of to) {
      const away = apart(text, now);
      // As near as the first text says nothing: then all of it is made again.
      if (away > stored.away || (away === stored.away && stored.text === first)) continue;
      if (mergeTyped(now, from, text) !== now) continue;
      const has = lines(text);
      const did =
        [...has].every((l) => had.has(l) || there.has(l)) &&
        [...had].every((l) => has.has(l) || !there.has(l));
      if (!at || did) stored = { at, text, away };
    }
  return typed
    .slice(stored.at)
    .reduce((text, { from, to }, i) => mergeTyped(text, i ? from : stored.text, to.at(-1)!), now);
}

async function restoreKey(key: string, engine: SyncEngine) {
  const kept = getSealedItem(key);
  // Can't be opened now: left for a start that can, never dropped
  if (kept === null) return;
  const byField = new Map<string, TextEdit[]>();
  for (const e of JSON.parse(kept) as TextEdit[]) {
    const of = `${e.id}:${e.field}`;
    byField.set(of, [...(byField.get(of) ?? []), e]);
  }
  for (const [of, edits] of byField) {
    const { id, field } = edits[0]!;
    const payload = (await engine.storage.get(id))?.payload;
    if (payload?.type !== 'item') continue;
    const now = payload.fields[field] ?? '';
    const text = field === 'body' ? descriptionOf(now, edits) : titleOf(now, edits);
    if (text === now) continue;
    // Noted as what it's about to become: a start cut off here doesn't merge it in again.
    byField.set(of, [{ id, field, from: now, to: text }]);
    setSealedItem(key, JSON.stringify([...byField.values()].flat()));
    await updateItem(engine, id, { [field]: text });
  }
  setSealedItem(key, null);
}
