/**
 * Completing and skipping a repeating task: the next occurrence.
 * Split out of repo.ts, which re-exports all of them.
 */
import { occurrenceRecordId } from '../keys';
import { oldDerivedIds } from '../legacy-labels';
import {
  FIELD_DEFAULTS,
  PAYLOAD_SCHEMA,
  type Due,
  type RepeatRule,
  type ItemFields,
  type ItemPayload,
} from '../schema';
import { setEntry, setFields, timeOf } from '../merge';
import { advance, advancePast, joinRepeat, splitRepeat } from '../repeat';
import type { SyncEngine } from '../sync/engine';
import { keyIdFor, fresh, withChanges } from './write';
import { updateItem, authored, splitEnd } from './items';
import { purgeItems } from './trash';
import { currentDate } from '../host';

/** A date some days later (or earlier), as YYYY-MM-DD */
const shiftDay = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);

const localDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Marks a task done. A repeating task with a due date moves to its next occurrence instead, and
 * a completed copy (without the rule and reminders) stays behind as the record of this one.
 * Returns the copy's ID for a repeating task, else null. A task whose repeat is paused or has
 * ended (last count, next date past `until`) is completed for good, rule kept. `cancelled`: closed
 * as "Won't do" instead (a repeating one leaves a won't-do copy of this occurrence behind).
 */
export async function completeItem(
  engine: SyncEngine,
  id: string,
  now = currentDate(),
  cancelled = false,
): Promise<string | null> {
  const record = await engine.storage.get(id);
  if (record?.payload?.type !== 'item') throw new Error(`No item ${id}`);
  const f = record.payload.fields;
  const completedAt = now.toISOString();
  const on = movesOn(f, now);
  if (!on) {
    await updateItem(engine, id, doneChanges(now, cancelled));
    return null;
  }
  const { start, step } = on;
  // The copy's ID is the occurrence's, so completions on two devices make one record. The copy,
  // the move on and the unchecked checklist are one write, so a crash can't leave a copy behind
  // a task that hasn't moved on (completed again, that made a second copy).
  const due = timeOf(record.payload, 'start');
  // (Or the one from todo's label, where this device has it already: completed before the rename to Ensydo.)
  const old = await oldDerivedIds.occurrence(id, start.date, due);
  const copy = (await engine.storage.get(old))
    ? old
    : await occurrenceRecordId(id, start.date, due);
  const keyId = await keyIdFor(engine, record.spaceId);
  const values = authored(engine, {
    kind: f.kind,
    title: f.title,
    body: f.body,
    order: f.order,
    completedAt,
    ...(cancelled ? { cancelled } : {}),
    start,
    deadline: f.deadline,
    priority: f.priority,
    tags: f.tags,
    section: f.section,
    assignee: f.assignee,
    // The record of this occurrence: made and assigned as the task was, completed by this user.
    createdBy: f.createdBy ?? null,
    assignedBy: f.assignedBy ?? null,
    checklistMode: f.checklistMode,
    checklist: f.checklist,
  });
  const next = engine.editClock();
  const spaceId = record.spaceId;
  await engine.writeMany(
    [
      { spaceId, id: copy, keyId },
      { spaceId, id, keyId },
    ],
    (cur, ref) => {
      if (ref.id === copy)
        // Already there: another device's completion of this occurrence, merged one way or another.
        return (
          cur ?? {
            type: 'item',
            schema: PAYLOAD_SCHEMA,
            ...fresh<ItemFields>(values, next(''), FIELD_DEFAULTS.item),
          }
        );
      if (cur?.type !== 'item') throw new Error(`No item ${id}`);
      return toNext(engine, cur, start, step, next);
    },
  );
  return copy;
}

type Step = { date: string; repeat: RepeatRule };

/** Where a task completed at `now` moves on to (a repeating one with a date); null: done for good */
function movesOn(f: ItemFields, now: Date): { start: Due; step: Step } | null {
  const start = f.start ?? null;
  const repeat = joinRepeat(f.repeat, f.repeatEnd);
  const step = start && repeat ? advancePast(start, repeat, now) : null;
  return start && step ? { start, step } : null;
}

/** A task closed for good at `now`: done, or Won't do */
const doneChanges = (now: Date, cancelled: boolean) => ({
  completedAt: now.toISOString(),
  ...(cancelled ? { cancelled } : {}),
});

/**
 * What completing a task at `now` changes on the task itself (completeItem), for its fields as
 * they are: done (or Won't do), or a repeating one moved on to its next occurrence (`copy`: then a
 * completed copy of this occurrence is made too, which isn't among these). For showing it before
 * it's stored (repo/shown.ts).
 */
export function completeChanges(
  fields: ItemFields,
  now: Date,
  cancelled = false,
): { changes: Record<string, unknown>; copy: boolean } {
  const on = movesOn(fields, now);
  return on
    ? { changes: nextChanges(fields, on.start, on.step, (t) => t), copy: true }
    : { changes: doneChanges(now, cancelled), copy: false };
}

/** What skipping this occurrence at `now` changes (skipItem); null: nothing, there's no next one */
export function skipChanges(fields: ItemFields, now: Date): Record<string, unknown> | null {
  const step = skipStep(fields, now);
  return step && nextChanges(fields, step.start, step.step, (t) => t);
}

function skipStep(f: ItemFields, now: Date): { start: Due; step: Step } | null {
  const start = f.start ?? null;
  const repeat = joinRepeat(f.repeat, f.repeatEnd);
  const step = start && repeat ? advance(start.date, repeat, localDay(now)) : null;
  return start && step ? { start, step } : null;
}

/**
 * The changes that take a task to its next occurrence: the start date (and the deadline, keeping
 * its distance) and the rule moved on, its checklist unchecked (stamped by `next`).
 */
function nextChanges(
  f: ItemFields,
  start: Due,
  step: Step,
  next: (previous: string) => string,
): Record<string, unknown> {
  const deadline = f.deadline ?? null;
  const days = Math.round((Date.parse(step.date) - Date.parse(start.date)) / 86_400_000);
  // The rule itself only when its day of month comes or goes (see advance), so most moves leave
  // it alone. Outside splitEnd, which would also write the end.
  const rule = splitRepeat(step.repeat).repeat;
  // The next occurrence starts with its checklist unchecked.
  const checklist = f.checklist ?? {};
  const checked = Object.entries(checklist).filter(([, l]) => l.fields.done);
  return {
    ...splitEnd({
      start: { ...start, date: step.date },
      ...(deadline ? { deadline: { ...deadline, date: shiftDay(deadline.date, days) } } : {}),
      ...(step.repeat.left !== undefined ? { repeatEnd: splitRepeat(step.repeat).repeatEnd } : {}),
      snoozedUntil: null,
      // Moved on once more: a stale device's move from an earlier occurrence loses to this one.
      occurrence: (f.occurrence ?? 0) + 1,
    }),
    ...(rule && rule.day !== f.repeat?.day ? { repeat: rule } : {}),
    ...(checked.length
      ? {
          checklist: {
            ...checklist,
            ...Object.fromEntries(
              checked.map(([lineId, l]) => [lineId, setEntry(l, { done: null }, next)]),
            ),
          },
        }
      : {}),
  };
}

/** The task at its next occurrence (nextChanges) */
const toNext = (
  engine: SyncEngine,
  cur: ItemPayload,
  start: Due,
  step: Step,
  next: (previous: string) => string,
): ItemPayload => withChanges(engine, cur, nextChanges(cur.fields, start, step, next), next);

/**
 * Undo of completeItem's move to the next occurrence (done or Won't do): puts back what the move
 * changed (start, deadline, rule, snooze, the checklist's ticks) as `before`, the task's fields
 * read before it was completed, had them, and drops the completed `copy`.
 */
export async function undoComplete(
  engine: SyncEngine,
  id: string,
  before: ItemFields,
  copy: string,
): Promise<void> {
  const record = await engine.storage.get(id);
  if (record?.payload?.type !== 'item') throw new Error(`No item ${id}`);
  const next = engine.editClock();
  await engine.write(
    { spaceId: record.spaceId, id, keyId: await keyIdFor(engine, record.spaceId) },
    (cur) => {
      if (cur?.type !== 'item') throw new Error(`No item ${id}`);
      const back = withChanges(
        engine,
        cur,
        {
          start: before.start ?? null,
          deadline: before.deadline ?? null,
          repeat: before.repeat ?? null,
          repeatEnd: before.repeatEnd ?? null,
          snoozedUntil: before.snoozedUntil ?? null,
        },
        next,
      );
      // The lines that were checked, checked again (unless deleted or checked since).
      const checklist = back.fields.checklist ?? {};
      const ticked = Object.entries(before.checklist ?? {}).filter(
        ([lineId, l]) => l.fields.done && checklist[lineId] && !checklist[lineId].fields.done,
      );
      if (!ticked.length) return back;
      return setFields(
        back,
        {
          checklist: {
            ...checklist,
            ...Object.fromEntries(
              ticked.map(([lineId, l]) => [
                lineId,
                setEntry(checklist[lineId]!, { done: l.fields.done }, next),
              ]),
            ),
          },
        },
        next,
      );
    },
  );
  await purgeItems(engine, [copy]);
}

/**
 * Skips this occurrence of a repeating task: the due date moves to the next one with no completed
 * copy. It counts toward a count limit. Returns false (nothing changed) when there is no next
 * occurrence: not repeating, paused, or the repeat would end.
 */
export async function skipItem(
  engine: SyncEngine,
  id: string,
  now = currentDate(),
): Promise<boolean> {
  const record = await engine.storage.get(id);
  if (record?.payload?.type !== 'item') throw new Error(`No item ${id}`);
  const on = skipStep(record.payload.fields, now);
  if (!on) return false;
  const { start, step } = on;
  const next = engine.editClock();
  await engine.write(
    { spaceId: record.spaceId, id, keyId: await keyIdFor(engine, record.spaceId) },
    (cur) => {
      if (cur?.type !== 'item') throw new Error(`No item ${id}`);
      return toNext(engine, cur, start, step, next);
    },
  );
  return true;
}
