/**
 * Local mode's reminder that the tasks are only on this device. It's the backup
 * step of Get started (lib/get-started.ts: after the first steps, Später, and a safety net after
 * two weeks or 30 tasks; NDThBpTl), not a banner of its own.
 */
const SINCE_KEY = 'ensydo:local-since';

export function localStarted(now = Date.now()) {
  localStorage.setItem(SINCE_KEY, String(now));
}

/** Since when this device runs in local mode (null: from before this was written down) */
export function localSince(): number | null {
  try {
    const since = Number(localStorage.getItem(SINCE_KEY));
    return since || null;
  } catch {
    return null;
  }
}
