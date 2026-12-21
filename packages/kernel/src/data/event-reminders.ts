/** The item IDs of event reminders start with this (record IDs are UUIDs, the nudge's has none) */
export const EVENT_ITEM_PREFIX = 'event:';

/** The meta key this device keeps its event reminders under (JSON, EventReminder[]) */
export const META_EVENT_REMINDERS = 'eventReminders';

/** The choices, in the order Settings shows them; minutes as strings ('0': at the start) */
export const EVENT_NOTIFY = ['off', 'alarms', '0', '10', '30', '60'] as const;

/** All-day events remind at this time of their first day */
export const ALL_DAY_AT = '09:00';

/** Event reminders kept per device, at most (the nearest) */
export const MAX_EVENT_REMINDERS = 500;
