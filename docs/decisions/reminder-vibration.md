# Reminder vibration

**Android reminders give one long buzz (700 ms), the same for every reminder** (no per-priority or
stronger deadline pattern), on the channel `reminders_long`; the older `reminders` channel is
deleted, its importance and sound carried over.

**Why a new channel:** a channel's vibration is fixed once created and a deleted channel's ID
revives its old settings, so a new pattern needs a new ID.
