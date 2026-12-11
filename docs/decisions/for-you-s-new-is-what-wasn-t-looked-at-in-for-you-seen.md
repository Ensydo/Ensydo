# What's new in For you is what wasn't looked at in For you (looked marks), seen after 3 s or on leaving

- **What For you shows as new comes from a `looked` record per space** (personal space, the sync position, the furthest wins, one per space and sync epoch: like `seen`), **not from the seen marks.** **Why:** any input in the app moves the seen marks, so Bob's first click in his lists would take Alice's assignment and comment as seen, and his first visit to For you would say nothing is new above them.
- **What's new is looked at once For you has been in view 3 s (`LOOK_MS`), or when it's left** (another tab or page, the app hidden), whichever comes first; lines keep their dots meanwhile (the state taken when it opened). After the 3 s only leaving looks again. **Why:** a screen left on For you while nobody is there must not take later news as seen (as for the seen marks).
- **A look moves the seen marks too** (same spaces, same positions), so cards and notifications of that news go on every device at that moment; on Android not the phone's own other notices.
- **Missed reminders aren't looked marks:** they stay until seen on a notification or dealt with, as the bell counts them.

See also [Updates is one feed of task cards; Reminders is an agenda](updates-one-feed-of-task-cards-reminders-as-an-agenda.md).
