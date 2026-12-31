# A reminder can keep asking until it's done

A task can have its reminders **come back every 10, 15, 30 or 60 minutes until it's done or put off**
(BgjFBfdv): one switch under its reminders, "Ask until it's done", with how often. Off unless
switched on, per task, for all of its reminders and its snooze. Tasks only, not routines.

- **It's one field on the task** (`askEvery`, minutes or null), and every device works the times out
  from the record (`asking.rs` in the kernel). **Why:** nothing is counted or kept beside it, so Done or
  a snooze on one device ends it on every device that syncs, and a restart, a force stop or a changed
  clock can't bring back a finished, deleted or no longer shared task's. An older app keeps the
  field (unknown fields are kept and merged) and reminds once.
- **It ends by itself:** after 12 more times or 6 hours, whichever comes first, and at the task's next own
  reminder, which then asks for itself. **Why:** a phone left at home shouldn't ring all day; what's
  still open is in Missed and in the next morning's overdue summary.
- **Not more often than every 10 minutes.** **Why:** while a phone sleeps, Android lets an app's exact alarms
  through at most once in nine minutes
  ([docs](https://developer.android.com/training/monitoring-device-state/doze-standby)); "every 5
  minutes" would be a promise it can't keep, and it would cost battery.
- **The notification has Done and In an hour**, says when it asked and when it asks again, and rings
  each time in the last one's place. **Why:** 15 minutes later is about when it comes back anyway. Swiping it
  away isn't an answer: it comes back.
- **Only the newest shows** when several have gone by (the phone was off, the tab slept).
- **The repeats are pushed but not emailed.** They go up apart from the reminders (`repeats`). **Why:** a
  browser can't plan notifications, so the server has to send them; an inbox needs one, and a server from before them ignores the list
  instead of emailing each. The server learns that
  a time repeats an earlier one, not of which task.
- **A browser syncs before it asks again for a shared task.** **Why:** someone else may have finished it, or
  taken it back, while none of this user's devices was there to change the schedule. Without an answer in 10
  seconds it asks.
- **Repeats are worked out 7 days ahead**, reminders 35. **Why:** a daily reminder would fill the
  schedule's 2000 with repeats weeks away.

Known limits: a device that's offline keeps asking until it syncs; when an older app was the last to upload the
schedule, or the server is older, browsers without an open tab get the reminder once until a current one syncs; the desktop
app's notifications have no buttons; switched on after its reminder came, it counts the times from
that reminder on; in the hour that comes twice when the clocks go back, a phone asks only once
round.
