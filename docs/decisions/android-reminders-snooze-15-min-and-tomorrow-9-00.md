# Android reminders: Snooze 15 min and Tomorrow 9:00

A reminder's notification on Android has **Done · Snooze 15 min · Tomorrow 9:00** (habits: Done
only). Android shows at most three buttons, so it's two snoozes: 15 minutes, and the next
morning at 9:00 for "not today" (before 4 a.m. that's this morning's 9:00: "tomorrow" means after
sleeping). The web's notifications keep their 15 minutes.

**Why:** a picker behind one Snooze would need the phone unlocked and an extra tap.

Both are snoozes like the app's: kept in native storage at once (they fire with the app dead or
after a restart), then set on the task as `snoozedUntil` through the queue, as an edit in the
app, so other devices see it.
