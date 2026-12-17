import type { Due } from './schema';
import { currentDate } from './host';
import { cmpText } from './order';

/** Local calendar dates as "YYYY-MM-DD", which compare correctly as strings. */
export function localDate(d = currentDate()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return localDate(new Date(y, m - 1, d + days));
}

/** Overdue: an earlier day, or today at a time that has passed. */
export function isOverdue(due: Due, now = currentDate()): boolean {
  const today = localDate(now);
  if (due.date !== today) return due.date < today;
  if (!due.time) return false;
  const [h, m] = due.time.split(':').map(Number) as [number, number];
  return now.getHours() * 60 + now.getMinutes() > h * 60 + m;
}

/** Orders by due date, then time (all-day first), then the given fallback. */
export function compareDue(a: Due | null, b: Due | null): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  // A date that isn't a string goes after those that are, so the order stays total.
  const byDate = a.date !== b.date && cmpText(a.date, b.date);
  if (byDate) return byDate;
  const ta = typeof a.time === 'string' ? a.time : '';
  const tb = typeof b.time === 'string' ? b.time : '';
  return ta < tb ? -1 : ta > tb ? 1 : 0;
}
