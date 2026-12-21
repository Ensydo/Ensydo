/**
 * How many days ahead the reminders of habits and on-schedule repeats are worked out, for the
 * server's schedule too (renewed on every sync and upload). As long as the Android app's snapshot:
 * a web or email-reminder user away for a week still gets their daily ones; after that it ends until a client runs again.
 */
export const REMINDER_HORIZON_DAYS = 35;
