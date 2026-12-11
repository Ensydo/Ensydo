# The bell counts only unseen missed reminders

For you's layout is in [Updates is one feed of task cards](updates-one-feed-of-task-cards-reminders-as-an-agenda.md),
what counts as new news in [For you's New is what wasn't looked at](for-you-s-new-is-what-wasn-t-looked-at-in-for-you-seen.md).

- **The bell (and For you's tab count) counts only missed reminders not seen anywhere.** A
  reminder counts as seen when its notification was tapped or swiped away on some device (a
  `reminderSeen` record at or after its time: one per task, its latest, tagged "done" or
  "seen"); it stays among the missed reminders, marked "seen", until it's dealt with. Looking at
  For you doesn't mark reminders seen.
  **Why:** a bell that keeps counting what was swiped away on the phone an hour ago says nothing.
- **Others' events count as seen when their record is at or before the space's mark, or happened
  before that mark was set** (`lib/updates-seen.ts`). **Why:** a record's seq moves with its
  newest change, so its older events would look new again otherwise.
- **What's seen is taken when For you opens and when the app comes back to the front**, so rows
  don't move while it's read.
