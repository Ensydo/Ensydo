import { parseTime } from './dates';

/** What a time is for: each kind remembers its own, so a 23:59 deadline doesn't start a start */
export type TimeKind = 'start' | 'deadline' | 'reminder';

const key = (kind: TimeKind) => `ensydo:last-time:${kind}`;

/**
 * The time of this kind last set with the time picker on this device ("HH:MM"), so a picker for
 * something without a time starts there rather than at 9:00 (okRsmOtR). Plain storage: a time of
 * day names nothing of the account. Null when none was set or storage can't be read.
 */
export function lastTime(kind: TimeKind): string | null {
  try {
    return parseTime(localStorage.getItem(key(kind)) ?? '');
  } catch {
    return null;
  }
}

/** Remembers a time just set (see lastTime). Never throws. */
export function rememberTime(kind: TimeKind, time: string) {
  try {
    localStorage.setItem(key(kind), time);
  } catch {
    // Storage full or off: the next picker starts at 9:00, as before.
  }
}
