import type { LocalRecord } from '@ensydo/kernel';

/** What a task's reminders don't depend on: when they fire, and for which task */
const TEXT = new Set(['title', 'body']);

const same = (a: unknown, b: unknown) =>
  a === b ||
  (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));

/** The same task, with at most its title or description written anew */
function onlyText(a: LocalRecord, b: LocalRecord): boolean {
  if (a.id !== b.id || a.spaceId !== b.spaceId) return false;
  if (a.payload?.type !== 'item' || b.payload?.type !== 'item') return false;
  const f = a.payload.fields as unknown as Record<string, unknown>;
  const g = b.payload.fields as unknown as Record<string, unknown>;
  for (const k in f) if (!TEXT.has(k) && !same(f[k], g[k])) return false;
  for (const k in g) if (!(k in f) && !TEXT.has(k) && g[k] !== undefined) return false;
  return true;
}

/**
 * Whether reminders come out at the same times from both (the view's `reminderRecords`, a new
 * array whenever one of them changed): writing in a dated task's description, which saves at each
 * pause, worked all of the account's reminders out again, three times over.
 */
export function sameReminderTimes(a: readonly LocalRecord[], b: readonly LocalRecord[]): boolean {
  return a === b || (a.length === b.length && a.every((r, i) => r === b[i] || onlyText(r, b[i]!)));
}

/**
 * Without the tasks that never remind: `reminderRecords` holds every open task with a date (the
 * overdue nudge counts them), and the Reminders tool works its rows out again every half minute.
 * Keeps whatever it isn't sure of: the kernel's `itemReminds` decides.
 */
export function withReminders(records: readonly LocalRecord[]): LocalRecord[] {
  return records.filter(({ payload: p }) => {
    if (p?.type !== 'item') return true;
    const f = p.fields;
    return !!(f.reminders?.length || f.deadlineReminders?.length || f.snoozedUntil);
  });
}
