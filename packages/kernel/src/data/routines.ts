import type { HabitAmount } from '../types/schema';

export const ROUTINE_KINDS = ['build', 'avoid', 'chore'] as const;

export const WHO_MODES = ['anyone', 'turns', 'one'] as const;

/** Units the editor offers; any other word is the user's own. Minutes show as time ("1 h 30"). */
export const AMOUNT_UNITS = ['times', 'pages', 'min', 'km', 'glasses', 'ml'] as const;

/**
 * The most a day's check-ins can hold (in the unit; HabitCheckinSchema's `count`). The editor
 * keeps target and step within it and logging stops there. 999 until 2026-11-30, too little for
 * 2000 ml (gqPyh2rP).
 */
export const MAX_DAY_AMOUNT = 99999;

/** Once: a plain routine's amount */
export const ONCE: Readonly<HabitAmount> = Object.freeze({ target: 1, unit: 'times', step: 1 });
