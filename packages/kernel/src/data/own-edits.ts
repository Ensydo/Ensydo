/**
 * The user's own edits from another of their devices, just made (task UP20BhiJ): a
 * card on the other devices that are open says what changed. Worked out on each device from what
 * a sync brings in, so the server learns nothing new: every value's HLC timestamp ends in the ID
 * of the device that wrote it, and each device lists itself in the personal space (device
 * records, `registerDevice`), which only the user's own devices can write to. A value stamped by
 * one of those is the user's, from elsewhere; other members' and agents' edits aren't.
 *
 * Only meaningful edits (title, description, dates, reminders, priority, tags, section,
 * assignee, done, trash, new, moved, the user's comments), and only live ones: a device that
 * catches up after a while says nothing (catch-up syncs stay silent).
 */

/** The task fields whose change is worth telling */
export const OWN_EDIT_FIELDS = [
  'title',
  'body',
  'start',
  'deadline',
  'reminders',
  'repeat',
  'priority',
  'tags',
  'section',
  'assignee',
] as const;

/** How old an edit may be when it arrives here and still count as "right now" */
export const OWN_EDIT_LIVE_MS = 2 * 60_000;
