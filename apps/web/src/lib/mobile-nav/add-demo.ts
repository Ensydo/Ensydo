/**
 * The one-time demo that + can be dragged (Z7WmLOS6): after the
 * third task added by tapping +, it lifts by itself, glides up into the list while the room
 * opens, and goes back (lib/mobile-nav/add-drag's `demo`). Once per device, never again; a drag of
 * + into the list before that means it's known, and it never plays.
 */

const KEY = 'ensydo:add-demo';
/** After this many tasks added by tapping + */
export const DEMO_AFTER = 3;

/** Taps counted so far, or `'done'` (played, or + was dragged) */
function read(): number | 'done' {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === 'done') return 'done';
    const n = Number(raw ?? 0);
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 'done';
  }
}

function write(v: number | 'done') {
  try {
    localStorage.setItem(KEY, String(v));
  } catch {
    // No storage: it may play again on a later start, at most once each.
  }
}

/** A task was added by tapping +: whether the demo is due now (the third time) */
export function tappedAdd(): boolean {
  const n = read();
  if (n === 'done') return false;
  write(n + 1);
  return n + 1 >= DEMO_AFTER;
}

/** It played, or + was dragged into the list: never again on this device */
export function demoDone() {
  write('done');
}
