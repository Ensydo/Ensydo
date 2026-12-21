import type { StreakSetting } from '../types/streak-reminder';

/** Someone who never picked: on, at 18:00 */
export const DEFAULT_STREAK_REMINDER: Readonly<StreakSetting> = Object.freeze({
  on: true,
  time: '18:00',
});

/**
 * How far ahead streak reminders are worked out (not the whole REMINDER_HORIZON_DAYS): each is a
 * guess that the routine is kept until then, and every client run renews them. Ten days reach
 * the next week's last day; a routine per evening still adds only ten to the server's schedule.
 */
export const STREAK_HORIZON_DAYS = 10;
