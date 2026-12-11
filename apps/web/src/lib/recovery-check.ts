/**
 * Now and then the app asks people to type their recovery key, so a lost one is found while
 * something can still be done (a new one made): losing the passphrase and the recovery key loses
 * the data (docs/crypto.md). (iecX5ciS): two weeks after the key was made,
 * then two months, then every six months; Not now or ✕ asks again in a week.
 *
 * The schedule lives in the synced `tipsSeen` (strings only), so a check on one device counts on
 * every one: `recovery-since` when the key was made (or first seen by this feature),
 * `recovery-checked` the last right answer, `recovery-checks` how many, `recovery-later` until
 * when it waits after Not now.
 */

export const SINCE = 'recovery-since';
export const CHECKED = 'recovery-checked';
export const CHECKS = 'recovery-checks';
export const LATER = 'recovery-later';

const DAY = 24 * 60 * 60 * 1000;
/** After the key was made, after the first right answer, after every later one */
export const GAPS = [14 * DAY, 60 * DAY, 182 * DAY] as const;
/** Not now, ✕, or I can't find it */
export const LATER_MS = 7 * DAY;

type Seen = Readonly<Record<string, string>>;

function time(iso: string | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

/** When it's due next, or null until it knows when the key was made (`startFrom` first). */
export function dueAt(seen: Seen): number | null {
  const since = time(seen[SINCE]);
  if (since === null) return null;
  const checks = Math.max(0, Number.parseInt(seen[CHECKS] ?? '0', 10) || 0);
  const from = Math.max(since, time(seen[CHECKED]) ?? since);
  const at = from + GAPS[Math.min(checks, GAPS.length - 1)]!;
  return Math.max(at, time(seen[LATER]) ?? at);
}

export function due(seen: Seen, now: number): boolean {
  const at = dueAt(seen);
  return at !== null && now >= at;
}

/** The first time this account is seen with a recovery key: the schedule starts now. */
export function startFrom(seen: Seen, now: number): Seen | null {
  if (time(seen[SINCE]) !== null) return null;
  return { ...seen, [SINCE]: new Date(now).toISOString() };
}

/** A new recovery key: the schedule starts over. */
export function madeNew(seen: Seen, now: number): Seen {
  const next: Record<string, string> = { ...seen, [SINCE]: new Date(now).toISOString() };
  delete next[CHECKED];
  delete next[CHECKS];
  delete next[LATER];
  return next;
}

/** They typed it right. */
export function checked(seen: Seen, now: number): Seen {
  const checks = Math.max(0, Number.parseInt(seen[CHECKS] ?? '0', 10) || 0);
  const next: Record<string, string> = {
    ...seen,
    [CHECKED]: new Date(now).toISOString(),
    [CHECKS]: String(checks + 1),
  };
  delete next[LATER];
  return next;
}

/** Not now, ✕, or I can't find it: again in a week. */
export function later(seen: Seen, now: number): Seen {
  return { ...seen, [LATER]: new Date(now + LATER_MS).toISOString() };
}
