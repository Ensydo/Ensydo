import type { Due } from './schema';
import { currentDate } from './host';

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
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  const ta = a.time ?? '';
  const tb = b.time ?? '';
  return ta < tb ? -1 : ta > tb ? 1 : 0;
}
