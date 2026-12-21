import type { Due } from './schema';
/** Local calendar dates as "YYYY-MM-DD", which compare correctly as strings. */
export declare function localDate(d?: Date): string;
export declare function addDays(date: string, days: number): string;
/** Overdue: an earlier day, or today at a time that has passed. */
export declare function isOverdue(due: Due, now?: Date): boolean;
/** Orders by due date, then time (all-day first), then the given fallback. */
export declare function compareDue(a: Due | null, b: Due | null): number;
