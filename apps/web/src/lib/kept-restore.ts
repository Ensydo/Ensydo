import {
  addedAs,
  changeChecklist,
  completeItem,
  createComment,
  createItem,
  mergeTyped,
  orderAtEnd,
  RecordTooLargeError,
  setChecklistMode,
  trashTree,
  updateChecklist,
  updateItem,
  type Due,
  type ItemValues,
  type Payload,
  type SyncEngine,
  saveCommentEdit,
} from '@ensydo/kernel';
import {
  ACTS,
  DRAFTS,
  PREFIX,
  leaves,
  stampsOf,
  type Act,
  type Fields,
  type Left,
  type SavedDrafts,
  type TextEdit,
  type TypedDraft,
} from './kept-edits';
import { getSealedItem, setSealedItem } from './sealed-local';
import { hotListFromStorage } from './tasks';

/**
 * Writes what a page that went away hadn't stored (kept-edits.ts `restore`, which loads this only
 * when there's something kept).
 */

const sameDay = (a: Due | null | undefined, b: Due | null) =>
  a?.date === b?.date && (a?.time ?? null) === (b?.time ?? null);

/** Two values as they're stored (plain JSON; no value is null) */
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Writes what's kept under `keys`: drafts first (a new task added drops the one it was written as),
 * then the acts: a new task's text may have been typed over since.
 */
export async function restoreKept(
  keys: readonly string[],
  engine: SyncEngine,
  drafts?: SavedDrafts,
): Promise<void> {
  nowhere.set(engine, new Set());
  let failed: unknown;
  /** Tasks with an act that failed: what was done to them after it waits for it */
  const waiting = new Set<string>();
  const typed = keys.filter((k) => k.startsWith(DRAFTS));
  if (drafts && typed.length)
    await restoreDrafts(typed, drafts).catch((err: unknown) => (failed = err));
  for (const key of keys) {
    if (key.startsWith(DRAFTS)) continue;
    try {
      await (key.startsWith(ACTS) ? restoreActs : restoreKey)(key, engine, waiting, drafts);
    } catch (err) {
      // Stays for the next start; the other pages' are written all the same.
      failed ??= err;
    }
  }
  if (failed) throw failed;
}

/** Of what several pages left, only the newest of each: one emptied later stays so. */
async function restoreDrafts(keys: string[], drafts: SavedDrafts) {
  const opened = keys.flatMap((key) => {
    const kept = getSealedItem(key);
    return kept === null ? [] : [{ key, typed: JSON.parse(kept) as TypedDraft[] }];
  });
  const newest = new Map<string, TypedDraft>();
  for (const typed of opened.flatMap((o) => o.typed))
    if (typed.at >= (newest.get(typed.key)?.at ?? 0)) newest.set(typed.key, typed);
  for (const typed of newest.values()) await drafts.put(typed);
  for (const { key } of opened) setSealedItem(key, null);
}

/** Does the kept acts that weren't stored: each at most once, however often */
async function restoreActs(
  key: string,
  engine: SyncEngine,
  waiting: Set<string>,
  drafts?: SavedDrafts,
) {
  const kept = getSealedItem(key);
  if (kept === null) return;
  /** By task: what the acts before left in it (two quick ones, one lost) */
  const passed = new Map<string, Left[]>();
  /**
   * Only these stay for the next start (with the later ones to the same task): the others may
   * be undone or changed until then
   */
  const left: Act[] = [];
  let failed: unknown;
  for (const act of JSON.parse(kept) as Act[]) {
    const own = [...(passed.get(act.id) ?? []), ...(act.own ?? [])];
    // (An edit of a comment that's there needs nothing of its task's.)
    const edit = act.op === 'comment-edit';
    if (waiting.has(act.id) && !(edit && (await engine.storage.get(act.comment.id)))) {
      left.push({ ...act, own });
      continue;
    }
    try {
      const saved = act.op === 'new' && act.drafted;
      const there = async () => !!(await recordOf(engine, act.id));
      // Its files are only in what was saved of it: that opens as the next new task, whole.
      if (saved && act.files && (await drafts?.hasFiles(...saved)) && !(await there())) continue;
      passed.set(act.id, [
        ...own,
        ...(await redo(act, engine, own, () => typedBefore(key, act.id), drafts)),
      ]);
      // (Not added, its list gone: what was saved is all there is of it.)
      if (saved && !act.files && (await there())) await drafts?.drop(...saved);
    } catch (err) {
      failed ??= err;
      // (One too large never fits: not tried again at every start.)
      if (err instanceof RecordTooLargeError) {
        // A comment's text goes back into the field, as in a page that's open: not over what was
        // written there since (`at`).
        if (act.op === 'comment') {
          const { body, createdAt } = act.comment;
          await drafts?.put({ key: `comment:${act.id}`, draft: body, at: Date.parse(createdAt) });
        }
        continue;
      }
      // Opens again as the edit it was (its row in `drafts`), and may be cancelled there.
      if (edit) continue;
      left.push({ ...act, own });
      waiting.add(act.id);
    }
  }
  setSealedItem(key, left.length ? JSON.stringify(left) : null);
  if (failed) throw failed;
}

/** Fields a move to another list sets anew: changes made to them before it don't apply there */
const PLACE = new Set(['section', 'parent', 'order', 'assignee', 'assignedBy']);

/** Tasks this restore found neither under their ID nor moved: finding that out reads every record */
const nowhere = new WeakMap<SyncEngine, Set<string>>();

/** The task `id`, or the one it was moved to since (what's written to `id` goes there too) */
async function recordOf(engine: SyncEngine, id: string) {
  const there = await engine.storage.get(id);
  if (there || nowhere.get(engine)?.has(id)) return there;
  const here = await addedAs(engine, id);
  if (here === undefined) nowhere.get(engine)?.add(id);
  return here === undefined ? undefined : engine.storage.get(here);
}

/**
 * `own`: what the acts before it left in the task. Returns what this one left there, now or
 * before the page went (nothing where it was changed since).
 */
async function redo(
  act: Act,
  engine: SyncEngine,
  own: readonly Left[],
  typed: () => Typed,
  drafts?: SavedDrafts,
): Promise<Left[]> {
  const record = await recordOf(engine, act.id);
  const payload = record?.payload;
  if (act.op === 'new' && !record) {
    await addKept(act, engine);
    return leaves(act);
  }
  if (act.op === 'comment') {
    await sendKept(act, engine, record?.id === act.id && payload?.type === 'item');
    return [];
  }
  if (payload?.type !== 'item') return [];
  if (act.op === 'comment-edit') {
    const { id, was, body, editedAt } = act.comment;
    const comment = (await engine.storage.get(id))?.payload;
    if (comment?.type !== 'comment' || comment.fields.deletedAt) return [];
    // Edited since (another device): that text stays, and this one opens as the edit it was.
    if (![was, body].includes(comment.fields.body)) return [];
    if (comment.fields.body !== body)
      await saveCommentEdit(engine, { id }, body, undefined, editedAt);
    await drafts?.put({ key: act.draft, draft: null, at: Date.parse(editedAt) });
    return [];
  }
  const now = payload.fields;
  /** Whether a field is as it was before the act, or as one before it left it */
  const untouched = (field: string) => {
    const value = (now as Fields)[field];
    if (own.some(([f, ...v]) => f === field && (!v.length || same(v[0], value)))) return true;
    return !act.since || stampsOf(payload, [field])[field] === act.since[field];
  };
  if (act.op === 'mode') return redoMode(act, engine, now, untouched('checklistMode'), typed());
  // In the trash: an Undo that brings it back, and what was typed in its checklist, which stays
  // with it as its title and notes do.
  const kept = act.op === 'set' ? 'deletedAt' in act.to : act.op === 'new' || act.op === 'line';
  if (now.deletedAt && !kept) return act.op === 'trash' ? leaves(act) : [];
  if (act.op === 'new') {
    // Added by a version that wrote the checklist after the task, and cut off in between.
    const missing = Object.entries(act.checklist ?? {}).filter(([l]) => !now.checklist?.[l]);
    if (missing.length) await updateChecklist(engine, act.id, Object.fromEntries(missing));
    return leaves(act);
  }
  if (act.op === 'trash') {
    if (!untouched('deletedAt')) return [];
    await trashTree(engine, act.id);
    return leaves(act);
  }
  if (act.op === 'done') {
    // Done already, or a repeating one that has moved on: stored after all.
    if (now.completedAt || (now.repeat && !sameDay(now.start, act.start))) return leaves(act);
    if (!untouched('completedAt') || (now.repeat && !untouched('start'))) return [];
    await completeItem(engine, act.id, new Date(act.at));
    return leaves(act);
  }
  if (act.op === 'set') {
    const is = (field: string, to: unknown) => same((now as Fields)[field], to);
    // Where it was moved on, its old place there means nothing, nor does opening it for a section.
    const moved = record!.id !== act.id;
    const placed = (f: string) =>
      PLACE.has(f) || (f === 'completedAt' && act.to.completedAt === null && 'section' in act.to);
    const left = Object.entries(act.to).filter(
      ([f, to]) => !(moved && placed(f)) && (is(f, to) || untouched(f)),
    );
    const changes = left.filter(([f, to]) => !is(f, to));
    if (changes.length) await updateItem(engine, act.id, Object.fromEntries(changes));
    return left;
  }
  const { change, was } = act;
  const entry = now.checklist?.[change.line!];
  const line = entry?.fields;
  if (change.op === 'add' && line) return leaves(act);
  // (A line of a checklist that became text is deleted: what's typed in it goes into the notes.)
  const asText = change.op === 'edit' && !now.checklistMode;
  if (change.op !== 'add' && (!line || (line.deletedAt && !asText))) return [];
  // Edited since (another device): that text stays, as a title does.
  const mine = own.flatMap(([f, text]) => (f === `line ${change.line!}` ? [text] : []));
  if (change.op === 'edit' && was !== undefined && ![was, ...mine].includes(line!.text))
    return line!.text === change.text ? leaves(act) : [];
  if (change.op === 'tick') {
    if (!!line!.done === change.done) return leaves(act);
    const known = own.some(([f]) => f === `done ${change.line!}` || f === 'checklist');
    if (!known && act.since && stampsOf(entry!, ['done']).done !== act.since.done) return [];
  }
  await changeChecklist(engine, act.id, change);
  return leaves(act);
}

/** The descriptions kept with the acts under a key, of one task */
interface Typed {
  edits: TextEdit[];
  /** Keeps `next` in place of the first `n` of them */
  put(n: number, next: TextEdit[]): void;
}

function typedBefore(actsKey: string, id: string): Typed {
  const key = PREFIX + actsKey.slice(ACTS.length);
  const all = JSON.parse(getSealedItem(key) ?? '[]') as TextEdit[];
  const edits = all.filter((e) => e.id === id && e.field === 'body');
  const put = (n: number, next: TextEdit[]) => {
    const gone = new Set(edits.slice(0, n));
    const rest = all.flatMap((e) => (e === edits[n - 1] ? next : gone.has(e) ? [] : [e]));
    setSealedItem(key, rest.length ? JSON.stringify(rest) : null);
  };
  return { edits, put };
}

/**
 * Makes the notes a checklist (or the checklist notes) again, with what was typed in them before:
 * that isn't stored yet either, and what was typed after it says nothing of the lines it took out.
 */
async function redoMode(
  act: Extract<Act, { op: 'mode' }>,
  engine: SyncEngine,
  now: Partial<ItemValues>,
  untouched: boolean,
  { edits, put }: Typed,
): Promise<Left[]> {
  const { on, body, lines = [] } = act.mode;
  const n = edits.findLastIndex((e) => e.to === body || e.made === body) + 1;
  const already = !!now.checklistMode === on;
  // Stored after all, and with it what was typed before: in the notes again, it was there twice.
  // (Also when it was turned off since: its lines stay, deleted.)
  const itself = on && lines.some((l) => now.checklist?.[l.id]);
  const had = now.body ?? '';
  const text = n && !itself ? descriptionOf(had, edits.slice(0, n)) : had;
  // (As in `restoreKey`, for a start cut off here.)
  if (text !== had) put(n, [{ id: act.id, field: 'body', from: had, to: text, made: body }]);
  const does = !already && untouched && !now.deletedAt;
  if (does) await setChecklistMode(engine, act.id, { on, body: text, was: had, lines });
  // On already, perhaps by this: the kernel tells, and writes what was typed if not.
  else if (text !== had && on && already)
    await setChecklistMode(engine, act.id, { on, body: text, was: had, lines });
  else if (text !== had) await updateItem(engine, act.id, { body: text });
  if (n) put(n, []);
  return does || already ? leaves(act) : [];
}

/** `here`: its task has the ID it had, so wasn't moved to another list since */
async function sendKept(act: Extract<Act, { op: 'comment' }>, engine: SyncEngine, here: boolean) {
  const { id, ...comment } = act.comment;
  if (await engine.storage.get(id)) return;
  // Stored after all, and moved along with its task: a copy under a new ID.
  const copied = ({ payload: p }: { payload: Payload | null }) =>
    p?.type === 'comment' &&
    p.fields.author === comment.author &&
    p.fields.createdAt === comment.createdAt &&
    p.fields.body === comment.body;
  if (!here && (await engine.storage.all()).some(copied)) return;
  try {
    await createComment(engine, act.id, { ...comment, id });
  } catch (err) {
    // (Its task is gone for good.)
    if (!(err instanceof Error && err.message.startsWith('No item '))) throw err;
  }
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

async function restoreKey(key: string, engine: SyncEngine, waiting: Set<string>) {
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
    const payload = (await recordOf(engine, id))?.payload;
    if (payload?.type !== 'item') {
      // Not added yet, that failed: its text goes in after it.
      if (!waiting.has(id)) byField.delete(of);
      continue;
    }
    const now = payload.fields[field] ?? '';
    const text = field === 'body' ? descriptionOf(now, edits) : titleOf(now, edits);
    if (text === now) {
      byField.delete(of);
      continue;
    }
    // Noted as what it's about to become: a start cut off here doesn't merge it in again.
    byField.set(of, [{ id, field, from: now, to: text }]);
    setSealedItem(key, JSON.stringify([...byField.values()].flat()));
    await updateItem(engine, id, { [field]: text });
    byField.delete(of);
  }
  const rest = [...byField.values()].flat();
  setSealedItem(key, rest.length ? JSON.stringify(rest) : null);
}

async function addKept(act: Extract<Act, { op: 'new' }>, engine: SyncEngine) {
  const list = await hotListFromStorage(engine.storage, act.list);
  // (Gone meanwhile, on another device: nowhere to put it.)
  if (!list) return;
  const order = act.values.order ?? orderAtEnd(list, act.values.section ?? null);
  await createItem(engine, act.list, { ...act.values, order }, act.id, act.checklist);
}
