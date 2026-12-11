# Updates is one feed of task cards; Reminders is an agenda

Replaces the layout of
[For you is New, then Earlier](for-you-is-new-then-earlier-the-bell-counts-only-unseen.md);
what counts as seen, and what the bell counts, stay as they were.

- **For you is one feed, newest first, and its order never changes with what's been seen.** No New
  and Earlier sections: new lines carry a dot, and a "Seen up to here" line goes where the seen cards
  start (only when both are there). On top, one line says how many changes are new ("3 new changes
  since you last looked"), or that nothing is. **Why:** with sections, Earlier was the first section
  when nothing was new and the second when something was, so the same rows jumped between visits.
- **One card per task (or list) per day**, the task's own row on top (`TaskRow`: its list and
  section, dates, tags, people, the checkbox, which ticks the task there and then), who did what
  under it, newest first. One person's changes right after each other (within an hour) share a line,
  but a comment always gets its own, with its first three lines quoted. More than four lines: the
  newest three and "N more changes". History's Activity tab shows the same cards, the user's own
  changes included. A task's own history (its ⋯ menu) keeps the plain timeline. **Why:** "Commented"
  and "Description edited" under a title repeated seven times didn't say what was going on; the
  person is named first and the task reads as itself.
- **Missed reminders** (on top of For you) hold the reminders that went off and still wait (seen
  ones say "seen"). Each row says in words when it reminded and why it's still there ("Reminded you
  at 7:00 AM · Starts Today, 7:00 AM · Still open"; a habit: "Habit, not done today"), with its box
  to tick it off and a "Snooze" button; no time column. Reminders dealt with from a notification
  don't show in For you. **Why:** a bare time didn't say whether it was the due date, the start or
  the reminder, nor why the reminder still waited.
- **Reminders is an agenda**: each day's weekday and date in a column on the left (today's date
  filled), the missed ones first, a now line at the top of today. Each row: the time (12- or 24-hour,
  as set, never broken before AM/PM), the box that deals with it (the task's checkbox; a habit's round
  one checks it in for today, the only day whose reminders wait, core's `reminderTimeline`), its
  name, what it was for with its list, and a chevron: the row opens it. No fill behind rows. **Why:**
  loose rows with a "Check in" button at the end didn't say what could be tapped, nor that Check in
  ticks a habit off.
